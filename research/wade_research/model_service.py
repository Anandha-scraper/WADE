"""Authenticated loopback service for the pinned local reranker."""
import asyncio
from collections import deque
from dataclasses import dataclass, field
import json
import logging
import os
from pathlib import Path
import re
import resource
import secrets
import stat
from time import monotonic

from aiohttp import web
import numpy as np
import onnxruntime as ort

from .models import MODELS, LocalModel
from .pipeline import CANDIDATE_LIMIT, EVIDENCE_LIMIT, Document

HOST = '127.0.0.1'
PORT = 8765
VERSION = 1
THREADS = 4
MAX_BODY_BYTES = 128 * 1024
MAX_PASSAGES = CANDIDATE_LIMIT + EVIDENCE_LIMIT
MAX_QUESTION_CHARS = 2_000
MAX_PASSAGE_CHARS = 4_096
MAX_QUESTION_TOKENS = 128
MAX_PAIR_TOKENS = 512
WAITING_LIMIT = 2
MAX_IN_FLIGHT = 8
BODY_TIMEOUT = 2
DEFAULT_TIMEOUT_MS = 3_000
MAX_TIMEOUT_MS = 10_000
_TOKEN = re.compile(rb'[A-Za-z0-9_-]{43,128}')
_PASSAGE_ID = re.compile(r'[A-Za-z0-9_-]{1,128}')


class ServiceError(Exception):
    def __init__(self, code, status, retryable=False):
        super().__init__(code)
        self.code, self.status, self.retryable = code, status, retryable


def create_token_file(path: Path):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w', encoding='ascii') as file:
        file.write(secrets.token_urlsafe(32) + '\n')


