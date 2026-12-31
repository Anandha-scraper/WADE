# WADE research review report

WADE is a PDF-based workspace for educational question answering. A passage can look relevant while omitting a required fact, describing a different experiment, or contradicting another source. This study asks whether an independent evidence check before generation, followed by bounded corrective retrieval when needed, can reduce unsupported answers while preserving useful answer coverage.

The research contribution is a controlled comparison of this design in a closed educational corpus. This report reflects the local review rehearsal on 31 December 2026. The verifier decision, matched evaluation and course-PDF study are pending.

## Application and research architecture

```mermaid
flowchart LR
  subgraph App["Application architecture in the repository"]
    UI["Firebase-hosted frontend"] --> Edge["Supabase Auth and workspace API"]
    Edge --> Store["Private PDF storage and PostgreSQL"]
    Edge -. "When hybrid retrieval is enabled" .-> Worker["Signed Lambda request and Mastra workflow"]
    Worker --> Store
    Worker --> Provider["Selected answer provider"]
  end
  subgraph Research["Local research worktree"]
    SciQ["Pinned SciQ passages"] --> Index["GTE-small and SQLite BM25"]
    Index --> Runner["Matched runner"]
    Runner --> Rerank["Corrective arm reranks and checks evidence"]
    Rerank -. "Validated adapter pending" .-> Gate["Independent verifier"]
    Gate -. "After full support" .-> Generator["Common answer generator"]
  end
```

The application code supports a private PDF workspace with page-linked evidence. Its optional hybrid path combines PostgreSQL full-text and vector ranks. The application checks returned citation IDs against retrieved pages after generation. The independent verification and correction loop belongs to the local research code. Live release status was outside this review. [Application architecture](../../README.md#hybrid-retrieval), [answer workflow](../../backend/src/answer.ts), [local runner](../wade_research/pipeline.py)

The research pipeline isolates the corpus per case, supports reranking and bounded correction, and records abstentions and errors separately. The gate interfaces and checkpoint behavior passed local checks with an authored fixture. A live laptop-backed service would need a validated model, authentication, resource limits and testing for cold starts, network loss and laptop outages. CPU measurements here cover the named local tasks. They cannot establish application capacity. [R3 handoff](r3-runner-handoff.md)

## Matched methods and safeguards

| Arm | Method | Held-out result |
| --- | --- | --- |
| Dense | GTE-small similarity and a fixed final evidence budget | Pending |
| Hybrid | Dense and SQLite BM25 candidates combined by reciprocal rank fusion | Pending |
| Corrective | Hybrid candidates enter a wider rerank pool. The verifier checks final evidence before generation. Failed evidence can trigger bounded, stem-derived searches in the same corpus before another check. | Pending |

Each arm receives the same question stem, case corpus, final evidence budget and generation settings. The common generator alone sees the fixed answer choices. In each paired question, the evidence-present corpus includes the designated support passage. The withheld condition removes it, its duplicates and verified alternate support. The eventual study will keep both conditions paired and preserve errors and abstentions. [R1 protocol](r1-protocol.md)

The split audit preserved all **1,000 of 1,000 test rows** and found **zero exact cross-split overlaps** after cleaning under the normalized question and support checks. The index uses passage text. Questions and answer choices stay outside it. Semantic duplicates, shared evidence and alternate support still require review before the freeze. The held-out split has been used for structural overlap checks only. See `split_audit` in the local rehearsal record below. [R1 split audit](r1-gap-audit.md)

## Verifier evidence

The cross-encoder reranker scores relevance. The gate must judge whether the retrieved set supports every part of the question and whether required facts conflict. A relevance score or extractive span margin alone cannot make that decision.

| Authored probe | Expected behavior | Observed |
| --- | --- | --- |
| Correct temperature from the wrong trial | Mark insufficient because the scope differs | Both NLI probes marked it supported. The span scorer also gave it a high raw margin. |
| Material and temperature split across passages | Accept when the combined evidence supports both facts | MiniLM2 marked it insufficient. DeBERTa produced a false contradiction under the probe rule. |
| Passages disagree about the same trial | Flag the contradiction | Both NLI probes flagged it. |

The probe uses prepared claims and short authored examples. Its failures guide the next verifier design and supply no benchmark error-rate estimate. The worksheet audit found **0 of 30** completed reviews. Team adjudication comes first, followed by an independently reviewed validation set for testing a frozen operating point. No verifier or cutoff is approved. [R2 verifier decision and probe sources](r2-verifier-decision.md)

## What we measured

| Check | Observed evidence | Scope |
| --- | --- | --- |
| Research suite | **30 of 30** checks passed | Engineering checks, including outcome joins and refusal to report a fixture as a held-out run. Local rehearsal record, `tests` and `r4_fixture_rejected`. |
| Checkpoint rehearsal | **Six of six** authored case-and-arm outcomes were available on replay. The withheld corrective fixture abstained without generation. | Real local retrieval with a fixture verifier and fixed answer function. Local rehearsal record, `fixture_first`, `fixture_resume` and `fixture_withheld_corrective`. |
| Existing capacity pilot | Median **397.6 ms** and observed p95 **840.4 ms**, over **10 validation questions** and a **30-passage** index | Embedding, dense ranking and reranking only. Raw record `research/results/capacity-pilot.json`. [R1 capacity audit](r1-gap-audit.md) |
| Alternate-support screen | **Four draft questions** screened against **10,446 training passages**. All **four** group reviews remain pending. | Retrieval candidates for review. Raw records `research/results/r3-validation-screen-full.json` and `research/results/r3-withholding-audit.json`. [R3 handoff](r3-runner-handoff.md) |

The local rehearsal record is `research/results/r5-rehearsal-4ppt19m3/rehearsal.json` on the research machine. It identifies the source commit and records the worksheet audit, split checks, retrieval smoke, original fixture run, resume and test results. Local raw data stays outside Git. The [demo script](r5-demo-script.md) reproduces the checks.

## Results still pending

- **SciQ comparison.** Complete team review and independent verifier confirmation. Audit alternate support, pin a common generator, run the validation pilot and freeze the held-out sample and analysis manifest. Report answerable accuracy with failures counted as incorrect, coverage, unsupported-answer rate, Recall@7, claim support, verifier error, retries and latency. Include denominators, missing audits and the prespecified paired comparisons. [R4 analysis handoff](r4-evaluation-handoff.md)
- **Course-PDF study.** Wait for study materials and reviewed questions with page evidence. Check extraction quality, record citations and report this study separately from SciQ.

For the review, use the [presentation outline](r5-presentation-outline.md), [demo script](r5-demo-script.md), [paper and deck claim checklist](r5-paper-and-deck-claims.md) and [longer-study protocol](r5-longer-study-protocol.md).
