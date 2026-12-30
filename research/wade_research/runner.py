"""Run all three research arms on identical prepared cases.

Caller owns corpus construction and must audit answerability and withheld
support. No verifier or model is silently supplied by this module.
"""
from dataclasses import asdict
import re
from .pipeline import Run, run_arm

ARMS = ('dense', 'hybrid', 'corrective')


def run_matched(cases, adapters_for_case):
    """Build common adapters from an opaque case ID, then score each arm.

    Corpus selection is fixed by the caller's manifest. Labels and options are
    never passed to the adapter factory.
    """
    ids = [case['case_id'] for case in cases]
    if len(ids) != len(set(ids)):
        raise ValueError('Duplicate case IDs')
    records = []
    for case in cases:
        if len(case['choices']) != 4 or case['correct_letter'] not in ('A', 'B', 'C', 'D'):
            raise ValueError('Expected four choices and a correct option letter')
        if not isinstance(case.get('answerable'), bool):
            raise ValueError('Each case requires a reviewed answerable label')
        choices = tuple(case['choices'])
        try:
            adapters = adapters_for_case({'case_id': case['case_id']})
        except Exception as exc:
            records.extend({
                'case_id': case['case_id'], 'answerable': case['answerable'],
                'correct': False, **asdict(Run(arm=arm, status='error', error=type(exc).__name__)),
            } for arm in ARMS)
            continue
        for arm in ARMS:
            try:
                result = run_arm(arm, case['question'], choices, **adapters)
            except TypeError as exc:
                result = Run(arm=arm, status='error', error=type(exc).__name__)
            correct = False
            if result.status == 'answered':
                match = re.fullmatch(r'\s*([A-Da-d])[.)]?\s*', result.answer)
                if match:
                    correct = match.group(1).upper() == case['correct_letter']
                else:
                    result.status = 'error'
                    result.error = 'InvalidOption'
            records.append({'case_id': case['case_id'], 'answerable': case['answerable'],
                            'correct': correct,
                            **asdict(result)})
    return records
