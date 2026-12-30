"""Local research retrieval over explicitly supplied support passages.

SQLite BM25 is an approximation of WADE's PostgreSQL ts_rank, not an exact
replica of its production keyword function. Compare arms within this one corpus.
"""
import re
import sqlite3
import numpy as np
from .pipeline import Document


class LocalCorpus:
    def __init__(self, docs, embedder, batch_size=16):
        self.docs = sorted(docs, key=lambda d: d.id)
        if not self.docs or len({d.id for d in self.docs}) != len(self.docs):
            raise ValueError('Corpus must contain documents with unique IDs')
        self.embedder = embedder
        self.db = sqlite3.connect(':memory:')
        self.db.execute('CREATE VIRTUAL TABLE passages USING fts5(id UNINDEXED, body)')
        self.db.executemany('INSERT INTO passages(id,body) VALUES (?,?)', [(d.id,d.text) for d in self.docs])
        self.by_id = {d.id: d for d in self.docs}
        self.vectors = np.concatenate([embedder.infer([d.text for d in self.docs[i:i+batch_size]])
                                       for i in range(0,len(self.docs),batch_size)])

    def dense(self, question):
        vector = self.embedder.infer([question])[0]
        scores = self.vectors @ vector
        ranked = sorted(range(len(self.docs)), key=lambda i: (-float(scores[i]), self.docs[i].id))
        return [self.docs[i] for i in ranked if scores[i] >= 0.35][:20]

    def keyword(self, question):
        words = re.findall(r'[^\W_]+', question.casefold(), flags=re.UNICODE)
        if not words:
            return []
        words = list(dict.fromkeys(words))[:32]
        for joiner in (' AND ', ' OR '):
            expression = joiner.join('"' + word + '"' for word in words)
            rows = self.db.execute('SELECT id FROM passages WHERE passages MATCH ? ORDER BY bm25(passages), id LIMIT 20',
                                   (expression,)).fetchall()
            if rows:
                return [self.by_id[row[0]] for row in rows]
        return []
