# R3 runner handoff

The local runner and resume checks are in place. R3 remains open for a validated full-support verifier, a pinned common generator and the reviewed validation pilot. R2 still owns the blinded worksheet. No held-out questions were sent to retrieval or generation in R3. The existing split hygiene reads held-out text only to exclude exact overlap from earlier splits.

## Matched paths and bounds

The three arms share the original question, fixed choices, corpus and evidence limit. Dense uses up to 20 GTE-small matches at similarity 0.35 or higher. Hybrid combines up to 20 dense and up to 20 SQLite BM25 candidates with reciprocal rank fusion at `k = 60`. Both baselines keep at most seven passages for generation. The corrective arm gives the reranker up to 20 fused initial candidates and verifies the best seven. On a failed evidence verdict it can issue up to two distinct stem-derived rewrites against the same in-memory corpus. Each retry merges the retained evidence with up to 20 newly fused candidates, deduplicates by passage ID, reranks against the original stem and verifies the top seven again. The verifier sees the original question and evidence. The generator alone receives the choices. Verifier errors stop the arm before generation.

The research rewrite adapter removes fixed question boilerplate and selected function words, retaining negation, numbers and scope terms. Rewrites also bypass exact duplicates of the original stem or an earlier rewrite. The candidate pool is deliberately wider before reranking so a passage below the baseline's first seven can enter the verified evidence. This is the local SQLite study from R1.

## What runs now

| Command | Scope and output |
| --- | --- |
| `comparison status` | Checks reviewer completion and whether the local Ollama executable or port is available. |
| `comparison fixture` | Two authored conditions across all three arms with real local GTE-small, SQLite and MiniLM retrieval. A fixture-only support-ID check and constant generator exercise I/O and abstention. The manifest labels the output as an authored fixture with no benchmark results. |
| `comparison validation-screen` | Selects deterministic validation draft groups outside the R2 worksheet. Screens only the case background for possible alternate support. Writes local candidates and a draft provenance manifest without generating an answer or assigning a human label. |
| `comparison audit-template` and `comparison audit-check` | Create and validate a separate R3 worksheet tied to the exact screen contents. A reviewed, resolved group can be rebuilt with its recorded exclusions and fresh corpus hashes. |
| `comparison pilot` | Reports readiness and exits before executing any arm while the validated verifier and common generator are unavailable. |

The SQLite checkpoint records the manifest and each case/arm attempt in committed transactions. Manifest identity includes the case list, order and corpus hashes, the dataset and model pins, runtime versions, seed, retrieval settings, source HEAD and content hash, and the R1 analysis specification hash. Each result records evidence IDs, outcome, timings, retry count and error stage. The measured generator adapter can add token counts. The fixture manifest identifies its synthetic adapters and has no timeout settings. Real timeout settings belong in the pilot and final manifests.

The checkpoint accepts one writer. A restart preserves all completed observations, including model errors. An attempt interrupted before the final result is written stays in the history and its arm can run again. A resume with changed inputs or settings requires a different output path. Unit tests cover a deliberately interrupted hybrid arm, finished failures and changed settings. The local Ollama adapter checks an exact model digest before and after a measured request, uses bounded context, output and timeout settings, and captures input/output tokens. Its transport was tested without a live model. A real pilot needs a pinned model on a local-only Ollama server. [Model list](https://docs.ollama.com/api/tags), [generation API](https://docs.ollama.com/api/generate), [local-only configuration](https://docs.ollama.com/faq)

## Validation corpus and alternate-support review

The background comes from deduplicated, pinned SciQ training support after exact split cleaning. A draft pair uses the same options and question in both conditions. The present condition adds the designated passage. The withheld condition uses the common background. Exact copies of the designated support and reviewer-identified alternate passages are excluded from both backgrounds. Passage hashes are calculated separately for present and withheld conditions. Validation selection excludes questions and evidence from the original R2 worksheet by normalized text. Near-duplicate and source overlap across development, confirmation and pilot groups still need human review before a freeze.

The alternate-support screen takes the union of question-only dense and lexical matches, passages similar to the designated support, and high-overlap five-token shingles. Using the designated support for duplicate screening is separate from question retrieval during a run. A screen match is a review candidate. A candidate outside the screen can still contain alternate support.

The R3 audit CSV is separate from `research/data/validation-review.csv`. For its designated rows, use `supported`, `unsupported` or `uncertain`. For background rows use `alternate_support` for evidence that would still justify the answer, including passages that do so together, `keep` for reviewed passages that may stay, or `uncertain`. Enter a reviewer on every row and keep the case IDs and source text fixed. A group with missing or uncertain decisions stays out of the reviewed set. For a resolved group, `audit-check` verifies the original screen and corpus, then writes updated hashes after exclusions. These are still validation preparation artifacts.

## Reproduce the independent checks

```bash
export HF_HUB_OFFLINE=1 PYTHONPATH=research HF_HOME="$PWD/research/models"
.venv/bin/python -m wade_research comparison status
.venv/bin/python -m wade_research comparison fixture
.venv/bin/python -m wade_research comparison validation-screen --full-background --questions 4 \
  --output research/results/r3-validation-screen-full.json
.venv/bin/python -m wade_research comparison audit-template \
  --screen research/results/r3-validation-screen-full.json \
  --output research/data/r3-withholding-review.csv
.venv/bin/python -m wade_research comparison audit-check \
  --screen research/results/r3-validation-screen-full.json \
  --reviews research/data/r3-withholding-review.csv \
  --output research/results/r3-withholding-audit.json
.venv/bin/python -m unittest discover -s research/tests -v
```

The screen and audit-template commands preserve existing files. Use new paths for fresh screens or review templates. Resume the fixture using the same checkpoint and source state. Local datasets, worksheet and raw result files use Git-ignored directories.

## Observed checks

- All 27 research tests passed. The actual fixture checkpoint stored six distinct case/arm outcomes and a second run reused all six. The corrective arm abstained on the withheld fixture without reaching generation.
- The full screen used 10,446 cleaned training support passages and four draft validation groups. It found 142, 111, 92 and 98 distinct candidates across the four groups. Embedding preparation took 741.6 seconds with a peak process RSS of 1,367 MiB. This retrieval-only measurement does not estimate time or token use for a matched pilot.
- The screen is in `research/results/r3-validation-screen-full.json`. The separate `research/data/r3-withholding-review.csv` contains 447 review rows, including the four designated passages. The intake check reconstructed the draft corpora and returned four pending groups in `research/results/r3-withholding-audit.json`. The original R2 files retained their prior hashes.

## Pending before the R3 gate

- Finish and adjudicate the R2 reviews and validate a verifier on independent reviewed data. Connect it to the corrective arm and exercise failure and abstention with the real adapter.
- Complete the R3 support and alternate-support audit on a separate validation set. Resolve flagged duplicate groups and keep the pilot groups separate from R2 development and confirmation.
- Confirm a local-only, licensed common generator with pinned weights, runtime, prompt behavior and decoding settings. Record real verifier and generator timeouts. No Ollama executable or listener was present at the start of this phase.
- Run the reviewed six-run-per-question validation pilot with both real adapters. Measure time, token or request use and failures. Use the R1 budget rule to select the paired held-out sample and freeze the experiment manifest. Stop before the held-out run.
