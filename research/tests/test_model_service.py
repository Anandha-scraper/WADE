import asyncio
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import Mock, patch

import aiohttp
from aiohttp import web
import onnxruntime as ort

from wade_research.model_service import (
    HOST, MAX_BODY_BYTES, LocalReranker, ServiceError, create_app, create_token_file,
    parse_rerank, read_token_file,
)
from wade_research.service_probe import LoopbackClient


TOKEN = b'A' * 43


def request(question='authored fixture'):
    return {'version': 1, 'question': question, 'passages': [{'id': 'p1', 'text': 'Sample passage.'}]}


class TokenTests(unittest.TestCase):
    def test_token_file_is_private_and_exclusive(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'work' / 'token'
            create_token_file(path)
            issued = read_token_file(path)
            self.assertEqual(len(issued), 43)
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            with self.assertRaises(FileExistsError):
                create_token_file(path)
            self.assertEqual(read_token_file(path), issued)
            link = path.with_name('link')
            link.symlink_to(path)
            with self.assertRaises(OSError):
                read_token_file(link)
            path.chmod(0o644)
            with self.assertRaises(ValueError):
                read_token_file(path)


class InputTests(unittest.TestCase):
    def test_supported_model_refuses_overlong_encoded_pair_before_inference(self):
        model = LocalReranker.__new__(LocalReranker)
        model.model = Mock()
        model.model.tokenizer.encode.return_value = Mock(ids=[1])
        model.model.tokenizer.encode_batch.return_value = [Mock(ids=[1] * 513)]
        parsed = parse_rerank(b'{"version":1,"question":"test","passages":[{"id":"p1","text":"example"}]}')
        with self.assertRaises(ServiceError) as problem:
            model.rank(parsed, ort.RunOptions())
        self.assertEqual(problem.exception.code, 'token_limit_exceeded')
        model.model.infer_encoded.assert_not_called()


class TestReranker:
    pin = {'repository': 'fixture', 'revision': 'fixture', 'weights': 'fixture'}
    load_and_warmup_ms = 0

    def __init__(self):
        self.called = []
        self.entered = threading.Event()
        self.release = threading.Event()
        self.terminated = threading.Event()
        self.hold_until_release = False

    def rank(self, job, options):
        self.called.append(job.question)
        if job.question == 'test model failure':
            raise RuntimeError('fixture private content')
        if job.question == 'wait for signal':
            self.entered.set()
            deadline = time.monotonic() + 4
            while not self.release.is_set() and time.monotonic() < deadline:
                if options.terminate:
                    self.terminated.set()
                    if not self.hold_until_release:
                        break
                time.sleep(0.005)
        return {'passage_ids': [doc.id for doc in job.passages[:job.top_k]], 'pair_tokens': 10,
                'timings_ms': {'tokenize': 1, 'inference_and_rank': 1}}


class ServiceTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.model = TestReranker()
        self.runner = web.AppRunner(create_app(self.model, TOKEN), access_log=None,
                                    handler_cancellation=True, auto_decompress=False)
        await self.runner.setup()
        site = web.TCPSite(self.runner, HOST, 0)
        await site.start()
        self.port = self.runner.addresses[0][1]
        self.session = aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=3), trust_env=False)
        self.client = LoopbackClient(self.session, self.port, TOKEN)

    async def asyncTearDown(self):
        self.model.release.set()
        await self.session.close()
        await self.runner.cleanup()

    async def assert_error(self, coro, status, code, retryable):
        with self.assertRaises(ServiceError) as problem:
            await coro
        error = problem.exception
        self.assertEqual((error.status, error.code, error.retryable), (status, code, retryable))

    async def wait_for(self, predicate):
        async with asyncio.timeout(1):
            while not predicate():
                await asyncio.sleep(0.005)

    async def wait_for_waiting(self, count):
        async with asyncio.timeout(1):
            while (await self.client.request('GET', '/v1/ready'))['work']['waiting'] != count:
                await asyncio.sleep(0.005)

    async def test_authentication_readiness_and_unavailable_verifier(self):
        async with self.session.get(self.client.origin + '/v1/ready') as response:
            self.assertEqual(response.status, 401)
            self.assertEqual(response.headers['WWW-Authenticate'], 'Bearer')
        wrong = LoopbackClient(self.session, self.port, b'B' * 43)
        await self.assert_error(wrong.request('POST', '/v1/rerank', request()), 401, 'unauthorized', False)
        readiness = await self.client.request('GET', '/v1/ready')
        self.assertEqual(readiness['capabilities'], {'rerank': 'ready', 'verify': 'pending_validation'})
        await self.assert_error(self.client.request('POST', '/v1/verify', {'version': 1}),
                                503, 'verifier_unavailable', True)
        self.assertEqual(self.model.called, [])
        response = await self.client.request('POST', '/v1/rerank', request())
        self.assertEqual(response['passage_ids'], ['p1'])
        self.assertNotIn('question', response)
        self.assertIn('server', response['timings_ms'])

    async def test_malformed_and_oversized_payloads_never_reach_the_worker(self):
        for value, status, code in (
            ({**request(), 'version': True}, 400, 'unsupported_version'),
            ({**request(), 'passages': [{'id': 'p1', 'text': 'one'}, {'id': 'p1', 'text': 'two'}]},
             400, 'invalid_request'),
            ({**request(), 'timeout_ms': 10001}, 400, 'invalid_request'),
            ({**request(), 'question': 'a' * MAX_BODY_BYTES}, 413, 'payload_too_large'),
        ):
            await self.assert_error(self.client.request('POST', '/v1/rerank', value), status, code, False)
        async with self.session.post(self.client.origin + '/v1/rerank', headers=self.client.headers,
                                     data=b'{"version":', skip_auto_headers={'Content-Type'}) as response:
            self.assertEqual(response.status, 415)
        async with self.session.post(self.client.origin + '/v1/rerank',
                                     headers={**self.client.headers, 'Content-Type': 'application/json'},
                                     data=b'{"version":') as response:
            self.assertEqual((await response.json())['error']['code'], 'invalid_request')
        self.assertEqual(self.model.called, [])

    async def test_queue_overload_and_queued_deadline(self):
        running = asyncio.create_task(self.client.request('POST', '/v1/rerank', request('wait for signal')))
        await self.wait_for(self.model.entered.is_set)
        waiting = asyncio.create_task(self.client.request('POST', '/v1/rerank', request('keep queued')))
        await self.wait_for_waiting(1)
        expires = asyncio.create_task(self.client.request(
            'POST', '/v1/rerank', {**request('expires while queued'), 'timeout_ms': 550}))
        await self.wait_for_waiting(2)
        await self.assert_error(self.client.request('POST', '/v1/rerank', request()),
                                429, 'overloaded', True)
        await self.assert_error(expires, 504, 'deadline_exceeded', True)
        await self.wait_for_waiting(1)
        self.model.release.set()
        await asyncio.gather(running, waiting)
        self.assertEqual(self.model.called, ['wait for signal', 'keep queued'])

    async def test_slow_request_body_hits_a_deadline_before_inference(self):
        async def slow_upload():
            yield b'{"version":1,'
            await asyncio.sleep(1)
            yield b'"question":"sample"}'

        with patch('wade_research.model_service.BODY_TIMEOUT', 0.05):
            async with self.session.post(self.client.origin + '/v1/rerank',
                                         headers={**self.client.headers, 'Content-Type': 'application/json'},
                                         data=slow_upload()) as response:
                self.assertEqual(response.status, 504)
                self.assertEqual((await response.json())['error']['code'], 'deadline_exceeded')
        self.assertEqual(self.model.called, [])

    async def test_active_deadline_keeps_slot_until_worker_returns(self):
        self.model.hold_until_release = True
        running = asyncio.create_task(self.client.request(
            'POST', '/v1/rerank', {**request('wait for signal'), 'timeout_ms': 350}))
        await self.wait_for(self.model.entered.is_set)
        await self.assert_error(running, 504, 'deadline_exceeded', True)
        await self.wait_for(self.model.terminated.is_set)
        queued = asyncio.create_task(self.client.request('POST', '/v1/rerank', request('queued after timeout')))
        await self.wait_for_waiting(1)
        self.assertEqual(self.model.called, ['wait for signal'])
        self.model.release.set()
        await queued
        self.assertEqual(self.model.called, ['wait for signal', 'queued after timeout'])

    async def test_disconnect_cancels_active_request(self):
        task = asyncio.create_task(self.client.request('POST', '/v1/rerank', request('wait for signal')))
        await self.wait_for(self.model.entered.is_set)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        await self.wait_for(self.model.terminated.is_set)
        next_request = await self.client.request('POST', '/v1/rerank', request())
        self.assertEqual(next_request['passage_ids'], ['p1'])

    async def test_model_failure_and_offline_service_are_distinct(self):
        async with self.session.post(self.client.origin + '/v1/rerank', headers=self.client.headers,
                                     json=request('test model failure')) as response:
            body = await response.json()
            self.assertEqual(response.status, 503)
            self.assertEqual(body['error'], {'code': 'model_failed', 'retryable': True})
            self.assertNotIn('fixture private content', str(body))
        await self.runner.cleanup()
        await self.assert_error(self.client.request('GET', '/v1/ready'), 503, 'service_unavailable', True)
