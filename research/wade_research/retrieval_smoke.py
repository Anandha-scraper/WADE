"""Run retrieval locally on a small validation corpus, with no answer model."""
import json
from pathlib import Path
from .dataset import read
from .models import LocalModel
from .pipeline import CANDIDATE_LIMIT, EVIDENCE_LIMIT, Document, reciprocal_rank_fusion
from .retrieval import LocalCorpus
from .splits import support_corpus


def run(root: Path):
    rows = [r for r in read(root, 'validation') if r.get('support') and r.get('question')][:30]
    passages = support_corpus(rows)
    corpus = LocalCorpus([Document(id_, text) for id_,text in passages.items()], LocalModel('embedder'))
    question = rows[0]['question']
    dense, keyword = corpus.dense(question), corpus.keyword(question)
    fused = reciprocal_rank_fusion(dense, keyword, limit=CANDIDATE_LIMIT)
    reranked = LocalModel('reranker').rerank(question, fused)[:EVIDENCE_LIMIT]
    print(json.dumps({'purpose':'retrieval smoke test, not accuracy evaluation',
                      'documents':len(passages),'dense_candidates':len(dense),
                      'keyword_candidates':len(keyword),'fused':len(fused[:EVIDENCE_LIMIT]),
                      'rerank_candidates':len(fused),
                      'reranked':len(reranked)}, indent=2))
