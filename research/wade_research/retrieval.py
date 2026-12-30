"""Local research retrieval over explicitly supplied support passages.

SQLite BM25 is an approximation of WADE's PostgreSQL ts_rank, not an exact
replica of its production keyword function. Compare arms within this one corpus.
"""
import re
import sqlite3
import numpy as np
from .pipeline import CANDIDATE_LIMIT, Document

DENSE_MIN_SIMILARITY = 0.35
MAX_KEYWORD_TERMS = 32


def embed_documents(docs, embedder, batch_size=16):
    vectors = {}
    for offset in range(0, len(docs), batch_size):
        batch = docs[offset:offset + batch_size]
        for doc, vector in zip(batch, embedder.infer([item.text for item in batch]), strict=True):
            vectors[doc.id] = vector
    return vectors


class LocalCorpus:
    def __init__(self, docs, embedder, batch_size=16, *, prepared_vectors=None):
        self.docs = sorted(docs, key=lambda d: d.id)
        if not self.docs or len({d.id for d in self.docs}) != len(self.docs):
            raise ValueError('Corpus must contain documents with unique IDs')
        self.embedder = embedder
        prepared = prepared_vectors
        if prepared is None:
            prepared = embed_documents(self.docs, embedder, batch_size)
        self.vectors = np.stack([prepared[doc.id] for doc in self.docs])
        self.db = sqlite3.connect(':memory:')
        try:
            self.db.execute('CREATE VIRTUAL TABLE passages USING fts5(id UNINDEXED, body)')
            self.db.executemany('INSERT INTO passages(id,body) VALUES (?,?)', [(d.id, d.text) for d in self.docs])
        except BaseException:
            self.db.close()
            raise
        self.by_id = {d.id: d for d in self.docs}

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.db.close()

    def dense(self, question, *, limit=CANDIDATE_LIMIT, minimum_similarity=DENSE_MIN_SIMILARITY):
        vector = self.embedder.infer([question])[0]
        scores = self.vectors @ vector
        ranked = sorted(range(len(self.docs)), key=lambda i: (-float(scores[i]), self.docs[i].id))
        return [self.docs[i] for i in ranked
                if minimum_similarity is None or scores[i] >= minimum_similarity][:limit]

    def keyword(self, question, *, limit=CANDIDATE_LIMIT):
        words = re.findall(r'[^\W_]+', question.casefold(), flags=re.UNICODE)
        if not words:
            return []
        words = list(dict.fromkeys(words))[:MAX_KEYWORD_TERMS]
        for joiner in (' AND ', ' OR '):
            expression = joiner.join('"' + word + '"' for word in words)
            rows = self.db.execute('SELECT id FROM passages WHERE passages MATCH ? ORDER BY bm25(passages), id LIMIT ?',
                                   (expression, limit)).fetchall()
            if rows:
                return [self.by_id[row[0]] for row in rows]
        return []
