import assert from "node:assert/strict";
import test from "node:test";
import worker from "./worker.mjs";

const bridgeToken = "b".repeat(43);
const localToken = "l".repeat(43);
const url = "https://example.workers.dev/v1/rerank";

function env(fetch = () => assert.fail("Origin must not receive this request")) {
  return { WADE_BRIDGE_TOKEN: bridgeToken, WADE_LOCAL_MODEL_TOKEN: localToken, WADE_MODEL_ORIGIN: { fetch } };
}

function request({ address = url, key = bridgeToken, signal, body = "{}", headers = {} } = {}) {
  return new Request(address, { method: "POST", body, signal, headers: {
    Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...headers,
  }});
}

test("authenticates the caller before opening the private binding", async () => {
  assert.equal((await worker.fetch(new Request(url), env())).status, 401);
  assert.equal((await worker.fetch(request({ key: localToken }), env())).status, 401);
  assert.equal((await worker.fetch(request({ address: url + "?extra=1" }), env())).status, 404);
  assert.equal((await worker.fetch(request({ address: url.replace("rerank", "unknown") }), env())).status, 404);
  assert.equal((await worker.fetch(request({ headers: { "Content-Type": "text/plain" } }), env())).status, 415);
  assert.equal((await worker.fetch(request({ body: "x".repeat(131073) }), env())).status, 413);
});

test("sends only the service authorization to the fixed private endpoint", async () => {
  const result = await worker.fetch(request({ headers: { "X-Test": "browser metadata" } }), env(async (upstream) => {
    assert.equal(upstream.url, "http://127.0.0.1:8765/v1/rerank");
    assert.equal(upstream.redirect, "manual");
    assert.equal(upstream.headers.get("Authorization"), `Bearer ${localToken}`);
    assert.equal(upstream.headers.has("X-Test"), false);
    assert.equal(await upstream.text(), "{}");
    return Response.json({ version: 1, passage_ids: ["p1"] });
  }));
  assert.deepEqual(await result.json(), { version: 1, passage_ids: ["p1"] });
  assert.equal(result.headers.get("Cache-Control"), "no-store");
});

test("reports an offline binding and recovers on the next request", async () => {
  let calls = 0;
  const binding = env(async () => {
    if (++calls === 1) throw new Error("private connector details");
    return Response.json({ version: 1, capabilities: { rerank: "ready", verify: "pending_validation" } });
  });
  const readiness = () => new Request("https://example.workers.dev/v1/ready", {
    headers: { Authorization: `Bearer ${bridgeToken}` },
  });
  const failure = await worker.fetch(readiness(), binding);
  assert.equal(failure.status, 503);
  assert.deepEqual((await failure.json()).error, { code: "service_unavailable", retryable: true });
  assert.equal((await worker.fetch(readiness(), binding)).status, 200);
});

test("cancels the private request when the backend cancels", async () => {
  const controller = new AbortController();
  let aborted = false;
  const response = await worker.fetch(request({ signal: controller.signal }), env(async (upstream) => {
    controller.abort();
    aborted = upstream.signal.aborted;
    upstream.signal.throwIfAborted();
    assert.fail("Expected the upstream request to stop");
  }));
  assert.equal(response.status, 504);
  assert.equal(aborted, true);
});

test("uses a fixed deadline and reports a slow origin as retryable", async (t) => {
  const timers = new AbortController();
  const deadline = t.mock.method(AbortSignal, "timeout", () => timers.signal);
  const response = await worker.fetch(request(), env(async (upstream) => {
    return new Promise((_resolve, reject) => {
      upstream.signal.addEventListener("abort", () => reject(upstream.signal.reason), { once: true });
      timers.abort();
    });
  }));
  assert.equal(deadline.mock.calls[0].arguments[0], 11000);
  assert.equal(response.status, 504);
  assert.deepEqual((await response.json()).error, { code: "deadline_exceeded", retryable: true });
});