def read_token_file(path: Path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as file:
        details = os.fstat(file.fileno())
        if (not stat.S_ISREG(details.st_mode) or details.st_uid != os.geteuid()
                or details.st_mode & 0o077):
            raise ValueError('The token must be a private regular file owned by the service user')
        token = file.read(130).removesuffix(b'\n')
    if not _TOKEN.fullmatch(token):
        raise ValueError('Invalid service token file')
    return token


@dataclass(frozen=True)
class RerankInput:
    question: str
    passages: tuple[Document, ...]
    top_k: int
    timeout_ms: int


def _unique_fields(fields):
    result = dict(fields)
    if len(result) != len(fields):
        raise ValueError('Repeated JSON field')
    return result


def parse_rerank(raw):
    try:
        payload = json.loads(raw.decode('utf-8'), object_pairs_hook=_unique_fields)
        if not isinstance(payload, dict) or set(payload) - {'version', 'question', 'passages', 'top_k', 'timeout_ms'}:
            raise ValueError
        if type(payload.get('version')) is not int or payload['version'] != VERSION:
            raise ServiceError('unsupported_version', 400)
        question, entries = payload['question'], payload['passages']
        if (not isinstance(question, str) or not question.strip() or len(question) > MAX_QUESTION_CHARS
                or not isinstance(entries, list) or not 1 <= len(entries) <= MAX_PASSAGES):
            raise ValueError
        passages, seen = [], set()
        for entry in entries:
            if not isinstance(entry, dict) or set(entry) != {'id', 'text'}:
                raise ValueError
            id_, text = entry['id'], entry['text']
            if (not isinstance(id_, str) or not _PASSAGE_ID.fullmatch(id_) or id_ in seen
                    or not isinstance(text, str) or not text.strip() or len(text) > MAX_PASSAGE_CHARS):
                raise ValueError
            # Reject escaped surrogate code points before the tokenizer sees them.
            text.encode('utf-8')
            seen.add(id_)
            passages.append(Document(id_, text))
        question.encode('utf-8')
        top_k = payload.get('top_k', min(EVIDENCE_LIMIT, len(passages)))
        timeout_ms = payload.get('timeout_ms', DEFAULT_TIMEOUT_MS)
        if (type(top_k) is not int or not 1 <= top_k <= min(len(passages), EVIDENCE_LIMIT)
                or type(timeout_ms) is not int or not 1 <= timeout_ms <= MAX_TIMEOUT_MS):
            raise ValueError
        return RerankInput(question, tuple(passages), top_k, timeout_ms)
    except (KeyError, ValueError, RecursionError):
        raise ServiceError('invalid_request', 400) from None


class LocalReranker:
    def __init__(self):
        started = monotonic()
        self.model = LocalModel('reranker', threads=THREADS, truncate=False, local_files_only=True)
        repository, revision, weights = MODELS['reranker']
        self.pin = {'repository': repository, 'revision': revision, 'weights': weights}
        self.rank(RerankInput('Which fixture uses copper?', (Document('warmup', 'The fixture uses copper.'),),
                              1, DEFAULT_TIMEOUT_MS), ort.RunOptions())
        self.load_and_warmup_ms = round((monotonic() - started) * 1000, 2)

    def rank(self, request, options):
        started = monotonic()
        tokenizer = self.model.tokenizer
        question = tokenizer.encode(request.question, add_special_tokens=False)
        if len(question.ids) > MAX_QUESTION_TOKENS:
            raise ServiceError('token_limit_exceeded', 413)
        encoded = tokenizer.encode_batch([(request.question, doc.text) for doc in request.passages])
        if any(len(item.ids) > MAX_PAIR_TOKENS for item in encoded):
            raise ServiceError('token_limit_exceeded', 413)
        tokens = sum(sum(item.attention_mask) for item in encoded)
        inference_started = monotonic()
        if options.terminate:
            raise ServiceError('deadline_exceeded', 504, True)
        scores = self.model.infer_encoded(encoded, run_options=options)
        indexed = zip(request.passages, scores, strict=True)
        if not np.isfinite(scores).all():
            raise ValueError('Non-finite reranker output')
        ranked = sorted(indexed, key=lambda pair: (-float(pair[1]), pair[0].id))
        return {
            'passage_ids': [doc.id for doc, _ in ranked[:request.top_k]],
            'pair_tokens': tokens,
            'timings_ms': {
                'tokenize': round((inference_started - started) * 1000, 2),
                'inference_and_rank': round((monotonic() - inference_started) * 1000, 2),
            },
        }


@dataclass(eq=False)
class _Job:
    request: RerankInput
    submitted: float
    deadline: float
    result: asyncio.Future
    options: ort.RunOptions = field(default_factory=ort.RunOptions)


class _InferenceQueue:
    def __init__(self, model):
        self.model = model
        self.active = None
        self.pending = deque()
        self.task = None
        self.closing = False

    def submit(self, request, deadline):
        if self.closing:
            raise ServiceError('service_stopping', 503, True)
        if deadline <= monotonic():
            raise ServiceError('deadline_exceeded', 504, True)
        if self.active is not None and len(self.pending) >= WAITING_LIMIT:
            raise ServiceError('overloaded', 429, True)
        job = _Job(request, monotonic(), deadline, asyncio.get_running_loop().create_future())
        if self.active is None:
            self._start(job)
        else:
            self.pending.append(job)
        return job

    def _start(self, job):
        self.active = job
        self.task = asyncio.create_task(self._run(job))

    async def _run(self, job):
        try:
            started = monotonic()
            if started >= job.deadline or job.options.terminate:
                raise ServiceError('deadline_exceeded', 504, True)
            ranked = await asyncio.to_thread(self.model.rank, job.request, job.options)
            if not job.result.done():
                if monotonic() >= job.deadline:
                    raise ServiceError('deadline_exceeded', 504, True)
                ranked['timings_ms']['queue'] = round((started - job.submitted) * 1000, 2)
                job.result.set_result(ranked)
        except Exception as exc:
            if not job.result.done():
                problem = exc if isinstance(exc, ServiceError) else ServiceError('model_failed', 503, True)
                job.result.set_exception(problem)
        finally:
            self.active = None
            self.task = None
            if self.pending and not self.closing:
                self._start(self.pending.popleft())

    def cancel(self, job):
        if job in self.pending:
            self.pending.remove(job)
        job.options.terminate = True
        if not job.result.done():
            job.result.cancel()
        elif not job.result.cancelled():
            job.result.exception()

    def stop(self):
        self.closing = True
        jobs = list(self.pending)
        self.pending.clear()
        if self.active is not None:
            jobs.append(self.active)
        for job in jobs:
            job.options.terminate = True
            if not job.result.done():
                job.result.set_exception(ServiceError('service_stopping', 503, True))


def _response(data, status=200, **headers):
    return web.json_response({'version': VERSION, **data}, status=status,
                             headers={'Cache-Control': 'no-store', **headers})


def create_app(model, token):
    queue = _InferenceQueue(model)
    in_flight = 0
    expected = b'Bearer ' + token

    @web.middleware
    async def boundary(request, handler):
        try:
            headers = request.headers.getall('Authorization', ())
            supplied = headers[0].encode('ascii', errors='replace') if len(headers) == 1 else b''
            if not secrets.compare_digest(supplied, expected):
                raise ServiceError('unauthorized', 401)
            return await handler(request)
        except ServiceError as exc:
            problem = exc
        except web.HTTPRequestEntityTooLarge:
            problem = ServiceError('payload_too_large', 413)
        except web.HTTPException as exc:
            problem = ServiceError({404: 'not_found', 405: 'method_not_allowed'}.get(exc.status, 'bad_request'),
                                   exc.status)
        except Exception:
            problem = ServiceError('service_failed', 500, True)
        headers = {}
        if problem.status == 401:
            headers['WWW-Authenticate'] = 'Bearer'
        elif problem.status == 429:
            headers['Retry-After'] = '1'
        response = _response({'error': {'code': problem.code, 'retryable': problem.retryable}},
                             status=problem.status, **headers)
        response.force_close()
        return response

    async def ready(_):
        if queue.closing:
            raise ServiceError('service_stopping', 503, True)
        return _response({'status': 'ready', 'capabilities': {'rerank': 'ready', 'verify': 'pending_validation'},
                          'model': model.pin, 'limits': {'active': 1, 'waiting': WAITING_LIMIT,
                                                        'passages': MAX_PASSAGES, 'pair_tokens': MAX_PAIR_TOKENS,
                                                        'timeout_ms': MAX_TIMEOUT_MS},
                          'cpu_threads': THREADS,
                          'work': {'active': int(queue.active is not None), 'waiting': len(queue.pending)},
                          'load_and_warmup_ms': model.load_and_warmup_ms,
                          'peak_process_rss_mib': round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1)})

    async def verify(_):
        raise ServiceError('verifier_unavailable', 503, True)

    async def rerank(request):
        nonlocal in_flight
        if in_flight >= MAX_IN_FLIGHT:
            raise ServiceError('overloaded', 429, True)
        in_flight += 1
        started = monotonic()
        try:
            if request.content_length is not None and request.content_length > MAX_BODY_BYTES:
                raise ServiceError('payload_too_large', 413)
            if request.content_type != 'application/json' or request.headers.get('Content-Encoding', 'identity') != 'identity':
                raise ServiceError('unsupported_media_type', 415)
            try:
                async with asyncio.timeout(BODY_TIMEOUT):
                    payload = await request.read()
            except TimeoutError:
                raise ServiceError('deadline_exceeded', 504, True) from None
            parsed = parse_rerank(payload)
            deadline = started + parsed.timeout_ms / 1000
            job = queue.submit(parsed, deadline)
            try:
                async with asyncio.timeout(max(0, deadline - monotonic())):
                    result = await asyncio.shield(job.result)
            except TimeoutError:
                queue.cancel(job)
                raise ServiceError('deadline_exceeded', 504, True) from None
            except asyncio.CancelledError:
                queue.cancel(job)
                raise
            result['timings_ms']['server'] = round((monotonic() - started) * 1000, 2)
            return _response({'model': model.pin, **result})
        finally:
            in_flight -= 1

    async def shutdown(_):
        queue.stop()

    async def cleanup(_):
        if queue.task is not None:
            await queue.task

    logger = logging.Logger('wade.model_service.quiet')
    logger.addHandler(logging.NullHandler())
    app = web.Application(client_max_size=MAX_BODY_BYTES, middlewares=[boundary], logger=logger)
    app.router.add_get('/v1/ready', ready)
    app.router.add_post('/v1/rerank', rerank)
    app.router.add_post('/v1/verify', verify)
    app.on_shutdown.append(shutdown)
    app.on_cleanup.append(cleanup)
    return app


def serve(port, token_file):
    token = read_token_file(token_file)
    try:
        model = LocalReranker()
    except Exception:
        raise ValueError('Pinned reranker failed to load from the local model cache') from None
    web.run_app(create_app(model, token), host=HOST, port=port, access_log=None, print=None,
                handler_cancellation=True, auto_decompress=False, keepalive_timeout=5, shutdown_timeout=5)
