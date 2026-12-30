"""Read-only integrity checks for blinded verifier worksheets."""
import csv
import hashlib
import json
import math
import tempfile
from pathlib import Path

from .dataset import HASHES, norm, read, review_cases

IDENTITY = ('case_id', 'question', 'reference_answer', 'evidence')
LABEL_FIELDS = ('supports_full_answer', 'contradiction_or_ambiguity', 'reviewer')
LABELS = {'yes', 'no', 'uncertain'}


def digest(value: str) -> str:
    return hashlib.sha256(value.encode('utf-8')).hexdigest()


def read_review(path: Path):
    with path.open(newline='', encoding='utf-8-sig') as file:
        reader = csv.DictReader(file)
        fields = reader.fieldnames or []
        if len(set(fields)) != len(fields) or not set(IDENTITY + LABEL_FIELDS).issubset(fields):
            raise ValueError('Review worksheet has missing or duplicate columns')
        rows = list(reader)
    if not rows:
        raise ValueError('Review worksheet is empty')
    ids = set()
    for row in rows:
        if None in row or any(row[field] is None for field in IDENTITY + LABEL_FIELDS):
            raise ValueError('Malformed review worksheet row')
        if any(not row[field].strip() for field in IDENTITY):
            raise ValueError('Missing case ID, question, reference answer or evidence')
        if row['case_id'] in ids:
            raise ValueError('Duplicate case IDs')
        ids.add(row['case_id'])
    return rows


def label_fields(row):
    support, contradiction, reviewer = (row[field].strip() for field in LABEL_FIELDS)
    support, contradiction = support.casefold(), contradiction.casefold()
    if any(label and label not in LABELS for label in (support, contradiction)):
        raise ValueError('Review labels must be yes, no or uncertain')
    return support, contradiction, reviewer


def read_scores(path: Path, rows):
    payload = json.loads(path.read_text(encoding='utf-8'))
    scores = {row['case_id']: row for row in payload['scores']}
    if len(scores) != len(payload['scores']):
        raise ValueError('Duplicate score case IDs')
    if set(scores) != {row['case_id'] for row in rows}:
        raise ValueError('Scores and review sheet do not match')
    for row in rows:
        score = scores[row['case_id']]
        expected = digest(row['question'] + '\0' + row['evidence'])
        if score['content_sha256'] != expected:
            raise ValueError('Question or evidence changed after scoring')
        if 'reference_sha256' in score and score['reference_sha256'] != digest(row['reference_answer']):
            raise ValueError('Reference answer changed after scoring')
        value = score['answerability_raw_score']
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            raise ValueError('Scores must be finite numbers')
    return payload, scores


def save_report(output: Path, report, *inputs: Path, show=True):
    if any(output.resolve() == path.resolve() for path in inputs):
        raise ValueError('Report path must be separate from its inputs')
    content = json.dumps(report, indent=2, allow_nan=False)
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile('w', encoding='utf-8', dir=output.parent, delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(content + '\n')
        temporary.replace(output)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
    if show:
        print(content)


def audit_initial(root: Path, sheet: Path, scores_path: Path, output: Path, key_path: Path | None = None):
    validation = root / 'validation.parquet'
    if hashlib.sha256(validation.read_bytes()).hexdigest() != HASHES['validation']:
        raise ValueError('Pinned validation dataset hash mismatch')
    expected, key = review_cases(read(root, 'validation'))
    key_path = key_path or sheet.with_suffix('.key.json')
    stored_key = json.loads(key_path.read_text(encoding='utf-8'))
    if sorted(stored_key, key=lambda row: row['case_id']) != sorted(key, key=lambda row: row['case_id']):
        raise ValueError('Construction key does not match the pinned initial worksheet')
    rows = read_review(sheet)
    immutable = sorted(tuple(row[field] for field in IDENTITY) for row in rows)
    if immutable != sorted(tuple(row[field] for field in IDENTITY) for row in expected):
        raise ValueError('Initial review IDs, questions, reference answers or evidence changed')
    _, scores = read_scores(scores_path, rows)
    labels = [label_fields(row) for row in rows]
    complete = [entry for entry in labels if all(entry)]
    resolved = [(support, contradiction) for support, contradiction, _ in complete
                if 'uncertain' not in (support, contradiction)]
    supported = sum(support == 'yes' and contradiction == 'no' for support, contradiction in resolved)
    result = {
        'purpose': 'Readiness check for the original blinded validation worksheet',
        'validation_sha256': HASHES['validation'],
        'immutable_rows_sha256': digest(json.dumps(immutable, ensure_ascii=False, separators=(',', ':'))),
        'rows': len(rows),
        'question_groups': len({norm(row['question']) for row in rows}),
        'score_hash_matches': len(scores),
        'blank': sum(not any(entry) for entry in labels),
        'partial': sum(any(entry) and not all(entry) for entry in labels),
        'complete': len(complete),
        'uncertain': len(complete) - len(resolved),
        'supported': supported,
        'insufficient_or_contradictory': len(resolved) - supported,
        'ready_for_diagnostic': len(complete) == len(rows) and 0 < supported < len(resolved),
    }
    save_report(output, result, sheet, scores_path, key_path, validation)
