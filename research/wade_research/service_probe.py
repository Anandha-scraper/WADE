"""Loopback client and authored capacity checks for the D1 reranker."""
import asyncio
from collections import Counter
from importlib.metadata import version
import math
from pathlib import Path
import platform
import statistics
from time import monotonic

import aiohttp

from .model_service import HOST, MAX_TIMEOUT_MS, VERSION, ServiceError, read_token_file
from .review import save_report

_ROUTES = {('GET', '/v1/ready'), ('POST', '/v1/rerank'), ('POST', '/v1/verify')}


class LoopbackClient:
    def __init__(self, session, port, token):
        if type(port) is not int or not 1 <= port <= 65535:
            raise ValueError('Invalid loopback service port')
        self.session = session
        self.origin = f'http://{HOST}:{port}'
        self.headers = {'Authorization': 'Bearer ' + token.decode('ascii')}

    async def request(self, method, path, data=None):
        if (method, path) not in _ROUTES:
            raise ValueError('Unknown loopback service route')
        try:
            async with self.session.request(method, self.origin + path, json=data, headers=self.headers,
                                            allow_redirects=False) as response:
                payload = await response.json()
                if not isinstance(payload, dict) or payload.get('version') != VERSION:
                    raise ValueError('Unknown response version')
                if response.status >= 400:
                    problem = payload['error']
                    if not isinstance(problem['code'], str) or type(problem['retryable']) is not bool:
                        raise ValueError('Invalid service error')
                    raise ServiceError(problem['code'], response.status, problem['retryable'])
                if response.status != 200:
                    raise ValueError('Unexpected service response')
                return payload
        except TimeoutError:
            raise ServiceError('transport_timeout', 504, True) from None
        except aiohttp.ClientConnectionError:
            raise ServiceError('service_unavailable', 503, True) from None
        except (aiohttp.ClientError, KeyError, TypeError, ValueError):
            raise ServiceError('invalid_service_response', 502, True) from None


def _case(count, repeats):
    sentences = (
        'An experiment used copper wire to compare electrical resistance at room temperature. ',
        'A separate class measured how light changes the rate of photosynthesis in water plants. ',
        'The lab group recorded the initial temperature, the time that elapsed, and the final observation. ',
        'A diagram of a simple circuit included a switch, a power source, and a light bulb. ',
    )
    return {'version': VERSION, 'question': 'What material was used in the experiment on electrical resistance?',
            'top_k': min(count, 7),
            'passages': [{'id': f'doc-{index:02}', 'text': sentences[index % len(sentences)] * repeats}
                         for index in range(count)]}


async def _sample(client, case):
    started = monotonic()
    try:
        result = await client.request('POST', '/v1/rerank', case)
    except ServiceError as exc:
        return {'outcome': exc.code, 'http_status': exc.status,
                'wall_ms': round((monotonic() - started) * 1000, 2)}
    expected = {passage['id'] for passage in case['passages']}
    ranks = result['passage_ids']
    if (len(ranks) != case['top_k'] or len(set(ranks)) != len(ranks)
            or not set(ranks).issubset(expected)):
        raise ValueError('Unexpected reranker output')
    return {'outcome': 'ok', 'pair_tokens': result['pair_tokens'],
            'wall_ms': round((monotonic() - started) * 1000, 2), 'timings_ms': result['timings_ms']}


def _latency(values):
    items = sorted(values)
    if not items:
        return None
    return {'p50': round(statistics.median(items), 2),
            'p95': items[math.ceil(0.95 * len(items)) - 1]}


def _summarize(samples):
    successes = [sample for sample in samples if sample['outcome'] == 'ok']
    stages = ('queue', 'tokenize', 'inference_and_rank', 'server')
    return {
        'requests': len(samples),
        'outcomes': dict(Counter(sample['outcome'] for sample in samples)),
        'pair_tokens': successes[0]['pair_tokens'] if successes else None,
        'latency_ms_on_success': {
            'wall': _latency(sample['wall_ms'] for sample in successes),
            **{name: _latency(sample['timings_ms'][name] for sample in successes) for name in stages},
        },
        'samples': samples,
    }


async def probe(port, token_file: Path, benchmark: Path | None):
    token = read_token_file(token_file)
    if benchmark is not None and benchmark.exists():
        raise ValueError('Capacity output already exists. Use a fresh path')
    timeout = aiohttp.ClientTimeout(total=MAX_TIMEOUT_MS / 1000 + 2)
    async with aiohttp.ClientSession(timeout=timeout, trust_env=False) as session:
        client = LoopbackClient(session, port, token)
        before = await client.request('GET', '/v1/ready')
        if benchmark is None:
            sample = await _sample(client, _case(7, 3))
            if sample['outcome'] != 'ok':
                raise ValueError('Reranker probe did not complete')
            return {'readiness': before, 'probe': sample}
        scenarios = {}
        for count, repeats in ((7, 3), (20, 8), (27, 12)):
            case = _case(count, repeats)
            scenarios[f'{count}_passages'] = _summarize([await _sample(client, case) for _ in range(10)])
        case = _case(27, 12)
        burst = _summarize(await asyncio.gather(*(_sample(client, case) for _ in range(4))))
        after = await client.request('GET', '/v1/ready')
    report = {'scope': 'Authored passages on one loopback reranker. No verifier or combined capacity claim.',
              'runtime': {'python': platform.python_version(), 'machine': platform.machine(),
                          'onnxruntime': version('onnxruntime'), 'aiohttp': version('aiohttp')},
              'startup': before, 'sequential': scenarios, 'four_concurrent': burst, 'after_benchmark': after}
    save_report(benchmark, report, token_file, show=False)
    return {'output': str(benchmark), 'sequential': {key: result['outcomes'] for key, result in scenarios.items()},
            'four_concurrent': burst['outcomes'], 'peak_process_rss_mib': after['peak_process_rss_mib']}
