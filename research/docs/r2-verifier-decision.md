# R2 verifier decision and validation handoff

**Evidence is insufficient to select a full-support verifier or freeze an operating threshold.** All 30 initial worksheet cases matched the pinned validation data and existing evidence hashes. None had a completed human review at this checkpoint. The local probes exercised three candidates without using worksheet labels or held-out questions.

## Worksheet and review

`review-audit` regenerates the original case identities in memory from the pinned SciQ validation file and checks the construction key, case IDs, questions, reference answers, evidence and score hashes. It accepts row reorderings and checks the review fields. It writes aggregate readiness to the local `research/results/r2-review-audit.json`. The existing worksheet, its key and stored candidate scores were preserved.

The team's next action is to complete `supports_full_answer`, `contradiction_or_ambiguity` and `reviewer` for every row in the local `research/data/validation-review.csv`. Use `yes`, `no` or `uncertain` for the first two fields. Mark partial support `no` and note the missing fact. Mark explicit contradictory evidence `yes` in the second field and use `uncertain` for unresolved ambiguity. Keep case IDs, questions, reference answers and evidence intact. Keep the construction key and candidate scores private until reviewers finish their initial independent pass.

Have a second reviewer check disagreements and a sample of agreements. Preserve the original worksheet and log second opinions and adjudications separately by case ID. Use a copy with adjudicated labels for diagnosis. Keep unresolved rows as `uncertain` and report their count and reasons. Exclude them from threshold fitting and primary rates.

## Local candidate evidence

All timings below used the same i5-12500H laptop, ONNX Runtime CPU and two intra-op threads. Each process loaded one cached model, warmed up, then ran eight short scenarios three times. Peak RSS includes Python and the model. The NLI times include all claim/passage pairs used for one scenario. The span probe makes one query against the joined passages. These measurements exclude retrieval, question decomposition, generation, networking, concurrency and realistic long inputs.

| Candidate | Pinned model and runtime | Load | Peak RSS | Scenario p50 / p95 |
| --- | --- | ---: | ---: | ---: |
| RoBERTa SQuAD2 span scorer | CC BY 4.0, `2986189b8bb6205b632efbde0704f5fd59f6d528`, 124.9 MB quantized ONNX | 0.360 s | 296.1 MiB | 16.22 / 22.69 ms |
| MiniLM2 L6 NLI | Apache 2.0, `b95119ce93d3e065de6214e38cd4a97b0f2f2c6d`, 82.8 MB AVX2 ONNX | 0.282 s | 231.1 MiB | 17.16 / 99.83 ms |
| DeBERTa v3 small NLI | Apache 2.0, `fa2804872c3b4bd748f38c0185cc85775361e735`, 172.5 MB AVX2 ONNX | 0.924 s | 674.8 MiB | 25.54 / 147.59 ms |

