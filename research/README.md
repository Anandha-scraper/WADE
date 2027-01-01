# WADE research workspace

This is an isolated research prototype. It does not change the hosted WADE app, configure a tunnel, deploy models, or produce a matched accuracy comparison. Do not put private course documents or keys into this directory's tracked files.

The [local demo and research report](docs/local-completion-report.md) documents the separate AI evidence review, frozen SciQ designated-passage retrieval benchmark, and commands for the controlled local demo.

Phase R1 fixed the local study design and documented the remaining work. See the [research protocol](docs/r1-protocol.md) and [implementation and source audit](docs/r1-gap-audit.md).

Phase R2 has a [verifier decision and validation handoff](docs/r2-verifier-decision.md). The local probes and readiness checks are complete. Human reviews and independent verifier confirmation remain pending.

Phase R3 has a [runner handoff](docs/r3-runner-handoff.md) for the local comparison CLI, checkpoint and validation-only screening. The authored fixture exercises the integration. The reviewed pilot and final manifest require a validated verifier and a pinned common generator.

Phase R4 has an [evaluation handoff](docs/r4-evaluation-handoff.md) for generating the evidence worksheet and analyzing a real frozen checkpoint. Held-out execution and the separate course-PDF study remain pending.

Phase R5 has a [review report and package](docs/r5-review-report.md) with the presentation outline, local demo, paper and deck checklist, and longer-study protocol. The package uses recorded prototype evidence and leaves the held-out results pending.

Phase D1 has a [local model service runbook](docs/d1-model-service-runbook.md). The pinned reranker passed authenticated loopback and capacity checks. The verifier and combined capacity check remain pending.

## Setup and repeat the local checks

From the repository root, with Python 3.14, x86-64 Linux and internet access:

```bash
python3 -m venv .venv
.venv/bin/pip install -r research/requirements.txt
export PYTHONPATH=research
export HF_HOME="$PWD/research/models"
.venv/bin/python -m wade_research fetch-sciq
.venv/bin/python -m wade_research audit-splits
.venv/bin/python -m wade_research retrieval-smoke
.venv/bin/python -m unittest discover -s research/tests -v
```

The first model run downloads models to the ignored `research/models` directory. The dataset and results are also ignored, and must not be committed. SciQ is [CC BY-NC 3.0](https://huggingface.co/datasets/allenai/sciq); use it for this non-commercial research only. The pinned dataset revision and SHA-256 hashes are in `wade_research/dataset.py`. The local GTE embedder is MIT-licensed, the MiniLM reranker is Apache-2.0, and the candidate RoBERTa SQuAD2 model is CC BY-4.0; exact repositories and revisions are in `models.py`.

On a fresh worktree, use `review-sheet` to create the initial worksheet only if it is absent. The `capacity-pilot` and `score-review` commands accept `--output` for a new destination when repeating checks alongside existing results.

## Team review

Open `research/data/validation-review.csv` in a spreadsheet. For each of the 30 rows, read the question, reference answer and evidence. Fill the full-support and contradiction/ambiguity fields with `yes`, `no` or `uncertain`, and enter the reviewer. Mark partial support `no` and explain the missing fact in notes. Preserve the question, reference answer, evidence and case ID. The construction key and model scores stay private during the initial review. Swapped passages can contain alternate support, so review the text itself. Preserve second reviews and adjudications separately and retain unresolved cases as uncertain.

With `PYTHONPATH=research` set, run `.venv/bin/python -m wade_research review-audit` for readiness and case integrity. For an adjudicated copy, use `--sheet` with the copy and `--key research/data/validation-review.key.json` with the original key. After all decisions are complete, use `review-diagnostic` for an exploratory cutoff. Use `review-confirm` on independently reviewed validation groups after freezing the candidate and cutoff. The [R2 handoff](docs/r2-verifier-decision.md) documents inputs, group rules and uncertainty estimates.

The independent candidate model scores in `research/results/validation-answerability-scores.json` are raw, uncalibrated and should stay hidden from reviewers until they finish. Its span score is not a probability and does not establish that every part is supported or that the evidence is noncontradictory. Do not use it as a production gate. Thirty cases are an initial diagnostic, not enough to claim a reliable accuracy or safety level.

## What is implemented and what is still required

The research core has dense, fused hybrid, and verifier-gated corrective control flows with bounded retries and explicit error/abstention results. A local corpus adapter provides dense search and SQLite keyword search, and a localhost-only Ollama generator adapter is available; the latter requires Ollama and a suitable model to be installed separately. A matched-arm runner is included, but it still needs prepared, human-audited cases and connected model adapters. An independent verifier must be validated before a real matched comparison can run. SQLite BM25 is an approximation, not the same keyword ranking as WADE's production PostgreSQL ts_rank. The small capacity pilot uses local dense similarity plus reranking; it is not an evaluation of the three arms and contains no verifier, generator, network, concurrent users or accuracy measurement.

The split audit removes exact normalized cross-split question and support overlap, preserving the test set; semantic duplicates and alternative support still need review. Corpus construction indexes support text only, not questions, answers or options. Fixed option order is derived from question and seed. Reserve test cases until the validation protocol and sample size are frozen. Audit support-withheld examples for alternate supporting passages before calling them unsupported. Keep all errors and timeouts in the results. Report answerable accuracy with abstentions and errors counted as incorrect, coverage and audited unsupported-answer rate, plus retrieval recall, gate errors, latency and paired comparisons when data permits. Never invent missing labels.

Next: complete team review, choose and calibrate an independent full-support/contradiction verifier, connect the real isolated retrieval and a single common answer generator, freeze a matched sample and configuration, run the three arms, and audit answers. The course-PDF check awaits user-provided material. D1 can finish the local verifier integration after validation. The authenticated tunnel, application integration and manual production deployment are later phases.

Before real Groq calls, verify privately that the previous credential was revoked and its replacement is ready in WADE. Keep credentials out of chat and Git. The commands above run locally.
