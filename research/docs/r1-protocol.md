# R1 research protocol

## Question and scope

Compare dense retrieval, hybrid retrieval and verifier-gated corrective retrieval on the same SciQ questions. The study asks how the full corrective method changes answerable accuracy, unsupported answers and coverage. A gain or loss for the corrective arm measures the combined effect of reranking, verification and retries. Estimating the separate effect of each component would require an ablation.

This is a local CPU study using SQLite FTS5 BM25. The hosted SQL uses PostgreSQL `ts_rank` and its own text query rules. Report results as evidence about the local study. Evaluate course PDFs separately after reviewed questions, reference evidence and source pages are available.

## Matched retrieval arms

| Arm | Initial retrieval | Before generation |
| --- | --- | --- |
| Dense | Up to 20 passages from GTE-small normalized dot product, with similarity at least 0.35 | Send the first 7. Abstain if the list is empty. |
| Hybrid | Up to 20 dense and 20 SQLite BM25 matches. Fuse by reciprocal rank with `k = 60`. | Send up to 7 passages by fused rank. Abstain if the list is empty. |
| Corrective | Use the same hybrid inputs. Pass up to 20 fused candidates to the MiniLM reranker. | Verify the top 7 against the original stem. On a failed evidence verdict, try up to two distinct stem-derived queries in the same case corpus. After each retry, merge the retained evidence with up to 20 newly fused candidates, deduplicate by ID, rerank against the stem and verify the top 7. Generate only after a supported verdict. |

Order ties by stable passage ID. SQLite searches up to 32 distinct case-folded word tokens, tries AND first and falls back to OR if the AND query returns no matches. The runner provides the original stem to initial retrieval, reranking and verification. Corrections may clarify the stem or broaden retrieval terms while preserving the question. They receive no answer key or answer options. The adapter factory receives only an opaque case ID for lookup in the frozen corpus manifest.

Use identical per-case corpus membership, question stem, option order, final evidence limit, generation prompt and decoding settings across arms. Present all four choices only to the common generator. Accept a single A–D option under the runner's parser. Record malformed output as an error. Use temperature zero and freeze the exact generator identity and revision, prompt/template, seed if supported, context and output lengths, request timeout and retry policy in R3. Use the same settings for every arm and record any runtime settings outside the generator's control.

## Evidence, outcomes and review

| Term | Operational rule |
| --- | --- |
| Answerable case | The question is well formed, has one correct option, and reviewers identify a complete, uncontradicted support set in that case's allowed corpus. This is a pre-run label. |
| Supported evidence | The passages actually given to the verifier establish every required part of the answer and permit one consistent answer. Full support can require more than one passage. |
| Insufficient or partial evidence | The passages are irrelevant, omit a required fact or establish only some parts. A correct guess based on model memory still lacks evidence. The verifier records insufficiency and reviewers record the partial-support reason. |
| Contradictory evidence | The passages provide unresolved conflict on a fact needed to answer. The verifier records contradiction. Genuine ambiguity that reviewers cannot resolve remains uncertain. |
| Abstention | A normal outcome when a baseline retrieves no evidence or the corrective arm finishes its allowed correction with insufficient or contradictory evidence. |
| Error | An operation fails, times out or returns malformed data. A verifier outage is a retryable operational error and blocks generation. Record error stages and types in the run manifest and results. The evidence verdict for a failed verifier call is unknown. |

In R2, the team reviews `research/data/validation-review.csv` without the construction key or model scores. Keep case ID, question, reference answer and passages fixed. Mark full support and contradiction or ambiguity as yes, no or uncertain. Mark partial support as no and explain which part is missing. Record reviewer and notes. Have a second reviewer check disputed cases and a sample of agreements. Preserve original reviews, record adjudication separately, and retain unresolved cases as uncertain. Reviewers assessing generated answers should see the source evidence and answer, with arm and gate score hidden where feasible.

The initial worksheet contains 15 paired validation questions. Swapped passages are candidates for insufficient evidence and may still provide alternate support. Use these reviews for exploratory diagnosis. Keep both conditions of a question in the same group and reserve separate reviewed validation groups for independent verifier checks and the R3 pilot so threshold selection and measurement use distinct questions.

## Corpus and evidence withholding

Use the pinned SciQ release and exact split hygiene in `dataset.py` and `splits.py`. Preserve the test split. Remove exact normalized question and support overlaps from earlier partitions and confirm the post-clean counts. Screen near-duplicate questions and passages across splits before sampling. Record methods, flags, adjudication and exclusions. Group duplicate questions and cases that share designated support. Sample one question per group.

Use deduplicated nonempty cleaned training support as the background index. Keep stems, options, answer keys and review labels out of the retrieval index. In an evidence-present case, add the designated held-out support passage if needed. In the paired evidence-withheld corpus, remove that passage and all verified duplicate or alternate support passages. If any background passages must be removed for withholding, remove the same background passages from the present corpus so only the designated support changes between the conditions. Freeze the final corpus membership per case and give all three arms the same corpus for that case.

