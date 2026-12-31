"""Read a frozen R4 checkpoint and produce an audit worksheet or report."""
from contextlib import closing
import csv
import hashlib
import json
import math
from pathlib import Path
import sqlite3

from .checkpoint import canonical, fingerprint
from .dataset import HASHES, REVISION, norm
from .evaluation_metrics import CONDITIONS, VERDICTS, summarize_evaluation
from .runner import ARMS, parse_option

IDENTITY = ('manifest_sha256', 'result_sha256', 'case_id', 'arm')
LABELS = ('answer_supported', 'support_in_top7', 'evidence_sufficient')
AUDIT_FIELDS = (*IDENTITY, 'condition', 'question', 'chosen_option', 'reference_option', 'evidence_ids', 'evidence',
                *LABELS, 'reviewer', 'notes')
LETTERS = 'ABCD'


def _frozen_manifest(path: Path):
    manifest = json.loads(path.read_text(encoding='utf-8'))
    dataset = manifest.get('dataset', {})
    if (manifest.get('schema_version') != 1 or manifest.get('run_kind') != 'heldout_sciq'
            or manifest.get('benchmark_results') is not True or dataset.get('split') != 'test'
            or dataset.get('revision') != REVISION or dataset.get('file_sha256') != HASHES):
        raise ValueError('R4 requires the frozen held-out SciQ manifest')
    protocol = Path(__file__).resolve().parents[1] / 'docs/r1-protocol.md'
    if manifest.get('analysis_protocol_sha256') != hashlib.sha256(protocol.read_bytes()).hexdigest():
        raise ValueError('Frozen analysis protocol does not match the R1 protocol')
    adapters = manifest.get('adapters', {})
    for name in ('verifier', 'generator'):
        pin = adapters.get(name)
        if not isinstance(pin, dict) or not all(isinstance(pin.get(key), str) and pin[key].strip()
                                               for key in ('model', 'revision')):
            raise ValueError(f'The frozen manifest requires a pinned {name}')
    if tuple(manifest.get('arms', ())) != ARMS or not manifest.get('cases'):
        raise ValueError('Expected a nonempty frozen sample and all three arms')
    groups = {}
    cases = {}
    for case in manifest['cases']:
        id_, group, condition = case['case_id'], case['group_id'], case['condition']
        choices = case['choices']
        if (not isinstance(id_, str) or not id_ or id_ in cases or not isinstance(group, str)
                or not group or condition not in CONDITIONS
                or not isinstance(case['question'], str) or not norm(case['question'])
                or not isinstance(choices, list) or len(choices) != 4
                or len({norm(choice) for choice in choices if isinstance(choice, str) and norm(choice)}) != 4
                or case['correct_letter'] not in tuple(LETTERS)
                or case['answerable'] is not (condition == 'present')
                or not _is_sha(case.get('corpus_sha256'))):
            raise ValueError('Invalid frozen case or duplicate case ID')
        parts = groups.setdefault(group, {})
        if condition in parts:
            raise ValueError('Question group repeats an evidence condition')
        parts[condition] = case
        cases[id_] = case
    for group in groups.values():
        if set(group) != set(CONDITIONS):
            raise ValueError('Frozen question groups require both evidence conditions')
        if any(group['present'][field] != group['withheld'][field]
               for field in ('question', 'choices', 'correct_letter')):
            raise ValueError('The paired conditions disagree on stem or answer choices')
        if group['present']['corpus_sha256'] == group['withheld']['corpus_sha256']:
            raise ValueError('Paired conditions need distinct corpus manifests')
    stems = [norm(group['present']['question']) for group in groups.values()]
    if len(stems) != len(set(stems)):
        raise ValueError('Repeated normalized question across frozen groups')
    audit_groups = manifest.get('audit_group_ids', list(groups))
    if len(set(audit_groups)) != len(audit_groups) or not set(audit_groups).issubset(groups):
        raise ValueError('The frozen audit subset contains unknown or repeated groups')
    return manifest, cases, set(audit_groups)


def _is_sha(value):
    return isinstance(value, str) and len(value) == 64 and all(ch in '0123456789abcdef' for ch in value)


def _elapsed(value):
    return type(value) in (float, int) and math.isfinite(value) and value >= 0


