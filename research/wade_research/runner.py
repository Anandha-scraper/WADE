"""Run all three research arms on identical prepared cases.

Caller owns corpus construction and must audit answerability and withheld
support. No verifier or model is silently supplied by this module.
"""
from contextlib import AbstractContextManager, ExitStack
from dataclasses import asdict
import re
from time import monotonic
from .pipeline import Run, run_arm

ARMS = ('dense', 'hybrid', 'corrective')


def parse_option(answer):
    if not isinstance(answer, str):
        return None
    match = re.fullmatch(r'\s*([A-Da-d])[.)]?\s*', answer)
    return match.group(1).upper() if match else None


def run_matched(cases, adapters_for_case):
    """Build common adapters from an opaque case ID, then score each arm.

    Corpus selection is fixed by the caller's manifest. Labels and options are
    never passed to the adapter factory.
    """
    return list(iter_matched(cases, adapters_for_case))


def iter_matched(cases, adapters_for_case, *, completed=(), on_start=None):
    cases = tuple(cases)
    ids = [case['case_id'] for case in cases]
    if len(ids) != len(set(ids)):
        raise ValueError('Duplicate case IDs')
    for case in cases:
        if len(case['choices']) != 4 or case['correct_letter'] not in ('A', 'B', 'C', 'D'):
            raise ValueError('Expected four choices and a correct option letter')
        if not isinstance(case.get('answerable'), bool):
            raise ValueError('Each case requires a reviewed answerable label')

    for case in cases:
        case_id = case['case_id']
        pending = [arm for arm in ARMS if (case_id, arm) not in completed]
        if not pending:
            continue
        choices = tuple(case['choices'])
        if on_start is not None:
            on_start(case_id, pending[0])
        with ExitStack() as cleanup:
            started = monotonic()
            try:
                adapters = adapters_for_case({'case_id': case_id})
                if isinstance(adapters, AbstractContextManager):
                    adapters = cleanup.enter_context(adapters)
                setup_error = None
            except Exception as exc:
                setup_error = type(exc).__name__
            setup_ms = round((monotonic() - started) * 1000, 2)
            for index, arm in enumerate(pending):
                if index and on_start is not None:
                    on_start(case_id, arm)
                if setup_error:
                    result = Run(arm=arm, status='error', error=setup_error, error_stage='setup')
                else:
                    try:
                        result = run_arm(arm, case['question'], choices, **adapters)
                    except TypeError as exc:
                        result = Run(arm=arm, status='error', error=type(exc).__name__, error_stage='setup')
                correct = False
                if result.status == 'answered':
                    option = parse_option(result.answer)
                    if option:
                        correct = option == case['correct_letter']
                    else:
                        result.status = 'error'
                        result.error = 'InvalidOption'
                        result.error_stage = 'generate'
                        result.answer = None
                yield {'case_id': case_id, 'answerable': case['answerable'], 'correct': correct,
                       'case_setup_ms': setup_ms if not index else 0, **asdict(result)}
