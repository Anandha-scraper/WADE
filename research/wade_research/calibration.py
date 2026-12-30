"""Fit an exploratory gate and measure it on disjoint reviewed questions."""
import json
import math
from collections import defaultdict
from pathlib import Path

from .dataset import norm
from .metrics import wilson
from .review import digest, label_fields, read_review, read_scores, save_report

SPAN_MARGIN = 'squad2-span-margin-v1'


def _reviewed(sheet, scores_path, *, require_reference_hash=False):
    rows = read_review(sheet)
    payload, scores = read_scores(scores_path, rows)
    if require_reference_hash and any('reference_sha256' not in score for score in scores.values()):
        raise ValueError('Independent scores must bind each reference answer')
    identity = {
        'model': payload['model'],
        'model_revision': payload['revision'],
        'score_definition': payload.get('score_definition', SPAN_MARGIN),
    }
    if any(not isinstance(value, str) or not value.strip() for value in identity.values()):
        raise ValueError('Scores require a model, revision and score definition')
    labelled = []
    uncertain = 0
    for row in rows:
        support, contradiction, reviewer = label_fields(row)
        if not (support and contradiction and reviewer):
            raise ValueError('Complete support, contradiction/ambiguity and reviewer columns on every row')
        if 'uncertain' in (support, contradiction):
            uncertain += 1
            continue
        score = scores[row['case_id']]['answerability_raw_score']
        labelled.append((digest(norm(row['question'])), score, support == 'yes' and contradiction == 'no'))
    return rows, identity, labelled, uncertain


def _fingerprints(rows):
    return {field: sorted({digest(norm(row[field])) for row in rows})
            for field in ('case_id', 'question', 'evidence')}


def _rates(labelled, threshold):
    negative_groups, positive_groups = defaultdict(list), defaultdict(list)
    for group, score, supported in labelled:
        groups = positive_groups if supported else negative_groups
        groups[group].append(score >= threshold)
    unsafe = sum(any(decisions) for decisions in negative_groups.values())
    supported = sum(all(decisions) for decisions in positive_groups.values())
    negative_count, positive_count = len(negative_groups), len(positive_groups)
    return {
        'negative_question_groups': negative_count,
        'negative_groups_with_false_pass': unsafe,
        'false_pass_group_rate': unsafe / negative_count if negative_count else None,
        'false_pass_group_wilson_95': wilson(unsafe, negative_count),
        'positive_question_groups': positive_count,
        'positive_groups_fully_accepted': supported,
        'fully_accepted_group_rate': supported / positive_count if positive_count else None,
        'fully_accepted_group_wilson_95': wilson(supported, positive_count),
    }


def report(sheet: Path, scores_path: Path, output: Path):
    rows, identity, labelled, uncertain = _reviewed(sheet, scores_path)
    negative = [score for _, score, supported in labelled if not supported]
    positive = [score for _, score, supported in labelled if supported]
    if not negative or not positive:
        raise ValueError('Need both supported and unsupported reviewed cases')
    threshold = math.nextafter(max(negative), math.inf)
    if not math.isfinite(threshold):
        raise ValueError('Cannot represent an operating point above the largest negative score')
    accepted = sum(score >= threshold for score in positive)
    result = {
        'kind': 'development-diagnostic-v1',
        'warning': 'Exploratory in-sample diagnostic only. Use an independent review for uncertainty about false passes.',
        **identity,
        'reviewed': len(rows),
        'uncertain_excluded': uncertain,
        'supported_cases': len(positive),
        'unsupported_or_contradictory_cases': len(negative),
        'threshold_with_zero_observed_false_passes': threshold,
        'supported_above_threshold': accepted,
        'observed_support_coverage': accepted / len(positive),
        'development_fingerprints': _fingerprints(rows),
        'development_group_descriptives': _rates(labelled, threshold),
    }
    save_report(output, result, sheet, scores_path)


def confirm(development: Path, sheet: Path, scores_path: Path, output: Path):
    frozen_bytes = development.read_bytes()
    frozen = json.loads(frozen_bytes)
    if frozen.get('kind') != 'development-diagnostic-v1' or not frozen.get('supported_above_threshold'):
        raise ValueError('Need a frozen development diagnostic with some supported cases accepted')
    rows, identity, labelled, uncertain = _reviewed(sheet, scores_path, require_reference_hash=True)
    if any(value != frozen.get(field) for field, value in identity.items()):
        raise ValueError('Confirmation model, revision and score definition must match development')
    for field, fingerprints in _fingerprints(rows).items():
        if set(fingerprints) & set(frozen['development_fingerprints'][field]):
            raise ValueError(f'Development and confirmation overlap on {field}')
    evidence_groups = {}
    for row in rows:
        evidence, question = norm(row['evidence']), norm(row['question'])
        if evidence_groups.setdefault(evidence, question) != question:
            raise ValueError('Confirmation questions sharing evidence are not independent')
    threshold = frozen['threshold_with_zero_observed_false_passes']
    if isinstance(threshold, bool) or not isinstance(threshold, (int, float)) or not math.isfinite(threshold):
        raise ValueError('Invalid frozen threshold')
    rates = _rates(labelled, threshold)
    negative_count = rates['negative_question_groups']
    if not negative_count or not rates['positive_question_groups']:
        raise ValueError('Confirmation needs reviewed positive and negative question groups')
    zero_pass_bound = None
    if not rates['negative_groups_with_false_pass']:
        zero_pass_bound = -math.expm1(math.log(0.05) / negative_count)
    result = {
        'kind': 'independent-confirmation-v1',
        'warning': 'Question-group confirmation of a fixed score rule. This report does not approve a verifier.',
        **identity,
        'development_sha256': digest(frozen_bytes.decode('utf-8')),
        'threshold': threshold,
        'reviewed': len(rows),
        'uncertain_excluded': uncertain,
        **rates,
        'zero_false_pass_exact_one_sided_upper_95': zero_pass_bound,
    }
    save_report(output, result, development, sheet, scores_path)
