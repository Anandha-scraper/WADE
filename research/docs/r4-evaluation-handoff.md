# R4 evaluation handoff

R4 analysis and audit tooling is ready for a frozen R3 run. The matched evaluation is blocked. The R2 worksheet still has 0 of 30 reviews complete, no verifier is validated, and no reviewed validation pilot or frozen held-out manifest exists. The course-PDF study is also pending user-provided material and reviewed questions with page evidence.

## Inputs for the matched evaluation

- Use the approved frozen R3 manifest for the pinned SciQ test split and the checkpoint created with that exact manifest. The reader checks the R1 protocol hash, model pins, all three arms, question pairing and the frozen audit subset if one was declared. It refuses fixture or validation-only manifests and reads the SQLite checkpoint without changing it.
- Each frozen question group has one evidence-present case and one withheld case with the same stem and option order. The frozen manifest should retain the matching case IDs and separate corpus hashes. R3 must verify the case audits and the live adapters before freezing. The analysis only checks what the freeze and checkpoint record.
- Keep an ignored local passage catalog from the actual indexes with a JSON object mapping passage IDs to text. The audit template checks that retrieved IDs and normalized text agree. Keep PDF evidence and any PDF results separate.

## Audit and report

On a real checkpoint, create the worksheet and write into a fresh results directory. The paths below refer to artifacts that become available after the R3 gate.

```bash
export PYTHONPATH=research
.venv/bin/python -m wade_research evaluation audit-template \
  --manifest research/results/r3-frozen-manifest.json \
  --checkpoint research/results/r4-checkpoint.sqlite3 \
  --passages research/data/r4-passages.json \
  --output research/data/r4-evidence-audit.csv
.venv/bin/python -m wade_research evaluation report \
  --manifest research/results/r3-frozen-manifest.json \
  --checkpoint research/results/r4-checkpoint.sqlite3 \
  --audit research/data/r4-evidence-audit.csv \
  --output-dir research/results/r4-analysis
```

The worksheet includes executed case-arm outcomes in the prespecified review set. It binds reviews to the frozen manifest, exact outcome and retrieved passages. Preserve the question, options, evidence and identity columns. Use `yes`, `no` or `uncertain` in the applicable fields and give the reviewer name. Add notes and adjudicate disagreements outside the raw checkpoint.

- `answer_supported` applies to valid answers. Check the factual claim implied by the stem and chosen option against the actual retrieved text.
- `support_in_top7` applies to reviewed answerable cases. Check whether the final evidence contains a complete accepted support set for the reference answer.
- `evidence_sufficient` applies to a corrective outcome with a verifier verdict. Judge the same evidence independently for full, uncontradicted support.

The report can run before the audit is complete. Omit `--audit` for an operational snapshot with audit-dependent rates unavailable. Use a new output directory for a fresh snapshot. The worksheet generator creates a fresh file and refuses to overwrite existing reviews. If new arms finish, create a new sheet and transfer any existing reviews by case, arm and matching result hash.

## Denominators and incomplete runs

- `analysis.json` saves all finished observations, explicit unrun case-arm IDs, recorded unfinished attempts and a failure log with stage and error type. It reports retry counts, p50 and p95 latencies, measured token counts, and setup time separately. Billed cost stays unavailable without a usage record.
- `summary.md` presents condition and arm tables. The JSON also includes Wilson intervals, evidence audit counts, false-pass and false-block rates, and verifier execution errors. Uncertain or blank labels remain outside the resolved audit denominators. Audit scope and missing reviews are visible.
- Attempted answerable accuracy counts errors and abstentions as incorrect. When a frozen arm is incomplete, report its attempted accuracy, full target, missing count and best- and worst-case bounds on frozen accuracy. These bounds are separate from the observed Wilson intervals.
- Inference uses the same evidence-present questions with finished outcomes for all three arms. The three exact McNemar comparisons receive Holm adjustment and seeded 10,000-draw percentile intervals on the paired accuracy differences. The withheld condition stays separate. Interpret small or incomplete samples with their denominators and missing results. [Exact McNemar test](https://www.statsmodels.org/stable/generated/statsmodels.stats.contingency_tables.mcnemar.html), [Holm adjustment](https://www.statsmodels.org/stable/generated/statsmodels.stats.multitest.multipletests.html), [paired bootstrap intervals](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.bootstrap.html)

The preparation checks used temporary authored fixtures and verified fixture rejection, strict pairing, interrupted coverage, error handling, frozen audit identity and known adjusted p-values. R4 has no held-out outcomes, run report, or course-PDF results at this checkpoint.
