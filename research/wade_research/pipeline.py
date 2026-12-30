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


def unique(documents: Sequence[Document]) -> list[Document]:
    seen = set()
    result = []
    for document in documents:
        if document.id not in seen:
            seen.add(document.id)
            result.append(document)
    return result


def reciprocal_rank_fusion(*lists: Sequence[Document], k: int = 60,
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
            generate: Callable[[str, Sequence[str], Sequence[Document]], str]) -> Run:
    if arm not in ('dense', 'hybrid', 'corrective'):
        raise ValueError(f'Unknown arm: {arm}')
    start = monotonic()
    result = Run(arm=arm, status='error')
    try:
        def retrieve(query: str) -> list[Document]:
            semantic = unique(dense(query))[:CANDIDATE_LIMIT]
            if arm == 'dense':
                return semantic[:EVIDENCE_LIMIT]
            fused_limit = CANDIDATE_LIMIT if arm == 'corrective' else EVIDENCE_LIMIT
            lexical = unique(keyword(query))[:CANDIDATE_LIMIT]
            return reciprocal_rank_fusion(semantic, lexical, limit=fused_limit)

        def safe_rerank(documents: Sequence[Document]) -> list[Document]:
            allowed = {d.id: d for d in documents}
            ranked = list(rerank(question, documents))
            if any(d.id not in allowed or allowed[d.id] != d for d in ranked):
                raise ValueError('Reranker returned evidence outside the candidate set')
            return unique(ranked)[:EVIDENCE_LIMIT]

        def check_evidence(documents: Sequence[Document]) -> Verdict:
            result.evidence_ids = [doc.id for doc in documents]
            result.verdict = None
            verification = verify(question, documents)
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
                for query in islice(correct_queries(question), MAX_CORRECTIONS):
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
        answer = generate(question, choices, evidence)
        if not isinstance(answer, str) or not answer.strip():
            raise ValueError('Generator returned an invalid answer')
        result.answer = answer
        result.status = 'answered'
    except Exception as exc:
        # Do not persist exception text: providers can include prompts or secrets.
        result.status = 'error'
        result.error = type(exc).__name__
    finally:
        result.elapsed_ms = round((monotonic() - start) * 1000, 2)
    return result
