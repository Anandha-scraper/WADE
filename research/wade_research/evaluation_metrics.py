"""Prespecified R4 summaries for one frozen SciQ comparison."""
from collections import Counter
import math
import random
import statistics

from .metrics import mcnemar_exact, wilson
from .runner import ARMS

CONDITIONS = ('present', 'withheld')
CONTRASTS = (('corrective', 'hybrid'), ('corrective', 'dense'), ('hybrid', 'dense'))
BOOTSTRAP_DRAWS = 10_000
BOOTSTRAP_SEED = 20261230
VERDICTS = {'supported', 'insufficient', 'contradictory'}


def _rate(numerator, denominator):
    return {'numerator': numerator, 'denominator': denominator,
            'rate': numerator / denominator if denominator else None,
            'wilson_95': wilson(numerator, denominator)}


def _correct(record):
    return record['status'] == 'answered' and record['correct'] is True


def _latency(values):
    values = sorted(values)
    return {'samples': len(values), 'p50_ms': statistics.median(values) if values else None,
            'p95_ms': values[math.ceil(0.95 * len(values)) - 1] if values else None}


def _cohort(planned, rows, audits, planned_audit_ids):
    def audited(record, field):
        return audits.get((record['case_id'], record['arm']), {}).get(field)

    answered = [row for row in rows if row['status'] == 'answered']
    answerable = [row for row in rows if row['answerable']]
    answer_labels = [audited(row, 'answer_supported') for row in answered]
    recall_labels = [audited(row, 'support_in_top7') for row in answerable]
    gate = [(row['verdict'] == 'supported', audited(row, 'evidence_sufficient'))
            for row in rows if row['arm'] == 'corrective' and row.get('verdict') in VERDICTS]
    correct = sum(_correct(row) for row in answerable)
    frozen_answerable = sum(case['answerable'] for case in planned)
    unrun_answerable = frozen_answerable - len(answerable)
    supported, unsupported = answer_labels.count(True), answer_labels.count(False)
    positives, negatives = sum(label is True for _, label in gate), sum(label is False for _, label in gate)
    false_pass = sum(passed and label is False for passed, label in gate)
    false_block = sum(not passed and label is True for passed, label in gate)
    measured = {field: [row[field] for row in rows if row.get(field) is not None]
                for field in ('input_tokens', 'output_tokens')}
    reviewed_no_answer = sum(row['status'] != 'answered' and bool(audited(row, 'reviewer')) for row in rows)
    return {
        'frozen_cases': len(planned),
        'finished_cases': len(rows),
        'unrun_cases': len(planned) - len(rows),
        'finished_in_audit_scope': sum(row['case_id'] in planned_audit_ids for row in rows),
        'status_counts': dict(Counter(row['status'] for row in rows)),
        'answerable_accuracy': _rate(correct, len(answerable)),
        'frozen_answerable_cases': frozen_answerable,
        'frozen_accuracy_bounds_if_unrun': [
            correct / frozen_answerable, (correct + unrun_answerable) / frozen_answerable
        ] if frozen_answerable and unrun_answerable else None,
        'coverage': _rate(len(answered), len(rows)),
        'unsupported_answer_rate': _rate(unsupported, supported + unsupported),
        'claim_faithfulness': _rate(supported, supported + unsupported),
        'answered_missing_resolved_audit': answer_labels.count(None),
        'in_scope_answers_missing_resolved_audit': sum(
            row['case_id'] in planned_audit_ids and audited(row, 'answer_supported') is None
            for row in answered),
        'coverage_in_reviewed_cases': _rate(supported + unsupported, supported + unsupported + reviewed_no_answer),
        'unsupported_per_reviewed_case': _rate(unsupported, supported + unsupported + reviewed_no_answer),
        'recall_at_7': _rate(recall_labels.count(True), len(recall_labels) - recall_labels.count(None)),
        'answerable_missing_resolved_retrieval_audit': recall_labels.count(None),
        'in_scope_missing_resolved_retrieval_audit': sum(
            row['case_id'] in planned_audit_ids and audited(row, 'support_in_top7') is None
            for row in answerable),
        'gate_false_pass_rate': _rate(false_pass, negatives),
        'gate_false_block_rate': _rate(false_block, positives),
        'gate_error_rate': _rate(false_pass + false_block, positives + negatives),
        'gate_verdicts_missing_resolved_audit': len(gate) - positives - negatives,
        'verifier_execution_errors': sum(row['error_stage'] == 'verify' for row in rows),
        'retry_counts': dict(sorted(Counter(row['retries'] for row in rows).items())),
        'retries_total': sum(row['retries'] for row in rows),
        'arm_latency': _latency(row['elapsed_ms'] for row in rows if row['error_stage'] != 'setup'),
        'stage_latency': {stage: _latency(row['stage_ms'][stage] for row in rows if stage in row['stage_ms'])
                          for stage in sorted({stage for row in rows for stage in row['stage_ms']})},
        'case_setup_ms_total': round(sum(row.get('case_setup_ms', 0) for row in rows), 2),
        'tokens': {field: {'total': sum(values) if values else None, 'measured_rows': len(values)}
                   for field, values in measured.items()},
    }


