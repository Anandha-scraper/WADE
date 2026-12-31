# WADE longer-study protocol

The review run establishes one fixed comparison. The longer study tests whether the conclusions hold across new educational questions, document types and model versions. Keep research, course-PDF evaluation and hosted operations as separate sources of evidence.

## Finish the review run

1. Complete the initial blinded worksheet. Preserve individual decisions, have a second reviewer check disagreements and a sample of agreements, then record adjudication. Count uncertain cases and why they remained uncertain.
2. Develop a method that checks each required part of the original question against the retrieved evidence and distinguishes insufficient support from conflicting evidence or verifier failure. Include wrong-entity, wrong-trial and multipart examples. Use the initial worksheet for diagnosis and reserve disjoint reviewed groups for confirmation.
3. Predeclare the operating criteria for false passes and supported coverage. Plan enough independent negative and positive groups for useful uncertainty estimates. Treat several conditions built from the same question as one group. Keep a failed confirmation as evidence for that version. Use a fresh confirmation set after a method change. [R2 validation and sample planning](r2-verifier-decision.md#calibration-and-independent-confirmation)
4. Complete the alternate-support audit, confirm the common generator and run the reviewed validation pilot. Freeze case membership, evidence conditions, sample size, generator settings, verifier version and analysis plan before evaluating the test split. Keep interrupted runs and failures in the checkpoint. [R3 handoff](r3-runner-handoff.md), [R4 analysis handoff](r4-evaluation-handoff.md)

## Add independent batches over the following months

| Work | What to record |
| --- | --- |
| **Expand the review set** | Add full support, partial support, irrelevant evidence, misleading scope, contradiction and multi-passage cases. Draw a blinded sample from the intended use and document separately any deliberate oversampling of failures. Record reviewer agreement, adjudication, unresolved counts and the group-level denominator. |
| **Evaluate additional science questions** | Deduplicate across development, confirmation, pilot and final batches by stem, meaning and shared support. Keep evidence-present and withheld variants in one group. Freeze the measured and audit subsets before outcomes. Report each new batch with its own sampling and exclusions. |
| **Add course-PDF cohorts** | Use approved study materials and reviewed questions with page references. Record course or source group, document revision, extraction quality, required facts and alternate support checks. Reserve new source groups for replication. Publish separate tables for PDF and SciQ outcomes. |
| **Investigate failures** | Sample ordinary cases and inspect disagreement, unsupported answers, false blocks, conflicts, retrieval misses, timeouts and provider errors. Use blinded answer and evidence audits where feasible. If an audit finds support in a withheld case, preserve the original result and report the protocol deviation and sensitivity analysis. |
| **Retest after changes** | For a new reranker, verifier, threshold, corpus rule or generator, freeze a successor run using a fresh evaluation batch. Keep the comparator arms and budgets matched within the batch. Use prior held-out cases for regression diagnostics only once their outcomes are known. |

## Monitor quality and operation

Before hosted rollout, verify the laptop service with representative context lengths, load, concurrency and recovery scenarios. Measure cold and warm latency, queue wait, memory, provider usage and timeout rates. Keep the test evidence separate from the prototype rehearsal and small retrieval pilot.

If a later release is authorized, record its version and monitor gate verdicts, abstentions, operational errors, retries, evidence auditing coverage and latency by stage. Distinguish verifier outages from insufficient evidence. Use an independently reviewed sample to track false passes, false blocks and claim support alongside coverage. Keep raw passages, questions and credentials out of routine telemetry. Set alert and pause criteria before rollout, then record outages, rollback and recovery under the affected version.

## Preserve run identity

- Give each frozen run a distinct output directory, manifest hash and checkpoint. Store the parent run reference, source commit, split and corpus hashes, case and review versions, model revisions, thresholds, rewrite rules, generator settings, audit scope and analysis version.
- Resume an interrupted run only with its original manifest. A new configuration starts a successor run. Preserve the original checkpoint and results. If an audit or analysis correction is needed, publish a new version tied to the same raw outcomes with the correction documented.
- Keep datasets, worksheets, model weights, private score files and raw checkpoints in approved local storage outside Git. Keep protocols, code and approved summaries reviewable in Git. Confirm an approved backup before cleaning local artifacts.

The review package can add results once the frozen run and evidence audit exist. The longer study closes after the independent cohorts and remaining application checks have their own documented evidence.
