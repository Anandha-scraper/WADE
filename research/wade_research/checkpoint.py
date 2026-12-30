"""Persist each attempted case and arm under one immutable manifest."""
from collections import Counter
from contextlib import closing, contextmanager
import fcntl
import hashlib
import json
from pathlib import Path
import sqlite3

from .runner import iter_matched


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def fingerprint(value):
    return hashlib.sha256(canonical(value).encode()).hexdigest()


@contextmanager
def _checkpoint(path, manifest):
    path = path.resolve()
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.with_name(path.name + '.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise ValueError('This comparison already has an active writer') from exc
        with closing(sqlite3.connect(path)) as db:
            tables = {name for name, in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            encoded = canonical(manifest)
            if not tables:
                db.executescript("""
                    BEGIN;
                    CREATE TABLE manifest(value TEXT NOT NULL);
                    CREATE TABLE attempts(
                        id INTEGER PRIMARY KEY,
                        case_id TEXT NOT NULL,
                        arm TEXT NOT NULL,
                        state TEXT NOT NULL,
                        record TEXT
                    );
                    CREATE UNIQUE INDEX final_arm ON attempts(case_id, arm) WHERE state='finished';
                """)
                db.execute('INSERT INTO manifest VALUES (?)', (encoded,))
                db.commit()
            elif tables != {'manifest', 'attempts'}:
                raise ValueError('The output is not a WADE comparison checkpoint')
            elif db.execute('SELECT value FROM manifest').fetchall() != [(encoded,)]:
                raise ValueError('Manifest changed. Resume with the same inputs or use a new output path')
            with db:
                db.execute("UPDATE attempts SET state='interrupted' WHERE state='started'")
            yield db


def execute(path: Path, manifest, cases, adapters_for_case):
    """Keep finished outcomes, including model errors. Retry only unfinished arms."""
    cases = tuple(cases)
    planned = [{key: value for key, value in case.items() if key not in ('corpus_sha256', 'passages')}
               for case in manifest['cases']]
    if canonical(planned) != canonical(cases):
        raise ValueError('Runtime case inputs do not match the manifest')
    with _checkpoint(path, manifest) as db:
        completed = set(db.execute("SELECT case_id, arm FROM attempts WHERE state='finished'"))
        attempt_id = None

        def started(case_id, arm):
            nonlocal attempt_id
            with db:
                result = db.execute("INSERT INTO attempts(case_id, arm, state) VALUES (?, ?, 'started')",
                                    (case_id, arm))
                attempt_id = result.lastrowid

        with closing(iter_matched(cases, adapters_for_case, completed=completed, on_start=started)) as stream:
            for record in stream:
                with db:
                    db.execute("UPDATE attempts SET state='finished', record=? WHERE id=?",
                               (canonical(record), attempt_id))
        records = [json.loads(row) for row, in db.execute(
            "SELECT record FROM attempts WHERE state='finished' ORDER BY id")]
        result = {
            'manifest_sha256': fingerprint(manifest),
            'run_kind': manifest['run_kind'],
            'finished': len(records),
            'retained_from_checkpoint': len(completed),
            'interrupted_attempts': db.execute(
                "SELECT count(*) FROM attempts WHERE state='interrupted'").fetchone()[0],
            'outcomes': dict(Counter(record['status'] for record in records)),
        }
    return result
