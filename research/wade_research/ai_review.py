"""Check the separate Codex review without reading scorer output or the key."""

from collections import Counter
import csv
import hashlib
import re

from .review import LABELS, digest, label_fields, read_review


def audit(source, annotations):
    cases = {row['case_id']: row for row in read_review(source)}
    summary = Counter()
    seen = set()
    fields = {'case_id', 'question_reference_evidence_sha256', 'reviewed_by', 'full_support',
              'contradiction_or_ambiguity', 'evidence_sentences', 'rationale'}
    with annotations.open(encoding='utf-8-sig', newline='') as file:
        reader = csv.DictReader(file)
        if len(reader.fieldnames or []) != len(fields) or set(reader.fieldnames or []) != fields:
            raise ValueError('Expected the separate AI annotation schema')
        for row in reader:
            case_id = row['case_id']
            if case_id in seen or case_id not in cases:
                raise ValueError('AI review contains a duplicate or unknown case')
            seen.add(case_id)
            original = cases[case_id]
            signature = digest('\0'.join(original[key] for key in ('question', 'reference_answer', 'evidence')))
            if row['reviewed_by'] != 'Codex (AI)' or row['question_reference_evidence_sha256'] != signature:
                raise ValueError('Reviewer provenance or input digest is incorrect')
            support = row['full_support']
            ambiguity = row['contradiction_or_ambiguity']
            if support not in LABELS or ambiguity not in LABELS or not (row['rationale'] or '').strip():
                raise ValueError('Each case needs two valid labels and a rationale')
            count = len(re.split(r'(?<=[.!?])\s+', original['evidence'].strip()))
            refs = [int(value) for value in (row['evidence_sentences'] or '').split(';') if value.isascii() and value.isdigit()]
            if not refs or row['evidence_sentences'] != ';'.join(map(str, sorted(set(refs)))) or not 1 <= min(refs) <= max(refs) <= count:
                raise ValueError('Each case needs ordered citations to valid evidence sentences')
            summary[support] += 1
    if seen != cases.keys():
        raise ValueError('AI review does not cover every source case')
    return {
        'kind': 'exploratory-ai-review',
        'reviewed_cases': len(seen),
        'full_support_yes': summary['yes'],
        'full_support_no': summary['no'],
        'full_support_uncertain': summary['uncertain'],
        'human_rows_complete': sum(all(label_fields(row)) for row in cases.values()),
        'source_sha256': hashlib.sha256(source.read_bytes()).hexdigest(),
        'annotations_sha256': hashlib.sha256(annotations.read_bytes()).hexdigest(),
    }
