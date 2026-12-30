"""Bind withholding reviews to a validation screen and rebuild approved pairs."""
import csv
from dataclasses import replace
import hashlib
import json
from pathlib import Path

from .checkpoint import fingerprint
from .experiment_cases import corpus_fingerprint, validation_draft
from .review import save_report

IDENTITY = (
    'screen_sha256', 'group_id', 'role', 'passage_id', 'question', 'reference_answer', 'passage',
)
FIELDS = IDENTITY + ('disposition', 'reviewer', 'notes')
ALLOWED = {
    'designated': {'supported', 'unsupported', 'uncertain'},
    'background': {'alternate_support', 'keep', 'uncertain'},
}


def _screen_rows(screen: Path):
    content = screen.read_bytes()
    data = json.loads(content)
    manifest = data['manifest']
    if (manifest['run_kind'] != 'validation_retrieval_screen'
            or data['summary']['manifest_sha256'] != fingerprint(manifest)):
        raise ValueError('Expected a validation retrieval screen with a valid manifest')
    digest = hashlib.sha256(content).hexdigest()
    rows = []
    for group in data['records']:
        common = {key: group[key] for key in ('group_id', 'question', 'reference_answer')}
        rows.append({'screen_sha256': digest, **common, 'role': 'designated',
                     'passage_id': group['designated_support_id'], 'passage': group['designated_support']})
        rows.extend({'screen_sha256': digest, **common, 'role': 'background',
                     'passage_id': item['passage_id'], 'passage': item['text']} for item in group['candidates'])
    return manifest, rows


def create_template(screen: Path, output: Path):
    _, rows = _screen_rows(screen)
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open('x', encoding='utf-8', newline='') as handle:
        writer = csv.DictWriter(handle, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(rows)
    return {'groups': len({row['group_id'] for row in rows}), 'review_rows': len(rows)}


def _decisions(expected, reviews: Path):
    with reviews.open(encoding='utf-8-sig', newline='') as handle:
        reader = csv.DictReader(handle)
        if set(reader.fieldnames or ()) != set(FIELDS):
            raise ValueError('Withholding review columns changed')
        rows = list(reader)
    identities = [tuple(row.get(key) for key in IDENTITY) for row in rows]
    if len(identities) != len(expected) or set(identities) != {
        tuple(row[key] for key in IDENTITY) for row in expected
    }:
        raise ValueError('Review rows do not match the validation screen')
    grouped = {}
    for row in rows:
        decision = (row['disposition'] or '').strip().casefold()
        if decision and decision not in ALLOWED[row['role']]:
            raise ValueError('Invalid withholding review disposition')
        if not (row['reviewer'] or '').strip():
            decision = ''
        grouped.setdefault(row['group_id'], []).append((row['role'], row['passage_id'], decision))
    return grouped


def audit(root: Path, r2_sheet: Path, screen: Path, reviews: Path, output: Path):
    manifest, expected = _screen_rows(screen)
    decisions = _decisions(expected, reviews)
    limit = manifest['settings']['background_limit']
    pairs, background, dataset = validation_draft(root, r2_sheet, len(decisions), limit)
    original = {row['case_id']: row['corpus_sha256'] for row in manifest['cases']}
    rebuilt = {case['case_id']: corpus_fingerprint(docs) for pair in pairs for case, docs in pair.cases(background)}
    if original != rebuilt or dataset != manifest['dataset'] or set(decisions) != {pair.group_id for pair in pairs}:
        raise ValueError('Screen background or validation selection could not be reproduced')
    groups = []
    for pair in pairs:
        ratings = decisions[pair.group_id]
        designated = next(decision for role, _, decision in ratings if role == 'designated')
        result = {'group_id': pair.group_id}
        if not all(decision for _, _, decision in ratings):
            result['status'] = 'pending'
        elif any(decision == 'uncertain' for _, _, decision in ratings):
            result['status'] = 'unresolved'
        elif designated != 'supported':
            result['status'] = 'excluded'
        else:
            excluded = tuple(sorted(id_ for _, id_, decision in ratings if decision == 'alternate_support'))
            audited = replace(pair, excluded_ids=excluded)
            result = {
                **result, 'status': 'reviewed',
                'excluded_alternate_support': excluded,
                'cases': [{**case, 'corpus_sha256': corpus_fingerprint(docs), 'passages': len(docs)}
                          for case, docs in audited.cases(background, reviewed=True)],
            }
        groups.append(result)
    record = {'kind': 'withholding_review_status', 'screen_manifest_sha256': fingerprint(manifest),
              'includes_model_outcomes': False, 'groups': groups}
    save_report(output, record, screen, reviews, r2_sheet, show=False)
    return {status: sum(group['status'] == status for group in groups)
            for status in ('pending', 'unresolved', 'excluded', 'reviewed')}
