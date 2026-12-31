# R5 presentation outline

Use this outline to revise the team's Review 1 deck. The opening explains what the project has built. The close shows the evidence still needed before presenting an efficacy result. The existing deck remains the source for its original background and literature discussion.

| Slide | What to show | What to say |
| --- | --- | --- |
| **Why evidence matters** | A retrieved passage gives the correct temperature for the wrong trial. Show the question beside the scope mismatch. | Relevant text can still fail to support the answer. We are testing whether a separate evidence gate can reduce unsupported answers while retaining useful coverage. [Authored probe](r2-verifier-decision.md#local-candidate-evidence) |
| **WADE today and the research prototype** | Put the application and local research paths side by side. Use the diagram from the report. | The application has a page-linked PDF answer workflow. The local Python study adds a verifier interface, corrective retrieval and a checkpoint. A validated verifier and production integration remain future work. [Architecture](r5-review-report.md#application-and-research-architecture) |
| **The matched comparison** | Show dense, hybrid and corrective arms in parallel. Put the common stem, corpus, choices and generator across the top. | The hybrid arm isolates what adding keyword retrieval contributes. The corrective arm tests the combined effect of reranking, verification and retries. Final evidence and generation settings are matched. [Methods](r1-protocol.md#matched-retrieval-arms) |
| **How we prevent leakage** | Show the split roles and an evidence-present/withheld pair. Use the same stem and options in both conditions. | Keep the test split reserved. Build the background from support passages. Remove exact duplicates, screen near-duplicates and adjudicate alternate support before freezing any case. [Split and withholding safeguards](r1-protocol.md#corpus-and-evidence-withholding) |
| **What the verifier probes taught us** | Use the wrong-trial and complete multipart examples. Show expected behavior and observed predictions next to each other. | The tested NLI models can flag direct conflict and still fail on scope or complete support. These examples guide the next design. The team review and independent confirmation are pending. [Verifier decision](r2-verifier-decision.md) |
| **What runs locally** | Demonstrate the authored checkpoint and withheld corrective abstention. Keep the terminal output on the slide only if the live demo is unavailable. | Real local retrieval succeeds in the fixture. The fixture uses a scripted support check and answer function. It exercises behavior and resume. [Demo script](r5-demo-script.md), [observed checks](r5-review-report.md#what-we-measured) |
| **How we will evaluate** | Show the comparison table with each held-out cell explicitly marked **Pending**. List the primary accuracy outcome separately from evidence and operational measures. | For accuracy, errors and abstentions count as incorrect on answerable questions. Show coverage, unsupported-answer rate, Recall@7, claim support, gate errors and latency with their denominators. Paired tests use the same questions. Course PDFs get a separate table. [Analysis plan](r4-evaluation-handoff.md#denominators-and-incomplete-runs) |
| **What unlocks the results** | Show team adjudication → independent verifier confirmation → reviewed validation pilot and frozen manifest → held-out comparison. Note course materials and reviewed questions alongside the separate PDF study. | The review package documents the prototype, failures and protocol. The final results slides depend on the real run and evidence audit. [Pending work](r5-review-report.md#results-still-pending) |

## Results-slide placeholders

Keep the following in an appendix until results exist. Replace **Pending** only with figures from the completed or explicitly partial R4 report. Include the frozen run identifier, evaluated and planned denominators, missing audits and the relevant uncertainty interval on the same slide.

| Condition | Dense | Hybrid | Corrective |
| --- | --- | --- | --- |
| SciQ evidence present | Pending | Pending | Pending |
| SciQ evidence withheld | Pending | Pending | Pending |
| Course PDF study, separate cohort | Pending | Pending | Pending |

If a reviewer asks whether corrective retrieval works today, demonstrate the orchestration and name the fixture components. If asked which arm is better, explain what the matched study will measure and why the held-out comparison is still pending.