def _load_run(manifest_path: Path, checkpoint: Path):
    manifest, cases, audit_groups = _frozen_manifest(manifest_path)
    with closing(sqlite3.connect(checkpoint.resolve().as_uri() + '?mode=ro', uri=True)) as db:
        db.execute('BEGIN')
        if db.execute('SELECT value FROM manifest').fetchall() != [(canonical(manifest),)]:
            raise ValueError('Checkpoint manifest differs from the supplied freeze')
        attempts = db.execute('SELECT id, case_id, arm, state, record FROM attempts ORDER BY id').fetchall()
    records, unfinished = {}, []
    for attempt_id, case_id, arm, state, raw in attempts:
        if case_id not in cases or arm not in ARMS:
            raise ValueError('Checkpoint includes a case or arm outside the freeze')
        if state in ('started', 'interrupted') and raw is None:
            unfinished.append({'attempt_id': attempt_id, 'case_id': case_id, 'arm': arm, 'state': state})
            continue
        if state != 'finished' or not raw or (case_id, arm) in records:
            raise ValueError('Invalid checkpoint attempt or repeated observation')
        row = json.loads(raw)
        case = cases[case_id]
        if (row['case_id'] != case_id or row['arm'] != arm or row['answerable'] is not case['answerable']
                or row['status'] not in ('answered', 'abstained', 'error') or type(row['correct']) is not bool
                or not _elapsed(row['elapsed_ms']) or not _elapsed(row.get('case_setup_ms', 0))
                or type(row['retries']) is not int or not 0 <= row['retries'] <= 2
                or any(not _elapsed(value) for value in row['stage_ms'].values())
                or any(type(row[field]) is not int or row[field] < 0 for field in ('input_tokens', 'output_tokens')
                       if row.get(field) is not None)
                or len(row['evidence_ids']) != len(set(row['evidence_ids'])) or len(row['evidence_ids']) > 7
                or row.get('verdict') not in VERDICTS | {None}):
            raise ValueError('Malformed frozen-run observation')
        if row['status'] == 'answered':
            letter = parse_option(row['answer'])
            if (letter is None or row['correct'] is not (letter == case['correct_letter'])
                    or not row['evidence_ids'] or (arm == 'corrective' and row['verdict'] != 'supported')):
                raise ValueError('Answered observation conflicts with the frozen case or gate')
        elif row['correct']:
            raise ValueError('An error or abstention cannot count as correct')
        records[case_id, arm] = row
    return manifest, cases, audit_groups, records, unfinished


def _audit_identity(manifest_sha, row):
    return {'manifest_sha256': manifest_sha, 'result_sha256': fingerprint(row),
            'case_id': row['case_id'], 'arm': row['arm']}


def _spreadsheet_text(value):
    return "'" + value if value.lstrip().startswith(('=', '+', '-', '@')) else value


def audit_template(manifest_path: Path, checkpoint: Path, passages_path: Path, output: Path):
    manifest, cases, groups, records, _ = _load_run(manifest_path, checkpoint)
    manifest_sha = fingerprint(manifest)
    passages = json.loads(passages_path.read_text(encoding='utf-8'))
    rows = []
    for case_id, case in cases.items():
        if case['group_id'] not in groups:
            continue
        for arm in ARMS:
            record = records.get((case_id, arm))
            if record is None:
                continue
            ids = record['evidence_ids']
            if any(id_ not in passages or
                   hashlib.sha256(norm(passages[id_]).encode()).hexdigest() != id_ for id_ in ids):
                raise ValueError('Evidence passage missing or inconsistent with its indexed ID')
            letter = parse_option(record['answer']) if record['status'] == 'answered' else None
            option = case['choices'][LETTERS.index(letter)] if letter else ''
            rows.append({**_audit_identity(manifest_sha, record), 'condition': case['condition'],
                         'question': _spreadsheet_text(case['question']),
                         'chosen_option': _spreadsheet_text(option),
                         'reference_option': _spreadsheet_text(case['choices'][LETTERS.index(case['correct_letter'])]),
                         'evidence_ids': canonical(ids),
                         'evidence': canonical([{'id': id_, 'text': passages[id_]} for id_ in ids])})
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open('x', encoding='utf-8', newline='') as handle:
        writer = csv.DictWriter(handle, fieldnames=AUDIT_FIELDS)
        writer.writeheader()
        writer.writerows(rows)
    return len(rows)


