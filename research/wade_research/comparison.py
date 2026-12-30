"""R3 runner wiring, an authored fixture, and a validation-only retrieval screen."""
from contextlib import contextmanager
import hashlib
from importlib.metadata import version
import json
from pathlib import Path
import platform
import re
import resource
import shutil
import socket
import sqlite3
import subprocess
from time import monotonic

from .checkpoint import execute, fingerprint
from .dataset import norm
from .experiment_cases import Pair, SEED, corpus_fingerprint, passage, validation_draft
from .models import MODELS, LocalModel
from .pipeline import CANDIDATE_LIMIT, EVIDENCE_LIMIT, MAX_CORRECTIONS, RRF_K, Verdict, Verification
from .retrieval import DENSE_MIN_SIMILARITY, MAX_KEYWORD_TERMS, LocalCorpus, embed_documents
from .review import digest, label_fields, read_review, save_report
from .runner import ARMS

BATCH_SIZE = 16
MODEL_THREADS = 4
SCREEN_DEPTH = 50
SUPPORT_SIMILARITY = 0.80
SHINGLE_OVERLAP = 0.40


def readiness(sheet: Path):
    labels = [label_fields(row) for row in read_review(sheet)]
    try:
        with socket.create_connection(('127.0.0.1', 11434), timeout=0.3):
            listening = True
    except OSError:
        listening = False
    return {
        'worksheet_rows': len(labels),
        'completed_reviews': sum(all(fields) for fields in labels),
        'validated_verifier_connected': False,
        'ollama_executable': shutil.which('ollama') is not None,
        'ollama_port_open': listening,
        'pilot_ready': False,
    }


def stem_corrections(question):
    stem = re.sub(r'^(?:which of the following|please identify|please state)\b', '', question,
                  flags=re.IGNORECASE).strip(' ,:')
    condensed = re.sub(r'\b(?:what|which|the|a|an|did|does|is|are)\b', ' ', stem,
                       flags=re.IGNORECASE)
    for candidate in (stem, ' '.join(condensed.split())):
        if candidate and norm(candidate) != norm(question):
            yield candidate


def _manifest(kind, dataset, paired_cases, *, settings, adapters):
    directory = Path(__file__).resolve().parent
    repo = directory.parents[1]
    source_files = [(path.name, hashlib.sha256(path.read_bytes()).hexdigest())
                    for path in sorted(directory.glob('*.py'))]
    protocol = repo / 'research/docs/r1-protocol.md'
    return {
        'schema_version': 1,
        'run_kind': kind,
        'benchmark_results': False,
        'dataset': dataset,
        'source_head': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=repo, text=True).strip(),
        'research_source_sha256': fingerprint(source_files),
        'analysis_protocol_sha256': hashlib.sha256(protocol.read_bytes()).hexdigest(),
        'python': platform.python_version(),
        'sqlite': sqlite3.sqlite_version,
        'packages': {name: version(name) for name in
                     ('duckdb', 'numpy', 'onnxruntime', 'huggingface_hub', 'tokenizers')},
        'seed': SEED,
        'arms': ARMS,
        'retrieval': {
            'dense_cutoff': DENSE_MIN_SIMILARITY, 'candidate_limit': CANDIDATE_LIMIT,
            'evidence_limit': EVIDENCE_LIMIT, 'keyword_term_limit': MAX_KEYWORD_TERMS,
            'keyword_ranking': 'SQLite FTS5 BM25', 'rrf_k': RRF_K,
            'correction_budget': MAX_CORRECTIONS, 'rewrite': 'stem-only-v1', 'embedding_batch': BATCH_SIZE,
            'onnx_intra_op_threads': MODEL_THREADS,
            'models': MODELS,
        },
        'adapters': adapters,
        'settings': settings,
        'cases': [{**case, 'corpus_sha256': corpus_fingerprint(docs), 'passages': len(docs)}
                  for case, docs in paired_cases],
    }


def _prepared(paired_cases):
    all_docs = {doc.id: doc for _, docs in paired_cases for doc in docs}
    model = LocalModel('embedder', threads=MODEL_THREADS)
    vectors = embed_documents(sorted(all_docs.values(), key=lambda doc: doc.id), model, BATCH_SIZE)
    return model, vectors


