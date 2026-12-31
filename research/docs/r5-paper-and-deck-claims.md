# R5 paper and deck claim checklist

This checklist is based on the team's Review 1 deck dated 17 December 2026 and the research worktree. The original `WADE-Paper.docx` is still unavailable at its recorded path. The paper items below identify sections to check once that draft is available. The checklist is a companion document for later revisions.

## Review 1 deck

| Existing slide or section | Update for the next review | Evidence |
| --- | --- | --- |
| **Problem Statement** and **Expected Outcome** | Preserve the question about reducing unsupported answers while retaining coverage. Label better accuracy, faithfulness, retrieval recall and coverage as hypotheses until the held-out study is reported. | [Review report](r5-review-report.md) |
| **PICO Framework** and **Objectives** | Include hybrid retrieval in the comparison. The objectives already list dense, hybrid and corrective. Align the PICO slide with those arms and the shared conditions. | [Matched arms](r1-protocol.md#matched-retrieval-arms) |
| **Proposed Solution** and **System Architecture** | Show PostgreSQL/pgvector rank fusion on the application side and SQLite BM25 plus GTE-small on the local study side. Mark the independent verifier and common generation adapter as pending validation. Keep post-generation citation checks with the application. | [Architecture and scope](r5-review-report.md#application-and-research-architecture) |
| **Research Gap**, **Proposed Methodology** and **Novelty / Innovation** | Describe the cross-encoder as a relevance reranker. Full support and contradiction detection are a separate decision. Say the local loop can retry and abstain with a fixture or injected verifier. Describe the calibrated gate as the research design under evaluation. | [Verifier decision](r2-verifier-decision.md), [runner handoff](r3-runner-handoff.md) |
| **Technologies / Tools** | Name the Python audit and reporting implementation used today. Treat the slide's Ragas reference as planned tooling unless the team adds and documents an actual Ragas workflow. Keep local ONNX profiling separate from provider generation. | [Research dependencies](../requirements.txt), [R4 tooling](r4-evaluation-handoff.md) |
| **Dataset / Experimental Data** | Show exact split cleaning as verified. List semantic duplicate and alternate-support audit as follow-up work. The authored probe, calibration worksheet and retrieval screen serve different purposes. Distinguish all of them from the reserved test comparison. | [Split audit](r1-gap-audit.md), [withholding review](r3-runner-handoff.md#validation-corpus-and-alternate-support-review) |
| **Expected Outcome** and **Publication Plan** | Use tested implementation facts and the observed wrong-scope and multipart failures as preliminary evidence. Keep results tables pending. Insert actual frozen counts, audit denominators, uncertainty and failure records after R4. | [Observed evidence](r5-review-report.md#what-we-measured), [analysis outputs](r4-evaluation-handoff.md#denominators-and-incomplete-runs) |
| **Conclusion** | State what the local work proves about retrieval, corrective control flow and resume. Separate that from verifier reliability, measured benchmark improvement and production availability. | [Review report](r5-review-report.md#results-still-pending) |

## Paper sections to check when the draft is available

- **Abstract and contributions.** State the closed-corpus educational setting and the proposed matched comparison. Reserve claims about fewer unsupported answers, preserved coverage and practical deployment for evidence from those gates.
- **System description.** Specify which architecture belongs to the private PDF product and which belongs to the isolated SciQ study. State the local ranking algorithm, per-arm evidence budget and boundaries of the correction loop. Citation ID checks establish traceability to retrieved material. Claim support requires a separate review.
- **Methods.** Specify the pinned data, exact split cleaning, remaining semantic checks, grouped sampling, withholding audit, fixed option order and common generator. Describe how calibration and independent validation use disjoint groups. Keep the threshold and exact experiment settings pending until frozen.
- **Results and discussion.** Attribute every measured number to the observed task, source artifact and denominator. Keep authored probe examples and local capacity measurements outside the benchmark tables. Once the real report exists, include the frozen sample, uncertainty, missing audits and failures. Preserve a separate subsection for the course-PDF study.
- **Limitations and conclusion.** Address wrong-scope failures and multipart support, the difference between SQLite and PostgreSQL ranking, laptop availability and operational error handling. Separate implemented behavior in code, observed local behavior and prospective deployment.

When the original paper is available, check these items against its actual wording and tables before revising it. The current checklist records proposed changes, with exact paper claims still unverified.
