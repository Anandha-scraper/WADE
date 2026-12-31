# R5 local demo script

## Rehearsal setup

Use the research worktree and the Python environment from the [research README](../README.md). The fixture uses cached GTE-small and MiniLM weights. Rehearse with the same laptop and keep the [recorded rehearsal](r5-review-report.md#what-we-measured) available as a fallback.

```bash
export HF_HUB_OFFLINE=1 PYTHONPATH=research HF_HOME="$PWD/research/models"
mkdir -p "$PWD/research/results"
demo_dir="$(mktemp -d "$PWD/research/results/r5-demo.XXXXXX")"
```

Use a fresh directory for each rehearsal because the checkpoint is tied to the source and manifest. This also keeps the existing R3 checkpoint, the team worksheets and the audit results available.

## Opening

Say “WADE retrieves candidate passages from course material. A relevant passage can still answer a different question. The local research prototype tests how evidence checks and corrective retrieval fit into the answer workflow.”

Show the [application and research diagram](r5-review-report.md#application-and-research-architecture). Introduce the fixture as an authored East laboratory example with a support passage and a version where that passage is withheld. The fixture verifier checks for a known passage ID and the fixture generator returns a fixed option.

## Show readiness and resume

```bash
.venv/bin/python -m wade_research comparison status
.venv/bin/python -m wade_research comparison fixture --checkpoint "$demo_dir/fixture.sqlite3"
.venv/bin/python -m wade_research comparison fixture --checkpoint "$demo_dir/fixture.sqlite3"
```

Point to the worksheet progress without opening reviewer data. In the first fixture run, point to `run_kind=authored_fixture` and the completed outcomes. In the second, show that all finished outcomes are retained from the same checkpoint. The review rehearsal produced **six completed and six retained outcomes**, covering the two authored conditions across the three arms. The rehearsal report traces both counts to `fixture_first` and `fixture_resume`. [Recorded evidence](r5-review-report.md#what-we-measured)

Say “The configured case and completed outcomes survive a restart. The numbers on this screen describe the fixture. The held-out comparison will measure answer accuracy and evidence support.”

## Show the withheld corrective outcome

```bash
.venv/bin/python - "$demo_dir/fixture.sqlite3" <<'PY'
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import sys

checkpoint = Path(sys.argv[1]).resolve().as_uri() + '?mode=ro'
with closing(sqlite3.connect(checkpoint, uri=True)) as db:
    stored, = db.execute('SELECT value FROM manifest').fetchone()
    manifest = json.loads(stored)
    assert manifest['run_kind'] == 'authored_fixture'
    withheld, = [case['case_id'] for case in manifest['cases'] if case['condition'] == 'withheld']
    record, = db.execute(
        "SELECT record FROM attempts WHERE case_id=? AND arm='corrective' AND state='finished'",
        (withheld,),
    ).fetchone()
outcome = json.loads(record)
print({
    'condition': 'withheld',
    'arm': outcome['arm'],
    'status': outcome['status'],
    'retries': outcome['retries'],
    'generation_called': 'generate' in outcome['stage_ms'],
})
PY
```

Point to `status=abstained` and `generation_called=False`. Say “This fixture exercises the gate behavior when the designated evidence is missing. On the authored wrong-trial probe, both NLI candidates still accepted evidence from the wrong setting. Independent validation is the next gate.”

## If a command fails on stage

- **Cache or runtime error.** Use the recorded rehearsal and the architecture diagram. Identify the record as a prior local rehearsal. Keep the presentation offline.
- **Checkpoint mismatch.** Use a fresh demo directory, then run both invocations against that directory. The manifest check preserves the earlier run.
- **Questions about the live app.** Use the repository architecture to explain the existing PDF and citation flow. The demo covers the isolated prototype. Report the hosted verifier, tunnel and production integration as separate future work.

Close with the [pending results table](r5-presentation-outline.md#results-slide-placeholders). Mention the remaining human reviews, the validation pilot and the frozen SciQ run. Keep course-PDF evidence requirements separate.
