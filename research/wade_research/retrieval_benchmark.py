"""Freeze and measure designated-passage retrieval on a fixed SciQ corpus."""

import hashlib
from importlib.metadata import version
import json
import math
import os
from pathlib import Path
import platform
import sqlite3
from statistics import median
import tempfile
from time import perf_counter

from .checkpoint import canonical, fingerprint
from .dataset import HASHES, REVISION, norm, read
from .experiment_cases import corpus_fingerprint
from .models import MODELS, LocalModel
from .pipeline import CANDIDATE_LIMIT, EVIDENCE_LIMIT, RRF_K, Document, reciprocal_rank_fusion
from .retrieval import DENSE_MIN_SIMILARITY, MAX_KEYWORD_TERMS, LocalCorpus
from .review import digest
from .splits import split_hygiene, support_corpus

SEED = 20261230
QUESTIONS = 100
TRAIN_DISTRACTORS = 256
BATCH_SIZE = 16
THREADS = 4
DEPTHS = (1, 3, EVIDENCE_LIMIT)
METHODS = ('dense', 'hybrid', 'reranked')
SOURCE_FILES = ('retrieval_benchmark.py', 'dataset.py', 'models.py', 'retrieval.py',
                'splits.py', 'pipeline.py', 'experiment_cases.py')


def _prepare(root):
    for split, expected in HASHES.items():
        if hashlib.sha256((root / f'{split}.parquet').read_bytes()).hexdigest() != expected:
            raise ValueError(f'SciQ {split} does not match the pinned revision')
    clean, _ = split_hygiene({split: read(root, split) for split in HASHES})
    test_support = support_corpus(clean['test'])
    train_support = support_corpus(clean['train'])
    if set(test_support) & set(train_support):
        raise ValueError('Training distractors overlap with the test corpus')
    distractors = sorted(train_support, key=lambda id_: digest(f'{SEED}:train:{id_}'))[:TRAIN_DISTRACTORS]
    corpus = [Document(id_, text) for id_, text in test_support.items()]
    corpus.extend(Document(id_, train_support[id_]) for id_ in distractors)

    eligible = [(digest(norm(row['question'])), digest(norm(row['support'])), row['question'])
                for row in clean['test'] if norm(row.get('question') or '') and norm(row.get('support') or '')]
    eligible.sort(key=lambda case: (digest(f'{SEED}:test:{case[0]}'), *case))
    questions, passages, sample = set(), set(), []
    for question_id, passage_id, question in eligible:
        if question_id in questions or passage_id in passages:
            continue
        questions.add(question_id)
        passages.add(passage_id)
        sample.append((question_id, passage_id, question))
        if len(sample) == QUESTIONS:
            break
    if len(sample) != QUESTIONS or len(distractors) != TRAIN_DISTRACTORS:
        raise ValueError('The pinned inputs cannot supply the prespecified sample or distractors')

    manifest = {
        'kind': 'sciq-designated-passage-retrieval-v1',
        'dataset_revision': REVISION,
        'dataset_sha256': HASHES,
        'source_sha256': {name: digest(Path(__file__).with_name(name).read_text(encoding='utf-8'))
                          for name in SOURCE_FILES},
        'python': platform.python_version(),
        'sqlite': sqlite3.sqlite_version,
        'packages': {name: version(name) for name in
                     ('duckdb', 'numpy', 'onnxruntime', 'huggingface_hub', 'tokenizers')},
        'models': MODELS,
        'seed': SEED,
        'retrieval': {
            'methods': METHODS,
            'candidate_limit': CANDIDATE_LIMIT,
            'recall_depths': DEPTHS,
            'dense_min_similarity': DENSE_MIN_SIMILARITY,
            'keyword': 'SQLite FTS5 BM25',
            'keyword_term_limit': MAX_KEYWORD_TERMS,
            'rrf_k': RRF_K,
            'onnx_threads': THREADS,
            'embedding_batch_size': BATCH_SIZE,
        },
        'test_support_passages': len(test_support),
        'train_distractors': len(distractors),
        'eligible_test_rows': len(eligible),
        'corpus_sha256': corpus_fingerprint(corpus),
        'cases': [{'question_id': q, 'designated_passage_id': p, 'stem_sha256': digest(stem)}
                  for q, p, stem in sample],
    }
    return manifest, corpus, sample