def _bootstrap(differences):
    if len(differences) < 2:
        return None
    rng = random.Random(BOOTSTRAP_SEED)
    n = len(differences)
    sample = sorted(sum(rng.choices(differences, k=n)) / n for _ in range(BOOTSTRAP_DRAWS))

    def percentile(probability):
        index = probability * (len(sample) - 1)
        lower = int(index)
        return sample[lower] + (sample[lower + 1] - sample[lower]) * (index - lower)

    return [percentile(0.025), percentile(0.975)]


def _paired(cases, records):
    primary = [case['case_id'] for case in cases if case['condition'] == 'present' and case['answerable']]
    common = [id_ for id_ in primary if all((id_, arm) in records for arm in ARMS)]
    complete = set(common)
    comparisons = []
    for left, right in CONTRASTS:
        item = {'left': left, 'right': right, 'paired_questions': len(common),
                'left_only_correct': None, 'right_only_correct': None, 'p_value': None,
                'holm_p_value': None, 'accuracy_difference': None, 'bootstrap_95': None}
        if common:
            first = [_correct(records[id_, left]) for id_ in common]
            second = [_correct(records[id_, right]) for id_ in common]
            differences = [a - b for a, b in zip(first, second, strict=True)]
            item.update(mcnemar_exact(first, second), accuracy_difference=sum(differences) / len(common),
                        bootstrap_95=_bootstrap(differences))
        comparisons.append(item)
    if common:
        maximum = 0.0
        for index, item in enumerate(sorted(comparisons, key=lambda row: row['p_value'])):
            maximum = max(maximum, (len(CONTRASTS) - index) * item['p_value'])
            item['holm_p_value'] = min(1.0, maximum)
    return {'frozen_primary_questions': len(primary), 'common_complete_questions': len(common),
            'incomplete_primary_ids': [id_ for id_ in primary if id_ not in complete],
            'bootstrap_draws': BOOTSTRAP_DRAWS, 'bootstrap_seed': BOOTSTRAP_SEED, 'contrasts': comparisons}


def summarize_evaluation(cases, records, audits, audit_groups):
    cohorts = []
    for condition in CONDITIONS:
        planned = [case for case in cases if case['condition'] == condition]
        for arm in ARMS:
            rows = [records[case['case_id'], arm] for case in planned if (case['case_id'], arm) in records]
            in_scope = {case['case_id'] for case in planned if case['group_id'] in audit_groups}
            cohorts.append({'condition': condition, 'arm': arm, **_cohort(planned, rows, audits, in_scope)})
    return {
        'cohorts': cohorts, 'paired_primary': _paired(cases, records),
        'unrun': [{'case_id': case['case_id'], 'condition': case['condition'], 'arm': arm}
                  for case in cases for arm in ARMS if (case['case_id'], arm) not in records],
        'failures': [{key: row[key] for key in ('case_id', 'arm', 'error', 'error_stage')}
                     for row in records.values() if row['status'] == 'error'],
    }
