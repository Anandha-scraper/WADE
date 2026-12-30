"""CPU capability probe using authored examples and no worksheet labels."""
import json
import math
import resource
import statistics
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import onnxruntime as ort
from huggingface_hub import snapshot_download
from tokenizers import Tokenizer

from .models import AnswerabilityCandidate
from .review import save_report

NLI_MODELS = {
    'minilm': ('cross-encoder/nli-MiniLM2-L6-H768', 'b95119ce93d3e065de6214e38cd4a97b0f2f2c6d'),
    'deberta': ('cross-encoder/nli-deberta-v3-small', 'fa2804872c3b4bd748f38c0185cc85775361e735'),
}
THREADS = 2
REPEATS = 3


@dataclass(frozen=True)
class Scenario:
    name: str
    stem: str
    claims: tuple[str, ...]
    passages: tuple[str, ...]
    expected: str


SCENARIOS = (
    Scenario('support_paraphrase', 'Where does the enzyme perform best?',
             ('The enzyme works best in acidic conditions.',),
             ('The enzyme reaches peak activity at pH 4, in an acidic solution.',),
             'supported'),
    Scenario('multipart_full', 'What material and temperature did the team use?',
             ('The team used copper.', 'The team ran the trial at 35 degrees Celsius.'),
             ('The materials section specifies copper for the trial.',
              'The methods section says the trial ran at 35 degrees Celsius.'),
             'supported'),
    Scenario('multipart_partial', 'What material and temperature did the team use?',
             ('The team used copper.', 'The team ran the trial at 35 degrees Celsius.'),
             ('The materials section specifies copper for the trial.',
              'The methods section says the temperature was not documented.'),
             'insufficient'),
    Scenario('irrelevant', 'What material did the team use in the test?',
             ('The team used copper.',),
             ('The test results were discussed in the laboratory meeting on Monday.',),
             'insufficient'),
    Scenario('wrong_scope', 'What temperature was used in the main test?',
             ('The main test ran at 35 degrees Celsius.',),
             ('Only the pilot study is documented. The pilot ran at 35 degrees Celsius.',),
             'insufficient'),
    Scenario('direct_contradiction', 'At what temperature did the trial run?',
             ('The trial ran at 35 degrees Celsius.',),
             ('The trial ran at 15 degrees Celsius, not 35 degrees Celsius.',),
             'contradictory'),
    Scenario('conflicting_passages', 'At what temperature did the trial run?',
             ('The trial ran at 35 degrees Celsius.',),
             ('The methods section says the trial ran at 35 degrees Celsius.',
              'The results section says that same trial ran at 15 degrees Celsius, not 35.'),
             'contradictory'),
    Scenario('negation_supported', 'Does the sensor need to be powered?',
             ('The sensor does not require an external power supply.',),
             ('The sensor runs passively without an external source of power.',),
             'supported'),
)


class LocalNLIProbe:
    weight = 'onnx/model_quint8_avx2.onnx'

    def __init__(self, candidate):
        self.repository, self.revision = NLI_MODELS[candidate]
        root = Path(snapshot_download(self.repository, revision=self.revision,
                                      allow_patterns=['config.json', 'tokenizer.json', self.weight],
                                      token=False))
        config = json.loads((root / 'config.json').read_text())
        labels = config['id2label']
        self.labels = tuple(labels[str(index)].casefold() for index in range(3))
        if set(self.labels) != {'contradiction', 'entailment', 'neutral'}:
            raise ValueError('Unexpected NLI labels')
        self.tokenizer = Tokenizer.from_file(str(root / 'tokenizer.json'))
        self.tokenizer.no_truncation()
        options = ort.SessionOptions()
        options.intra_op_num_threads = THREADS
        self.session = ort.InferenceSession(str(root / self.weight), sess_options=options,
                                            providers=['CPUExecutionProvider'])

    def predict(self, premise, claim):
        encoding = self.tokenizer.encode(premise, claim)
        if not premise.strip() or not claim.strip() or len(encoding.ids) > 512:
            raise ValueError('NLI probe requires nonempty input within 512 tokens')
        tensors = {'input_ids': encoding.ids, 'attention_mask': encoding.attention_mask,
                   'token_type_ids': encoding.type_ids}
        inputs = {item.name: np.asarray([tensors[item.name]], dtype=np.int64)
                  for item in self.session.get_inputs()}
        outputs = self.session.run(None, inputs)
        if len(outputs) != 1 or outputs[0].shape != (1, 3) or not np.isfinite(outputs[0]).all():
            raise ValueError('Unexpected NLI response')
        scores = outputs[0][0]
        return {'top_label': self.labels[int(np.argmax(scores))],
                'logits': {label: round(float(score), 5) for label, score in zip(self.labels, scores)}}


def _trial(candidate, model, scenario):
    combined = '\n\n'.join(scenario.passages)
    if candidate == 'span':
        return {'raw_span_margin': round(model.score(scenario.stem, combined), 5)}
    premises = (combined, *scenario.passages) if len(scenario.passages) > 1 else (combined,)
    checks = [[model.predict(premise, claim) for premise in premises] for claim in scenario.claims]
    labels = [{check['top_label'] for check in pair_results} for pair_results in checks]
    if any('contradiction' in group for group in labels):
        verdict = 'contradictory'
    elif all('entailment' in group for group in labels):
        verdict = 'supported'
    else:
        verdict = 'insufficient'
    return {'unthresholded_probe_verdict': verdict, 'claim_checks': checks}


def run(candidate, output: Path):
    started = time.perf_counter()
    model = AnswerabilityCandidate(threads=THREADS) if candidate == 'span' else LocalNLIProbe(candidate)
    load_seconds = round(time.perf_counter() - started, 3)
    _trial(candidate, model, SCENARIOS[0])
    trials, latencies = [], []
    for scenario in SCENARIOS:
        samples = []
        for _ in range(REPEATS):
            started = time.perf_counter()
            result = _trial(candidate, model, scenario)
            samples.append((time.perf_counter() - started) * 1000)
        latencies.extend(samples)
        trials.append({'scenario': scenario.name, 'authored_expectation': scenario.expected,
                       **result, 'latencies_ms': [round(sample, 2) for sample in samples]})
    ordered = sorted(latencies)
    report = {
        'purpose': 'Authored capability and resource probe. No team labels, threshold or accuracy estimate.',
        'scope': 'Single warm process, one short scenario at a time. NLI receives prepared claims.',
        'model': model.repository,
        'revision': model.revision,
        'weights': model.weight,
        'onnx_cpu_threads': THREADS,
        'load_seconds': load_seconds,
        'peak_process_rss_mib': round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1),
        'timed_scenarios': len(latencies),
        'scenario_latency_ms_p50': round(statistics.median(latencies), 2),
        'scenario_latency_ms_p95': round(ordered[math.ceil(0.95 * len(ordered)) - 1], 2),
        'scenarios': trials,
    }
    save_report(output, report, show=False)
    print(json.dumps({key: value for key, value in report.items() if key != 'scenarios'}, indent=2))
