# WADE local demo and research report

This milestone delivers a local demo, a SciQ retrieval benchmark, and an exploratory evidence review. It runs without production credentials. The broader phased plan still tracks the matched answer-generation study, the course-PDF study, verifier validation, the live tunnel, and deployment. [Phased plan](../../WADE-PHASED-PLAN.md)

## Evidence review

Codex reviewed all 30 blinded cases across 15 question groups. The review found **15 with full textual support, 14 without full support, and 1 uncertain**. Each judgment has a rationale and numbered references into its supplied evidence. The verifier scores and construction key stayed out of the review. The separate AI annotation file records the reviewer and binds each decision to the original question, reference answer, and evidence with a content hash. The audit checked all 30 case IDs, hashes and citation positions. The source worksheet stayed byte-for-byte unchanged and has zero completed human reviews.

The uncertain case links force to acceleration but leaves the constant-velocity case and net-force condition implicit. It illustrates why a plausible reference answer and relevant-looking evidence can still require adjudication. These counts describe one AI review of the initial worksheet. They establish neither reviewer agreement nor a decision threshold for a verifier.

## Retrieval benchmark

The benchmark compares dense GTE-small retrieval, dense plus SQLite FTS5 BM25 fused by reciprocal rank, and MiniLM reranking of the fused candidates. All methods receive the same question stems, the same corpus, and up to seven final results. The reranker receives up to 20 fused candidates. The corpus contains the deduplicated SciQ test support passages and 256 cleaned training distractors. The first 100 eligible questions in seeded hash order were selected, with one question per exact normalized question and designated passage. No answer choices or reference answers enter retrieval.

The manifest locks the selected questions, corpus hash, dataset and model pins, retrieval settings, source hashes, and runtime versions. The measured outcome is whether the specific dataset-designated passage appears in the first 1, 3, or 7 results. Retrieval on the sampled questions began after the manifest was frozen. The benchmark leaves alternate evidence, answer accuracy, and real verifier behavior to separate studies.

### Measured results

The frozen run used **100 queries and 1,140 passages** on an Intel Core i5-12500H with four ONNX inference threads. The corpus contained 884 deduplicated test support passages and 256 cleaned training distractors. Every method completed all 100 queries. The table reports the number of designated passages found, out of 100 queries, and the first run's local latency.

| Retrieval method | At rank 1 | In top 3 | In top 7 | Median | p95 | Errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Dense | 85 | 96 | 97 | 4.76 ms | 7.41 ms | 0 |
| Hybrid | 88 | 96 | 98 | 6.66 ms | 9.37 ms | 0 |
| Hybrid + MiniLM reranker | 95 | 99 | 99 | 768.11 ms | 1,087.98 ms | 0 |

Reranking put the designated passage first for seven more queries than hybrid alone. Hybrid and reranked latencies include the earlier retrieval stages, and each query reuses its dense and fused candidates across methods. Model loading took 0.21 seconds and indexing took 43.51 seconds separately. These measurements cover warmed, sequential retrieval on one laptop. They exclude verification, generation, network calls and concurrency.

The repeat produced identical ranked passage IDs for all 100 queries and the same zero error counts. The frozen manifest fingerprint was `401e6c6386e2bb84dc5c31eebdec31fc2f21425948c350221a86e7a79dbad13d` and both runs returned rank fingerprint `d40d061ec166ca307e3650df717e191c2bacdbc56aa6d4bdd1d62a77bd69906a`. The repeat reranking median was 717.02 ms. Both raw runs, the manifest, and the demo transcript are saved locally under `research/results/wade-local-completion/`.

## Run the local demo

From the repository root, use the cached models and the Python environment from the [research setup](../README.md#setup-and-repeat-the-local-checks). If you need to populate the model cache on a fresh worktree, run the setup through `retrieval-smoke` before setting offline mode.

```bash
export PYTHONPATH=research HF_HOME="$PWD/research/models" HF_HUB_OFFLINE=1
export OPENBLAS_NUM_THREADS=1
.venv/bin/python -m wade_research local-demo
```

The demo asks for the wiring material and start day of an authored East trial. It uses real local GTE-small retrieval, SQLite BM25, and MiniLM reranking. A fixture supplies the verdict from known passage IDs and supplies fixed answer text. All three cases produced the expected outcome.

| Evidence supplied | Observed result |
| --- | --- |
| Copper wiring and a Monday start | Answered with both supporting excerpts cited. |
| Copper wiring only, with a different trial as a distractor | Abstained after one retry. Generation was skipped. |
| Copper wiring with Monday and Tuesday both stated | Abstained after one retry. Generation was skipped. |

## Reproduce the checks

Run the following from the repository root after setting the environment above. The AI audit uses the locally saved worksheet from this milestone. A fresh worktree needs a private copy of that file and the original worksheet to rerun the audit. Keep both files in `research/data/`. All 41 research tests passed.

```bash
.venv/bin/python -m wade_research ai-review-audit
.venv/bin/python -m unittest discover -s research/tests

mkdir -p "$PWD/research/results"
run_dir="$(mktemp -d "$PWD/research/results/local-retrieval.XXXXXX")"
.venv/bin/python -m wade_research retrieval-benchmark freeze \
  --manifest "$run_dir/manifest.json"
.venv/bin/python -m wade_research retrieval-benchmark run \
  --manifest "$run_dir/manifest.json" --output "$run_dir/first.json"
.venv/bin/python -m wade_research retrieval-benchmark run \
  --manifest "$run_dir/manifest.json" --output "$run_dir/repeat.json"
```

Compare the two `manifest_sha256` and `rank_sha256` fields in the printed summaries. The rank fingerprint includes each query's retrieved IDs and any errors. Timing varies between runs. The benchmark writes the manifest and per-query results to its output directory, and each run requires a fresh filename. Keep that directory under the ignored `research/results/` tree.

## Remaining research and release work

The original controlled comparison still needs reviewed evidence, a validated full-support verifier, a pinned common generator, and a frozen comparison manifest. Course-PDF claims need course material and reviewed examples. The local bridge and consent preparation stay available for later integration. The live tunnel and manual release require their own verification and authorization.
