"""Small-sample summaries. A missing or failed answer is not a correct answer."""
import math
from collections import Counter


def wilson(successes: int, total: int, z: float = 1.959963984540054):
    if total <= 0:
        return None
    p = successes / total
    divisor = 1 + z*z / total
    center = (p + z*z / (2*total)) / divisor
    radius = z * math.sqrt(p*(1-p)/total + z*z/(4*total*total)) / divisor
    return [max(0.0, center-radius), min(1.0, center+radius)]


def mcnemar_exact(left, right):
    if len(left) != len(right):
        raise ValueError('McNemar requires matched observations')
    b = sum(bool(a) and not bool(c) for a, c in zip(left, right))
    c = sum(not bool(a) and bool(d) for a, d in zip(left, right))
    n = b+c
    p = min(1.0, 2 * sum(math.comb(n, i) for i in range(min(b, c)+1)) / (2**n)) if n else 1.0
    return {'left_only_correct': b, 'right_only_correct': c, 'p_value': p}


def summarize(records):
    """Each row requires explicit case id, status, correctness and answerability label."""
    if not records:
        return {'cases': 0}
    ids = [r['case_id'] for r in records]
    if len(ids) != len(set(ids)):
        raise ValueError('Duplicate case IDs')
    if any(r['status'] not in ('answered', 'abstained', 'error') for r in records):
        raise ValueError('Unknown status')
    eligible = [r for r in records if r.get('answerable') is True]
    answered = [r for r in records if r['status'] == 'answered']
    correct = sum(r['status'] == 'answered' and r.get('correct') is True for r in eligible)
    audited_answers = [r for r in answered if isinstance(r.get('answer_supported'), bool)]
    retrieval_audited = [r for r in records if r.get('answerable') is True and isinstance(r.get('support_in_top7'), bool)]
    gate_audited = [(r, r.get('verdict', r.get('gate_verdict'))) for r in records
                    if isinstance(r.get('evidence_sufficient'), bool)]
    gate_audited = [(r, verdict) for r, verdict in gate_audited
                    if verdict in ('supported', 'insufficient', 'contradictory')]
    unsupported = sum(not r['answer_supported'] for r in audited_answers)
    hits = sum(r['support_in_top7'] for r in retrieval_audited)
    gate_errors = sum((verdict == 'supported') != r['evidence_sufficient'] for r, verdict in gate_audited)
    return {'cases': len(records), 'status_counts': dict(Counter(r['status'] for r in records)),
            'answerable_cases': len(eligible),
            'answerable_accuracy': correct / len(eligible) if eligible else None,
            'answerable_accuracy_wilson_95': wilson(correct, len(eligible)),
            'coverage': len(answered) / len(records),
            'audited_answers': len(audited_answers),
            'unsupported_answer_rate': unsupported / len(audited_answers) if audited_answers else None,
            'retrieval_audited': len(retrieval_audited),
            'recall_at_7': hits / len(retrieval_audited) if retrieval_audited else None,
            'gate_audited': len(gate_audited),
            'gate_error_rate': gate_errors / len(gate_audited) if gate_audited else None}