def _save_new(path, contents):
    """Create a completed artifact atomically without replacing an earlier run."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, mode='w', encoding='utf-8', delete=False) as file:
        temp = Path(file.name)
        try:
            file.write(json.dumps(contents, indent=2, allow_nan=False) + '\n')
            file.close()
            os.link(temp, path)
        finally:
            temp.unlink()


def freeze(root, output):
    manifest, _, _ = _prepare(root)
    _save_new(output, manifest)
    return {'manifest_sha256': fingerprint(manifest), 'questions': len(manifest['cases']),
            'passages': manifest['test_support_passages'] + manifest['train_distractors']}


def _measure(index, reranker, question_id, passage_id, stem):
    started = perf_counter()
    outcomes = {}
    stage = 'dense'

    def record(method, docs):
        ranked = [doc.id for doc in docs[:EVIDENCE_LIMIT]]
        outcomes[method] = {
            'status': 'ok',
            'rank': ranked.index(passage_id) + 1 if passage_id in ranked else None,
            'ranked_ids': ranked,
            'elapsed_ms': round((perf_counter() - started) * 1000, 3),
        }

    try:
        dense = index.dense(stem)
        record('dense', dense)
        stage = 'keyword'
        keyword = index.keyword(stem)
        stage = 'fusion'
        fused = reciprocal_rank_fusion(dense, keyword, limit=CANDIDATE_LIMIT)
        record('hybrid', fused)
        stage = 'rerank'
        ranked = reranker.rerank(stem, fused)
        if sorted(doc.id for doc in ranked) != sorted(doc.id for doc in fused):
            raise ValueError('Reranker must return the same candidates')
        record('reranked', ranked)
    except Exception as exc:
        for method in METHODS:
            if method not in outcomes:
                outcomes[method] = {'status': 'error', 'stage': stage, 'error': type(exc).__name__}
    return {'question_id': question_id, 'methods': outcomes}


def _summarize(records):
    summaries = {}
    for method in METHODS:
        results = [record['methods'][method] for record in records]
        times = sorted(result['elapsed_ms'] for result in results if result['status'] == 'ok')
        hits = {str(k): sum(1 for result in results if result.get('rank') is not None and result['rank'] <= k)
                for k in DEPTHS}
        summaries[method] = {
            'hits_at_k': hits,
            'recall_at_k': {k: value / len(results) for k, value in hits.items()},
            'errors': sum(result['status'] == 'error' for result in results),
            'timed_queries': len(times),
            'p50_ms': round(median(times), 2) if times else None,
            'p95_ms': round(times[math.ceil(0.95 * len(times)) - 1], 2) if times else None,
        }
    return summaries


def run(root, manifest_path, output):
    if output.exists():
        raise FileExistsError('Choose a fresh output path for this run')
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    current, corpus, sample = _prepare(root)
    if canonical(current) != canonical(manifest):
        raise ValueError('Inputs or runtime differ from the frozen manifest')

    started = perf_counter()
    embedder = LocalModel('embedder', threads=THREADS, local_files_only=True)
    reranker = LocalModel('reranker', threads=THREADS, local_files_only=True)
    model_load_ms = round((perf_counter() - started) * 1000, 2)
    started = perf_counter()
    with LocalCorpus(corpus, embedder, batch_size=BATCH_SIZE) as index:
        index_ms = round((perf_counter() - started) * 1000, 2)
        _measure(index, reranker, 'warmup', '', 'Which material is used to make copper wire?')
        records = [_measure(index, reranker, *case) for case in sample]
    rank_sha256 = fingerprint([
        (row['question_id'], {method: {k: v for k, v in outcome.items() if k != 'elapsed_ms'}
                              for method, outcome in row['methods'].items()})
        for row in records
    ])
    summary = {'manifest_sha256': fingerprint(manifest), 'rank_sha256': rank_sha256,
               'questions': len(sample), 'passages': len(corpus), 'model_load_ms': model_load_ms,
               'index_ms': index_ms, 'methods': _summarize(records)}
    _save_new(output, {'kind': manifest['kind'], 'summary': summary, 'records': records})
    return summary
