"""Matched retrieval arms and a fail-closed corrective gate.

All adapters operate on one explicitly supplied corpus. The benchmark supplies the
question stem only to retrieval; answer choices belong only in the generator.
"""
from dataclasses import dataclass, field
from enum import Enum
from itertools import islice
from time import monotonic
from typing import Callable, Sequence


CANDIDATE_LIMIT = 20
EVIDENCE_LIMIT = 7
MAX_CORRECTIONS = 2
RRF_K = 60
_NO_QUERY = object()


@dataclass(frozen=True)
class Document:
    id: str
    text: str


class Verdict(str, Enum):
    SUPPORTED = 'supported'
    INSUFFICIENT = 'insufficient'
    CONTRADICTORY = 'contradictory'


@dataclass(frozen=True)
class Verification:
    verdict: Verdict
    score: float | None = None


@dataclass(frozen=True)
class Generation:
    text: str
    input_tokens: int | None
    output_tokens: int | None


@dataclass
class Run:
    arm: str
    status: str
    answer: str | None = None
    evidence_ids: list[str] = field(default_factory=list)
    verdict: str | None = None
    retries: int = 0
    elapsed_ms: float = 0
    error: str | None = None
    error_stage: str | None = None
    stage_ms: dict[str, float] = field(default_factory=dict)
    input_tokens: int | None = None
    output_tokens: int | None = None


def unique(documents: Sequence[Document]) -> list[Document]:
    seen = set()
    result = []
    for document in documents:
        if document.id not in seen:
            seen.add(document.id)
            result.append(document)
    return result


def reciprocal_rank_fusion(*lists: Sequence[Document], k: int = RRF_K,
                           limit: int = EVIDENCE_LIMIT) -> list[Document]:
    scores: dict[str, float] = {}
    docs: dict[str, Document] = {}
    for items in lists:
        for rank, doc in enumerate(unique(items), 1):
            docs[doc.id] = doc
            scores[doc.id] = scores.get(doc.id, 0.0) + 1 / (k + rank)
    return [docs[id_] for id_ in sorted(scores, key=lambda id_: (-scores[id_], id_))[:limit]]


def run_arm(arm: str, question: str, choices: Sequence[str], *,
            dense: Callable[[str], Sequence[Document]],
            keyword: Callable[[str], Sequence[Document]],
            rerank: Callable[[str, Sequence[Document]], Sequence[Document]],
            verify: Callable[[str, Sequence[Document]], Verification],
            correct_queries: Callable[[str], Sequence[str]],
            generate: Callable[[str, Sequence[str], Sequence[Document]], str | Generation]) -> Run:
    if arm not in ('dense', 'hybrid', 'corrective'):
        raise ValueError(f'Unknown arm: {arm}')
    start = monotonic()
    result = Run(arm=arm, status='error')
    stage = None

    def timed(name, operation, *args, **kwargs):
        nonlocal stage
        stage = name
        started = monotonic()
        try:
            return operation(*args, **kwargs)
        finally:
            result.stage_ms[name] = result.stage_ms.get(name, 0) + (monotonic() - started) * 1000

    try:
        def retrieve(query: str) -> list[Document]:
            semantic = unique(timed('dense', dense, query))[:CANDIDATE_LIMIT]
            if arm == 'dense':
                return semantic[:EVIDENCE_LIMIT]
            fused_limit = CANDIDATE_LIMIT if arm == 'corrective' else EVIDENCE_LIMIT
            lexical = unique(timed('keyword', keyword, query))[:CANDIDATE_LIMIT]
            return timed('fusion', reciprocal_rank_fusion, semantic, lexical, limit=fused_limit)

        def safe_rerank(documents: Sequence[Document]) -> list[Document]:
            allowed = {d.id: d for d in documents}
            ranked = list(timed('rerank', rerank, question, documents))
            if any(d.id not in allowed or allowed[d.id] != d for d in ranked):
                raise ValueError('Reranker returned evidence outside the candidate set')
            return unique(ranked)[:EVIDENCE_LIMIT]

        def check_evidence(documents: Sequence[Document]) -> Verdict:
            result.evidence_ids = [doc.id for doc in documents]
            result.verdict = None
            verification = timed('verify', verify, question, documents)
            if not isinstance(verification, Verification) or not isinstance(verification.verdict, Verdict):
                raise ValueError('Verifier returned an invalid verdict')
            if verification.verdict == Verdict.SUPPORTED and not documents:
                raise ValueError('Verifier marked empty evidence as supported')
            result.verdict = verification.verdict.value
            return verification.verdict

        evidence = retrieve(question)
        if arm == 'corrective':
            evidence = safe_rerank(evidence)
            verdict = check_evidence(evidence)
            if verdict != Verdict.SUPPORTED:
                queries = timed('rewrite', lambda: islice(correct_queries(question), MAX_CORRECTIONS))
                seen = {' '.join(question.casefold().split())}
                while (query := timed('rewrite', next, queries, _NO_QUERY)) is not _NO_QUERY:
                    if not isinstance(query, str) or not query.strip():
                        raise ValueError('Invalid corrective query')
                    key = ' '.join(query.casefold().split())
                    if key in seen:
                        continue
                    seen.add(key)
                    result.retries += 1
                    evidence = safe_rerank(unique([*evidence, *retrieve(query)]))
                    verdict = check_evidence(evidence)
                    if verdict == Verdict.SUPPORTED:
                        break
            if verdict != Verdict.SUPPORTED:
                result.status = 'abstained'
                return result
        result.evidence_ids = [d.id for d in evidence]
        if not evidence:
            result.status = 'abstained'
            return result
        answer = timed('generate', generate, question, choices, evidence)
        if isinstance(answer, Generation):
            result.input_tokens = answer.input_tokens
            result.output_tokens = answer.output_tokens
            answer = answer.text
        if not isinstance(answer, str) or not answer.strip():
            raise ValueError('Generator returned an invalid answer')
        result.answer = answer
        result.status = 'answered'
    except Exception as exc:
        # Do not persist exception text: providers can include prompts or secrets.
        result.status = 'error'
        result.error = type(exc).__name__
        result.error_stage = stage
    finally:
        result.elapsed_ms = round((monotonic() - start) * 1000, 2)
        result.stage_ms = {name: round(duration, 2) for name, duration in result.stage_ms.items()}
    return result
