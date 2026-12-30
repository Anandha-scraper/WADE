# R1 implementation and source audit

## Review 1 and paper claims

I checked the team's Review 1 presentation dated 17 December 2026 against the research worktree and application source. The original `WADE-Paper.docx` was absent from the handoff path and was not located by the local or connected Drive searches. The team's previous research brief records the paper's proposed method, matched arms and evaluation measures. Use that as a secondary source. Exact paper wording, results tables and references still require the original.

| Review 1 topic | Verified code or existing artifact | Remaining gap |
| --- | --- | --- |
| Page-aware PDF ingestion and cited answers | [PDF indexing](../../backend/src/indexing.ts) extracts selectable page text and links chunks to page numbers. [Answer workflow](../../backend/src/answer.ts) retrieves inside an authorized vault, handles empty retrieval and validates references against the retrieved set after generation. | No end-to-end hosted check was part of R1. Valid citation IDs cannot establish that each claim is supported. The separate course-PDF evaluation needs reviewed questions, passages and pages. |
| GTE-small and hybrid rank fusion | [Hosted retrieval SQL](../../supabase/migrations/20261216165014_hybrid_rag.sql) combines cosine-distance and PostgreSQL full-text ranks. [Local retrieval](../wade_research/retrieval.py) uses pinned GTE-small and SQLite FTS5 BM25. The [local smoke](../wade_research/retrieval_smoke.py) exercises real embeddings, BM25 and the MiniLM relevance reranker. | Results from the local implementation support a claim about SQLite BM25 only. A representative full-corpus pilot and repeatable per-case corpus assembly belong to R3. |
| Independent pre-generation verifier | [Research pipeline](../wade_research/pipeline.py) has a separate verification interface and a fail-closed control flow. MiniLM ranks relevance. The [RoBERTa candidate](../wade_research/models.py) scores span answerability. All 30 stored diagnostic scores match their worksheet question/evidence hashes and are finite. | R2 needs human labels, adjudication and an independent check of full support and contradiction. The raw span score has no validated calibration or full-support guarantee. A relevance reranker does not fill this role. |
| Bounded correction and abstention | The research pipeline runs up to two further hybrid searches, merges by passage ID, reranks and reverifies. It bypasses rewrites when the initial or retried evidence is supported. A verifier error blocks generation and retains the evidence IDs. | Query rewriting and the verifier are injected interfaces. R3 must wire and freeze real adapters, bind retries to the same corpus, and verify correction and failure behavior end to end. The application workflow has no independent gate or correction step. |
| Matched three-arm evaluation and metrics | [Runner](../wade_research/runner.py) gives all three arms the same stem and fixed choices. Its adapter factory sees only the case ID. It retains setup and generation failures as matched error rows. [Metrics](../wade_research/metrics.py) summarize an individual arm and provide exact McNemar and Wilson primitives. | There is no connected comparison command or frozen manifest. R3 must implement corpus mapping, resume, stage timings and paired output. R4 must audit actual evidence and implement the prespecified paired joins, Holm adjustment, uncertainty and reporting. |
| Controlled split and missing evidence | [Split utilities](../wade_research/splits.py) clean exact cross-split overlaps and build support-only passage maps. The initial worksheet includes swapped-passage diagnostic candidates. | Audited semantic duplicates and alternate support are still due. Swapped-passage examples do not demonstrate a support-withheld test corpus. |

The deck presents expected improvements as hypotheses. No matched accuracy, coverage, faithfulness or deployment result is available from R1.

## Defects addressed in R1

- The adapter factory received the full labeled case, including option order and the key. It now receives only the opaque case ID. The generator receives a fixed, immutable option sequence.
- The corrective arm built rewrites before checking whether initial evidence passed and narrowed its candidate pool to seven before reranking. It now rewrites only after a failed evidence verdict and gives the reranker up to 20 fused initial candidates, with seven passages sent to verification and generation. The retry loop stops immediately after the first supported verdict.
- Adapter construction failure previously cut off the runner without an outcome for the remaining arms. The runner now keeps a matched error row for each affected arm, and malformed options count as errors rather than inflating coverage. Gate summaries read the verdict field the pipeline emits.

## Reproducibility evidence

Run these checks from the research worktree. The three dataset files were already present. Hash verification read the pinned artifacts without downloading replacements.

```bash
PYTHONPATH=research .venv/bin/python -m wade_research fetch-sciq
PYTHONPATH=research .venv/bin/python -m wade_research audit-splits
PYTHONPATH=research .venv/bin/python -m unittest discover -s research/tests -v
HF_HUB_OFFLINE=1 PYTHONPATH=research HF_HOME="$PWD/research/models" \
  .venv/bin/python -m wade_research retrieval-smoke
.venv/bin/python -m pip check
```

- All three dataset hashes matched the pinned SHA-256 values. Exact question overlaps before cleaning were 12 train–validation, 7 train–test and 0 validation–test. Exact support overlaps were 1, 2 and 0 in the same order. A second pass checked zero exact overlaps after cleaning, idempotence and unchanged test rows. The clean row counts were 11,657 train, 1,000 validation and 1,000 test.
- The cleaned training background contained 10,446 unique nonempty support passages. Its SHA-256 was `ac1c747332ef446dbfd07945b88b17509d769a392288a4e24655252fc8721063` over UTF-8 JSON of the sorted ID/text pairs with no ASCII escaping or separator whitespace. This verifies only the background index input. R3 will freeze each actual case corpus.
- Python 3.14.4, SQLite 3.46.1 and the installed pins in `research/requirements.txt` were checked. The dependency checker reported no broken requirements. Sixteen research tests passed, including regressions for factory isolation, reranking and early stop, failure accounting and gate metrics.
- The offline retrieval smoke indexed 30 validation passages and returned 20 candidates from each retrieval method. It passed 20 fused candidates to the real MiniLM reranker and kept seven for final evidence.
- The validation worksheet still contained 30 cases and zero entries in the full-support, contradiction/ambiguity or reviewer fields. Worksheet SHA-256 was `ffee1ecc925ffc0e05100ef52061d9f154e1ac213e3e4c3c7f8c2be4727fc026`. The candidate score hash check covers each question and passage. R2 should retain an independent reference-answer manifest or compare the unchanged reference answers with the original materials before treating labels as final.

The local `research/results/capacity-pilot.json` recorded 2.355 seconds to index 30 validation passages. It measured embedding the stem, dense similarity and reranking on 10 questions. Observed p50 was 397.6 ms and nearest-rank p95 was 840.4 ms, the maximum in this sample. It excludes keyword fusion, verification, corrective retries, generation, networking, concurrency and full-corpus indexing. The validation retrieval smoke verifies wiring and local model execution. Neither check estimates benchmark accuracy or production capacity.

## Next gate

R2 can proceed with the existing blinded worksheet and verifier research. Team labels remain outstanding. R3 needs the validated verifier decision, a confirmed common generator, audited case construction and a frozen reproducible run. The original paper remains an open source reference. Held-out model outcomes remain unseen.
