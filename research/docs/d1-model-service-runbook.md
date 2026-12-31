# D1 local model service runbook

The authenticated reranker listens at `127.0.0.1:8765` when started. It uses the pinned MiniLM-L6-v2 AVX2 ONNX model and local cache files. The verifier capability remains pending validation. The service is a standalone laptop process. [Pinned model and license](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2/tree/233902d25c440f23af6f7d6e94d2946bac0bee0a)

## Start, check and stop

Run from the research worktree with the [local dependencies](../requirements.txt) installed in `.venv`. Use the existing research model cache. If the pinned files are absent, populate the cache with the setup steps in the [research README](../README.md) before starting the offline service.

```bash
export PYTHONPATH=research HF_HOME="$PWD/research/models" HF_HUB_OFFLINE=1
token_file="$HOME/.config/wade/model-service.token"
.venv/bin/python -m wade_research model-service init-token --token-file "$token_file"
.venv/bin/python -m wade_research model-service serve --token-file "$token_file"
```

Run `init-token` once for a new path. It creates a mode `0600` file and refuses to overwrite an existing token. Keep the file outside Git. The service loads and warms the model before listening. On start-up failure, check whether the pinned cache exists and whether the requested port is free. The optional `--port` flag changes the port while keeping the loopback bind.

In a second terminal, run the readiness and reranking probe. It reads the token file directly and uses an authored question.

```bash
export PYTHONPATH=research
token_file="$HOME/.config/wade/model-service.token"
.venv/bin/python -m wade_research model-service probe --token-file "$token_file"
```

Stop the foreground process with Ctrl+C. For a managed local process, send SIGTERM to that process. Shutdown stops admission, cancels pending inference and waits for the active job to exit. If native inference stalls during shutdown, stop the local process before starting another instance. A probe after shutdown reports `service_unavailable`. To rotate the token, create a new private file, restart the service using that file, and point authorized local clients at the new file. The service accepts the token it read at startup.

## Request and response contract

All routes require `Authorization: Bearer <token>`. Keep request bodies and tokens out of routine logs. HTTP access logging is disabled. Success and application error responses carry `version: 1` and `Cache-Control: no-store`.

| Route | Response |
| --- | --- |
| `GET /v1/ready` | Reports warmed reranker readiness, pinned model revision, active and waiting jobs, and peak process memory. The verifier capability is `pending_validation`. |
| `POST /v1/rerank` | Returns ranked passage IDs, model identity, encoded pair-token count and stage timings. The response excludes the submitted question and passage text. |
| `POST /v1/verify` | Returns `503 verifier_unavailable` during D1. A future validated verifier will own successful `supported`, `insufficient` and `contradictory` decisions. |

A rerank request uses UTF-8 JSON. Send the original stem and opaque passage IDs with their text.

```json
{
  "version": 1,
  "question": "Which material was used in the circuit?",
  "passages": [
    {"id": "p1", "text": "The circuit used copper wire."},
    {"id": "p2", "text": "The lesson also covered light sensors."}
  ],
  "top_k": 1,
  "timeout_ms": 3000
}
```

The service accepts up to 27 passages with distinct IDs and returns up to seven ranked IDs. The body limit is 128 KiB. Questions have a 2,000-character and 128-token limit. Passage text is limited to 4,096 characters, and each encoded question–passage pair is limited to 512 tokens. The service rejects overlong pairs before inference. It gives the body read two seconds. The default request budget is three seconds, with a ten-second maximum. The budget includes input handling, waiting for the worker and inference.

There is one active inference worker, space for two waiting jobs, and a cap of eight authenticated rerank handlers in flight. A waiting job is removed on timeout or disconnect. An active job receives ONNX Runtime's cancellation signal and keeps its slot until the native call exits. A running deadline returns promptly to the caller even if the native call needs more time to unwind. [aiohttp disconnect handling](https://docs.aiohttp.org/en/stable/web_advanced.html#web-handler-cancellation), [ONNX Runtime cancellation](https://onnxruntime.ai/docs/api/python/api_summary.html#onnxruntime.RunOptions.terminate)

| Failure | Response or client classification | Retryable |
| --- | --- | --- |
| Missing or wrong token | HTTP 401 `unauthorized` | No |
| Malformed JSON or unsupported version | HTTP 400 `invalid_request` or `unsupported_version` | No |
| Too many authorized jobs in flight | HTTP 429 `overloaded`, with `Retry-After` | Yes |
| Body or caller deadline | HTTP 504 `deadline_exceeded` | Yes |
| Model exception | HTTP 503 `model_failed` | Yes |
| Verifier pending or service stopping | HTTP 503 `verifier_unavailable` or `service_stopping` | Yes |
| Body or encoded tokens exceed limits | HTTP 413 `payload_too_large` or `token_limit_exceeded` | No |
| Laptop or process unavailable | Connection failure classified as `service_unavailable` by the loopback client | Yes |
| No reply within client transport deadline | Client classification `transport_timeout` | Yes |

## Observed capacity

The real offline run used four ONNX intra-op threads on the i5-12500H laptop. Each sequential row summarizes ten authored requests. Tokens are summed across question–passage pairs in a request. Timings are in milliseconds. With ten measurements, the observed p95 is the maximum in the sample.

| Passages | Pair tokens | Successful | Tokenize p50 / p95 | Inference and rank p50 / p95 | Loopback p50 / p95 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 7 | 455 | 10/10 | 0.69 / 1.11 | 30.41 / 37.78 | 32.58 / 39.97 |
| 20 | 3,040 | 10/10 | 1.44 / 2.00 | 204.87 / 212.55 | 207.88 / 215.65 |
| 27 | 5,946 | 10/10 | 2.12 / 3.02 | 455.31 / 489.89 | 459.38 / 494.61 |

The four simultaneous requests at the 27-passage size yielded three successes and one HTTP 429. Median and observed p95 queue time for the three completed requests were 485.46 and 940.22 ms. Startup and warm-up took 73.59 ms with an existing model cache. The process RSS peaked at 138.7 MiB by readiness and 554.2 MiB across the benchmark. These memory figures include the runtime. The cached quantized model file is about 23.2 MB.

Keep the initial operating limit at one active request and two waiting. These measurements apply to reranking on loopback for the tested payloads. Combined capacity and application latency still need measurement with a validated verifier. The raw record is local at `research/results/d1-reranker-capacity.json`. Re-run with a new benchmark file path.

```bash
.venv/bin/python -m wade_research model-service probe --token-file "$token_file" \
  --benchmark research/results/d1-reranker-capacity-rerun.json
.venv/bin/python -m unittest discover -s research/tests -v
```

The real process recovered after a deliberately short request deadline and returned distinct errors for the pending verifier, oversized token input and a stopped listener. All 39 tests passed, including auth, queue bounds, slow body reads, cancellation on disconnect and model-failure handling. The test service was stopped. D1 remains open for the validated verifier and combined capacity check. [R2 validation handoff](r2-verifier-decision.md)