Before freezing cases, reviewers check that the designated passage supplies full support and audit the remaining corpus for duplicate and alternate support. Screen by normalized text, near-duplicate similarity and an expanded union of lexical and dense candidates. The offline audit may consult the reference answer. Retrieval during the experiment uses only the stem or its derived rewrites. Save the screen depth and removed passage IDs. Exclude unresolved cases from the primary set with an explicit reason. If a post-run audit discovers supporting evidence in an apparent withheld case, report the protocol deviation and give a sensitivity analysis. Preserve the original frozen result and disposition. A screened withheld condition supports conclusions about the audited corpus and screening method.

## Pilot, sampling and freeze

1. **Pilot on validation.** After R2, use up to five reviewed validation groups for warm-up and 20 separate reviewed groups for measurement. Run both evidence conditions and all three arms with the real adapters and representative corpus size. Record the actual sample, index time, memory, per-stage and total latency, failures, and per-case usage. Report reduced coverage if fewer independent validation groups are available. An unavailable verifier or lack of a safe common generator blocks an end-to-end capacity estimate.
2. **Set a budget from the pilot.** Reserve 20% of the available runtime and approved request or token allowance for overhead and recovery. Use measured per-question completion time and usage for all six runs together, including correction and case-specific index work. Set the target to the lower of 100 eligible groups and the groups the remaining time and usage can cover. Use the pilot p95 for time and observed upper usage for caps. Record the available budget, the calculation and the actual selected size. Treat very small samples as exploratory.
3. **Select before generating.** Give every question and duplicate group a stable ID from the pinned data. Sort groups by the digest of `seed:group_id` using seed `20261230` and take the first eligible groups after documented eligibility and support screening. Pick one stable representative per group before scoring. Use the same option shuffle for both conditions and all arms, using seed `20261230` and the existing stem-derived shuffle. Review duplicate or ambiguous options before inclusion. Keep analysis and selection separate from scoring.
4. **Freeze in R3.** Record the dataset and model pins, code SHA and local diff identity, question IDs and eligibility decisions, corpus membership hashes, exact option order, gate and rewrite configuration, generation settings, seeds, installed Python and SQLite/dependency versions, timeout and retry policy, and analysis specification. Save a manifest hash and use it to guard resume. Write one result per case and arm, retain errors and attempted runs, and never select or tune from held-out performance. Held-out text may be used for split and evidence hygiene only before the freeze.

| Artifact | Pinned revision | Use |
| --- | --- | --- |
| SciQ | `2c94ad3e1aafab77146f384e23536f97a4849815` | [Dataset SHA-256 values](../wade_research/dataset.py) verify the split files. |
| Supabase GTE-small | `93b36ff09519291b77d6000d2e86bd8565378086` | Quantized ONNX embedding weights. |
| MiniLM L6 v2 | `233902d25c440f23af6f7d6e94d2946bac0bee0a` | Quint8 AVX2 ONNX reranking weights. |
| RoBERTa SQuAD2 | `2986189b8bb6205b632efbde0704f5fd59f6d528` | Quantized ONNX span scores for validation diagnostics. |

Record the exact [weight paths](../wade_research/models.py) and installed [dependency pins](../requirements.txt) in the freeze manifest. R2 must identify an independently validated full-support verifier or record insufficient evidence. The local Ollama adapter exists. A usable generator revision and a fully reproducible generation configuration still need confirmation in R3.

## Analysis

- **Primary outcome.** Measure answerable accuracy on reviewed evidence-present questions as correct options divided by all selected answerable questions. Abstentions, malformed answers and operational errors count as incorrect. Show counts and 95% Wilson intervals for each arm. On an interrupted run, disclose the full frozen target, unrun IDs and number of complete pairs used for inference.
- **Paired comparisons.** Compare corrective vs. hybrid, corrective vs. dense, and hybrid vs. dense on the same primary question IDs. Use two-sided exact McNemar tests with Holm adjustment across these three comparisons at family-wise 0.05. Report discordant counts, unadjusted and adjusted p-values, and paired accuracy differences with 95% question-level bootstrap intervals using 10,000 draws and seed `20261230`. Verify matching by ID before computing the statistic. Report descriptive uncertainty if too few pairs support stable estimation.
- **Coverage and unsupported answers.** For each arm and condition, divide valid answers by all cases with an attempted outcome. Report audited unsupported answers divided by audited valid answers, with numerator, denominator, audit fraction and 95% Wilson interval. Aim to audit every answer. If needed, freeze a random question-level audit subset before viewing results and report missing audits. Report audited withheld coverage, including unsupported answers as a share of all audited withheld cases. A correct option alone does not prove support.
- **Evidence and gate quality.** Report Recall@7 as the fraction of adjudicated answerable cases whose final evidence contains a complete accepted support set. Include missing audits and operational failures separately. For SciQ, audit the factual statement implied by the stem and selected option as the answer claim. For course PDFs, assess each factual claim against its cited passages and keep the PDF results separate. Compare corrective supported verdicts with independent full-support judgments on the same evidence. Report false passes and false blocks with denominators, and report verifier execution errors separately.
- **Operational measures.** Report error, abstention and retry counts by arm and condition and latency p50/p95 with sample counts and timing scope. Report resource usage and missing or incomplete cases. Treat the present and withheld runs of the same question as paired conditions. Avoid pooling them as independent observations.
