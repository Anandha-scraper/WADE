import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";

const paths = new Map([["/v1/ready", "GET"], ["/v1/rerank", "POST"], ["/v1/verify", "POST"]]);
const origin = "http://127.0.0.1:8765";
const bodyLimit = 128 * 1024;
const responseLimit = 16 * 1024;
const token = /^[A-Za-z0-9_-]{43,128}$/;
const statuses = new Set([200, 400, 413, 415, 429, 503, 504]);

function error(status, code, retryable = false) {
  return Response.json({ version: 1, error: { code, retryable } }, {
    status, headers: { "Cache-Control": "no-store" },
  });
}

function authenticate(header, expected) {
  const supplied = header?.match(/^Bearer ([A-Za-z0-9_-]{43,128})$/)?.[1];
  return !!supplied && supplied.length === expected.length
    && timingSafeEqual(Buffer.from(supplied, "ascii"), Buffer.from(expected, "ascii"));
}

class PayloadTooLarge extends Error {}

async function boundedBody(stream, limit, signal) {
  if (!stream) return new Uint8Array();
  const reader = stream.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  const pieces = [];
  let size = 0;
  try {
    signal.throwIfAborted();
    for (;;) {
      const part = await reader.read();
      signal.throwIfAborted();
      if (part.done) break;
      size += part.value.length;
      if (size > limit) {
        cancel();
        throw new PayloadTooLarge();
      }
      pieces.push(part.value);
    }
    const body = new Uint8Array(size);
    let offset = 0;
    for (const piece of pieces) {
      body.set(piece, offset);
      offset += piece.length;
    }
    return body;
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

const worker = {
  async fetch(request, env) {
    if (!token.test(env.WADE_BRIDGE_TOKEN ?? "") || !token.test(env.WADE_LOCAL_MODEL_TOKEN ?? "")
        || env.WADE_BRIDGE_TOKEN === env.WADE_LOCAL_MODEL_TOKEN || !env.WADE_MODEL_ORIGIN) {
      return error(503, "bridge_unavailable", true);
    }
    if (!authenticate(request.headers.get("Authorization"), env.WADE_BRIDGE_TOKEN)) {
      return error(401, "unauthorized");
    }
    const url = new URL(request.url);
    const method = paths.get(url.pathname);
    if (!method || url.search) return error(404, "not_found");
    if (request.method !== method) return error(405, "method_not_allowed");
    const deadline = AbortSignal.timeout(11_000);
    const signal = AbortSignal.any([deadline, request.signal]);
    let body;
    if (method === "POST") {
      const kind = request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
      const encoding = request.headers.get("Content-Encoding");
      if (kind !== "application/json" || (encoding && encoding !== "identity")) {
        return error(415, "unsupported_media_type");
      }
      if (Number(request.headers.get("Content-Length")) > bodyLimit) {
        return error(413, "payload_too_large");
      }
      try {
        body = await boundedBody(request.body, bodyLimit, signal);
      } catch (failure) {
        if (failure instanceof PayloadTooLarge) return error(413, "payload_too_large");
        return signal.aborted ? error(504, "deadline_exceeded", true) : error(400, "invalid_request");
      }
      if (!body.length) return error(400, "invalid_request");
    }
    try {
      const response = await env.WADE_MODEL_ORIGIN.fetch(new Request(origin + url.pathname, {
        method, body, redirect: "manual", signal,
        headers: {
          Authorization: "Bearer " + env.WADE_LOCAL_MODEL_TOKEN,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
      }));
      // Only the local service's JSON contract is returned to the caller.
      if (!statuses.has(response.status) || !response.headers.get("Content-Type")?.startsWith("application/json")) {
        await response.body?.cancel();
        return error(502, "invalid_model_response", true);
      }
      const data = await boundedBody(response.body, responseLimit, signal);
      const parsed = JSON.parse(new TextDecoder().decode(data));
      if (parsed?.version !== 1) return error(502, "invalid_model_response", true);
      return Response.json(parsed, { status: response.status, headers: { "Cache-Control": "no-store" } });
    } catch (failure) {
      if (signal.aborted) return error(504, "deadline_exceeded", true);
      if (failure instanceof SyntaxError || failure instanceof PayloadTooLarge) return error(502, "invalid_model_response", true);
      return error(503, "service_unavailable", true);
    }
  },
};

export default worker;