def _read_audits(path, manifest, cases, audit_groups, records):
    if path is None:
        return {}
    manifest_sha = fingerprint(manifest)
    audits = {}
    with path.open(encoding='utf-8-sig', newline='') as handle:
        reader = csv.DictReader(handle)
        if len(reader.fieldnames or ()) != len(AUDIT_FIELDS) or set(reader.fieldnames) != set(AUDIT_FIELDS):
            raise ValueError('Unexpected R4 audit columns')
        for row in reader:
            key = row['case_id'], row['arm']
            record = records.get(key)
            if (record is None or key in audits or cases[key[0]]['group_id'] not in audit_groups
                    or any(row[field] != value for field, value in _audit_identity(manifest_sha, record).items())):
                raise ValueError('Audit row is repeated or refers to a different run or outcome')
            case = cases[key[0]]
            letter = parse_option(record['answer']) if record['status'] == 'answered' else None
            option = case['choices'][LETTERS.index(letter)] if letter else ''
            evidence = json.loads(row['evidence'])
            if (row['condition'] != case['condition'] or row['question'] != _spreadsheet_text(case['question'])
                    or row['chosen_option'] != _spreadsheet_text(option)
                    or row['reference_option'] != _spreadsheet_text(case['choices'][LETTERS.index(case['correct_letter'])])
                    or json.loads(row['evidence_ids']) != record['evidence_ids']
                    or [doc['id'] for doc in evidence] != record['evidence_ids']
                    or any(hashlib.sha256(norm(doc['text']).encode()).hexdigest() != doc['id'] for doc in evidence)):
                raise ValueError('The audit question, selected choice or evidence changed')
            labels = {name: (row[name] or '').strip().casefold() for name in LABELS}
            if any(value not in ('', 'yes', 'no', 'uncertain') for value in labels.values()):
                raise ValueError('Audit labels must be yes, no, uncertain or blank')
            reviewer = (row['reviewer'] or '').strip()
            if any(labels.values()) and not reviewer:
                raise ValueError('Audit labels require a reviewer')
            eligible = (
                record['status'] == 'answered',
                case['answerable'],
                record['arm'] == 'corrective' and record.get('verdict') in VERDICTS,
            )
            if any(labels[name] for name, allowed in zip(LABELS, eligible, strict=True) if not allowed):
                raise ValueError('A label was supplied for an ineligible outcome')
            if not record['evidence_ids'] and 'yes' in labels.values():
                raise ValueError('An empty evidence set cannot support an answer')
            audits[key] = {'reviewer': reviewer, **{name: {'yes': True, 'no': False}.get(value)
                                                    for name, value in labels.items()}}
    return audits


def _fraction(data):
    num, denom = data['numerator'], data['denominator']
    return f'{num}/{denom} ({num / denom:.1%})' if denom else '—'


def _render(report):
    lines = ['# R4 held-out SciQ analysis', '',
             f"Run status **{report['status']}**. Frozen manifest `{report['manifest_sha256']}`.", '',
             '| Condition | Arm | Finished / planned | Answerable accuracy | Coverage | Unsupported | Recall@7 |',
             '| --- | --- | ---: | ---: | ---: | ---: | ---: |']
    for row in report['cohorts']:
        lines.append(f"| {row['condition']} | {row['arm']} | {row['finished_cases']}/{row['frozen_cases']} | "
                     f"{_fraction(row['answerable_accuracy'])} | {_fraction(row['coverage'])} | "
                     f"{_fraction(row['unsupported_answer_rate'])} | {_fraction(row['recall_at_7'])} |")
    paired = report['paired_primary']
    lines.extend(['', '## Paired analysis', '',
                  f"{paired['common_complete_questions']} of {paired['frozen_primary_questions']} primary questions "
                  'have a finished outcome for every arm. The exact McNemar tests use this common set.', '',
                  '| Comparison | Accuracy difference | Exact p | Holm p |',
                  '| --- | ---: | ---: | ---: |'])
    for row in paired['contrasts']:
        values = ['—' if row[field] is None else f'{row[field]:.4f}'
                  for field in ('accuracy_difference', 'p_value', 'holm_p_value')]
        lines.append(f"| {row['left']} vs {row['right']} | {' | '.join(values)} |")
    lines.extend(['', '## Evidence and limitations', '',
                  f"{len(report['unrun'])} case-arm outcomes are unrun. "
                  f"{len(report['failures'])} finished outcomes are errors.",
                  'Accuracy here counts attempted errors and abstentions as incorrect. The JSON reports frozen '
                  'denominators and accuracy bounds when outcomes are missing.',
                  'Audit rates use resolved reviews and report missing labels. Confidence intervals, claim '
                  'support, gate errors, resource counts and failure records are in the JSON.',
                  'The course-PDF study is tracked separately.', ''])
    return '\n'.join(lines)


def report(manifest_path: Path, checkpoint: Path, output: Path, audit_path: Path | None = None):
    manifest, cases, groups, records, unfinished = _load_run(manifest_path, checkpoint)
    audits = _read_audits(audit_path, manifest, cases, groups, records)
    analysis = summarize_evaluation(list(cases.values()), records, audits, groups)
    analysis.update({
        'manifest_sha256': fingerprint(manifest),
        'status': 'incomplete' if analysis['unrun'] else 'run complete',
        'finished_outcomes': len(records),
        'frozen_audit_groups': len(groups),
        'audit_rows_loaded': len(audits),
        'unfinished_attempts': unfinished,
        'billed_cost': None,
        'records': list(records.values()),
    })
    output.mkdir(parents=True, exist_ok=False)
    (output / 'analysis.json').write_text(json.dumps(analysis, indent=2, allow_nan=False) + '\n', encoding='utf-8')
    (output / 'summary.md').write_text(_render(analysis), encoding='utf-8')
    return {'status': analysis['status'], 'finished': len(records), 'unrun': len(analysis['unrun'])}
