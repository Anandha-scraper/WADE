"""Measure laptop capacity on validation questions; this is not an accuracy experiment."""
import json
import statistics
import time
from pathlib import Path
from .dataset import read
from .models import LocalModel
from .pipeline import Document


def run(root: Path, output: Path, questions: int = 10, pool_size: int = 30):
    rows = [r for r in read(root, 'validation') if r.get('support') and r.get('question')]
    if len(rows) < max(questions, pool_size):
        raise ValueError('Insufficient validation examples')
    docs = [Document(str(i), row['support']) for i, row in enumerate(rows[:pool_size])]
    embedder = LocalModel('embedder')
    reranker = LocalModel('reranker')
    started = time.perf_counter()
    vectors = embedder.infer([d.text for d in docs])
    index_seconds = time.perf_counter() - started
    samples = []
    for row in rows[:questions]:
        start = time.perf_counter()
        vector = embedder.infer([row['question']])[0]
        ranked = sorted(range(len(docs)), key=lambda i: (-float(vectors[i] @ vector), docs[i].id))[:7]
        reranker.rerank(row['question'], [docs[i] for i in ranked])
        samples.append((time.perf_counter() - start)*1000)
    ordered = sorted(samples)
    result = {'purpose': 'validation-only capacity pilot; no verifier or answer generation',
              'questions': questions, 'documents': pool_size, 'index_seconds': round(index_seconds, 3),
              'latency_ms_p50': round(statistics.median(samples), 1),
              'latency_ms_p95': round(ordered[min(len(ordered)-1, int(0.95*len(ordered)))], 1),
              'latencies_ms': [round(x,1) for x in samples]}
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, indent=2), encoding='utf-8')
    print(json.dumps(result, indent=2))