def run_fixture(checkpoint: Path):
    support = passage('The East laboratory wiring was made of copper. The trial began on Monday.')
    alternate = passage('Copper wire was used for the East laboratory trial.')
    background = (
        support, alternate,
        passage('The East laboratory experiment measured wiring temperature using a handheld probe.'),
        passage('The West laboratory used steel wiring for its independent trial.'),
    )
    pair = Pair(
        'authored-east-lab', 'What material did the East laboratory use for the wiring?',
        ('Copper', 'Rubber', 'Gold', 'Steel'), 'A', support, (alternate.id,),
    )
    paired_cases = pair.cases(background, reviewed=True)
    cases = [case for case, _ in paired_cases]
    documents = {case['case_id']: docs for case, docs in paired_cases}
    manifest = _manifest('authored_fixture', {'source': 'authored synthetic fixture'}, paired_cases,
                         settings={'alternate_support_excluded': pair.excluded_ids},
                         adapters={'verifier': 'fixture support-ID predicate',
                                   'generator': 'fixture constant option A', 'timeouts': None})
    prepared = None
    reranker = None

    @contextmanager
    def adapters_for_case(identity):
        nonlocal prepared, reranker
        if prepared is None:
            prepared = _prepared(paired_cases)
        if reranker is None:
            reranker = LocalModel('reranker', threads=MODEL_THREADS)
        embedder, vectors = prepared

        def verify(question, evidence):
            has_support = any(doc.id == support.id for doc in evidence)
            return Verification(Verdict.SUPPORTED if has_support else Verdict.INSUFFICIENT)

        with LocalCorpus(documents[identity['case_id']], embedder, prepared_vectors=vectors) as index:
            yield {'dense': index.dense, 'keyword': index.keyword, 'rerank': reranker.rerank,
                   'verify': verify, 'correct_queries': stem_corrections, 'generate': lambda *_: 'A'}

    return execute(checkpoint, manifest, cases, adapters_for_case)


def _shingles(text):
    words = re.findall(r'\w+', norm(text))
    return set(zip(words, words[1:], words[2:], words[3:], words[4:]))


def _screen(pairs, paired_cases):
    started = monotonic()
    model, vectors = _prepared(paired_cases)
    embedding_ms = round((monotonic() - started) * 1000, 2)
    corpus_map = {case['case_id']: docs for case, docs in paired_cases}
    records = []
    for pair in pairs:
        started = monotonic()
        present = corpus_map[pair._case('present', False)['case_id']]
        withheld = corpus_map[pair._case('withheld', False)['case_id']]
        overlap = _shingles(pair.support.text)
        similar_text = []
        for doc in withheld:
            shingles = _shingles(doc.text)
            if overlap and len(overlap & shingles) / len(overlap | shingles) >= SHINGLE_OVERLAP:
                similar_text.append(doc)
        with LocalCorpus(withheld, model, prepared_vectors=vectors) as index:
            dense = index.dense(pair.question, limit=SCREEN_DEPTH, minimum_similarity=None)
            keyword = index.keyword(pair.question, limit=SCREEN_DEPTH)
            near = index.dense(pair.support.text, limit=SCREEN_DEPTH, minimum_similarity=SUPPORT_SIMILARITY)
        sources = (('question_dense', dense), ('question_keyword', keyword),
                   ('support_similarity', near), ('support_text_overlap', similar_text))
        candidates = {}
        for source, documents in sources:
            for rank, doc in enumerate(documents, 1):
                item = candidates.setdefault(doc.id, {'passage_id': doc.id, 'text': doc.text, 'sources': {}})
                item['sources'][source] = rank
        records.append({
            'group_id': pair.group_id,
            'audit_status': 'pending',
            'designated_support_id': pair.support.id,
            'designated_support': pair.support.text,
            'question': pair.question,
            'reference_answer': pair.choices['ABCD'.index(pair.correct_letter)],
            'present_passages': len(present),
            'proposed_withheld_passages': len(withheld),
            'candidates': list(candidates.values()),
            'screen_ms': round((monotonic() - started) * 1000, 2),
        })
    return records, embedding_ms


def run_screen(root: Path, sheet: Path, output: Path, count, background_limit):
    if output.exists():
        raise ValueError('Screen output already exists. Choose a new path to preserve the earlier screen')
    pairs, background, dataset = validation_draft(root, sheet, count, background_limit)
    paired_cases = [item for pair in pairs for item in pair.cases(background)]
    manifest = _manifest('validation_retrieval_screen', dataset, paired_cases,
                         settings={'audit_status': 'pending', 'background_limit': background_limit,
                                   'screen_depth': SCREEN_DEPTH, 'dense_support_similarity': SUPPORT_SIMILARITY,
                                   'text_shingle_overlap': SHINGLE_OVERLAP},
                         adapters={'verifier': None, 'generator': None, 'timeouts': None})
    records, embedding_ms = _screen(pairs, paired_cases)
    summary = {'kind': manifest['run_kind'], 'manifest_sha256': fingerprint(manifest),
               'groups': len(records), 'background_passages': len(background),
               'candidate_counts': [len(row['candidates']) for row in records],
               'embedding_prep_ms': embedding_ms,
               'peak_process_rss_mib': round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1)}
    save_report(output, {'manifest': manifest, 'summary': summary, 'records': records}, sheet, show=False)
    return summary


def print_summary(data):
    print(json.dumps(data, indent=2))