Model evidence comes from the pinned [RoBERTa repository metadata](https://huggingface.co/api/models/omar2205/roberta-base-squad2-onnx/revision/2986189b8bb6205b632efbde0704f5fd59f6d528), [MiniLM2 model card](https://huggingface.co/cross-encoder/nli-MiniLM2-L6-H768/tree/b95119ce93d3e065de6214e38cd4a97b0f2f2c6d) and [DeBERTa model card](https://huggingface.co/cross-encoder/nli-deberta-v3-small/tree/fa2804872c3b4bd748f38c0185cc85775361e735). Public weight downloads used no paid inference. The three probes ran offline from the local cache.

| Authored scenario | Expected | MiniLM2 probe | DeBERTa probe | Span margin |
| --- | --- | --- | --- | ---: |
| Paraphrased support | Supported | Insufficient | Supported | 2.71601 |
| Multipart, both parts present | Supported | Insufficient | Contradictory | 0.65132 |
| Multipart, temperature missing | Insufficient | Insufficient | Contradictory | 0.38154 |
| Irrelevant passage | Insufficient | Insufficient | Insufficient | -1.19455 |
| Correct temperature for the wrong trial | Insufficient | Supported | Supported | 7.52940 |
| Direct contradiction | Contradictory | Contradictory | Contradictory | 6.40332 |
| Conflicting passages | Contradictory | Contradictory | Contradictory | -2.84377 |
| Supported negation | Supported | Supported | Supported | 4.99519 |

The two NLI models received prepared declarative claims for each required part, paired with combined and individual passages. For this probe, a top-ranked contradiction in any pair blocked the case. That rule let an unrelated individual passage veto a fully supported multipart case in DeBERTa. Both NLI probes accepted the wrong-trial passage. MiniLM2 was lighter but missed support on the paraphrased and complete multipart examples. The span scorer ranked the wrong scope and direct contradiction above every supported example. Its margin provides an extractive answerability diagnostic only.

Keep NLI as an experimental component. Any follow-up design needs an explicit way to derive all required claims from the original question and passages without reference answers or a generated final answer, track scope and coreference, and assess cross-passage conflicts. Evaluate that end-to-end input pipeline on reviewed validation cases. MiniCheck Flan-T5-Large is another claim-level research option, with a binary support output. It was not executed in R2 and would still need a way to identify contradictory sources and validate the inputs. [MiniCheck model card](https://huggingface.co/lytang/MiniCheck-Flan-T5-Large/tree/96eafd01cee2d16cf81aaa2fb226b14f422a37b3)

The probe cases are authored diagnostics. Their expected outcomes belong only to the probe and were never copied into reviewer fields. The local `research/results/r2-probe-span.json`, `r2-probe-minilm.json` and `r2-probe-deberta.json` hold raw values and per-scenario timings. The commands below reproduce these files.

## Calibration and independent confirmation

1. **Development.** Start with the original 15 question groups after all rows are reviewed. `review-diagnostic` reports an exploratory fixed-score cutoff, just above the highest observed negative score, and the resulting supported coverage. Its zero false passes are a consequence of how the cutoff is fit. It reports group-level descriptive intervals and does not treat the in-sample rate as a performance estimate. Fit only a pinned score rule with a clear acceptance direction. Preserve the diagnostic and its hash before examining confirmation scores. If coverage is inadequate, report the deficit and keep the gate off.
2. **Independent validation.** Collect fresh reviewed questions from validation, disjoint from development and the later R3 pilot. Screen exact and semantic question and evidence overlap. Keep all conditions of a question together and avoid repeated source passages across supposedly independent groups. Include full support, multipart support, partial support, irrelevant evidence, wrong scope and conflicting evidence. Keep model scores hidden from reviewers. Freeze model, score definition and operating point before confirmation. A method change requires fresh confirmation data.
3. **Confirmation.** `review-confirm` checks disjoint case IDs, normalized stems and evidence, matching model revision and score definition, finite matched scores, and reference-answer hashes. It applies the frozen threshold without fitting again. It reports the fraction of negative question groups with any false pass and positive groups where all supported cases pass, with Wilson intervals. It also reports an exact one-sided upper bound when no false passes occur. Report results by failure category alongside the aggregate, including missing or uncertain labels.
4. **Sample size.** Choose a false-pass bound and useful coverage target before confirmation. For scale, even zero false passes among 15 independent negative groups leaves an 18.1% one-sided 95% upper bound. A planning target of 5% would need at least 59 independent negative groups with zero false passes, plus enough fully supported groups to judge coverage. The current 15 groups are for development and do not count toward independent confirmation.

No candidate is wired into the gate. Contract tests exercise full support, insufficiency, partial support, contradiction, malformed responses and verifier outage. Only full support reaches generation. Missing and contradictory evidence lead to abstention when correction ends. Malformed and unavailable verifier responses produce operational errors with the verdict unset.

## Run records

```bash
export PYTHONPATH=research HF_HOME="$PWD/research/models"
.venv/bin/python -m wade_research review-audit
HF_HUB_OFFLINE=1 .venv/bin/python -m wade_research verifier-probe span
HF_HUB_OFFLINE=1 .venv/bin/python -m wade_research verifier-probe minilm
HF_HUB_OFFLINE=1 .venv/bin/python -m wade_research verifier-probe deberta
.venv/bin/python -m unittest discover -s research/tests -v
```

After review, `review-diagnostic --sheet <development.csv> --scores <development-scores.json> --output <frozen-diagnostic.json>` records the exploratory rule. `review-confirm --development <frozen-diagnostic.json> --sheet <independent.csv> --scores <independent-scores.json> --output <confirmation.json>` checks a separate set using the same score definition. Keep those artifacts private with the initial raw scores and record the frozen diagnostic hash.

The local checks passed with 20 tests. There was no real threshold fit or confirmation because human reviews are pending. Finish R2 only after the reviewed validation evidence and a model decision, including an insufficient-evidence decision if warranted, are recorded. Held-out model outcomes remain unseen.
