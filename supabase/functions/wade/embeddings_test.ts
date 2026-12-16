import assert from "node:assert/strict";
import {
  embeddingDimensions,
  embeddingSignatureBody,
  embeddingVersion,
} from "../_shared/embedding-contract.ts";
import { signRagRequest } from "../_shared/rag-signature.ts";
import { internalEmbeddings } from "./embeddings.ts";
import { RequestError } from "./providers.ts";

const secret = "local-test-only-request-signing-key";
const signed = async (body: string) =>
  new Headers(await signRagRequest(secret, embeddingSignatureBody(body)));
const errorCode = (status: number) => (error: unknown) =>
  error instanceof RequestError && error.status === status;

Deno.test("signed embedding requests preserve input order and produce 384-dimensional vectors", async () => {
  const body = JSON.stringify({ texts: ["chapter", "question"] });
  const inputs: string[] = [];
  const result = await internalEmbeddings(
    await signed(body),
    body,
    secret,
    async (text) => {
      inputs.push(text);
      return new Float32Array(embeddingDimensions).fill(inputs.length);
    },
  );
  assert.deepEqual(inputs, ["chapter", "question"]);
  assert.equal(result.model, embeddingVersion);
  assert.equal(result.embeddings[0][0], 1);
  assert.equal(result.embeddings[1].length, 384);
  assert.equal(result.embeddings[1][0], 2);
});

Deno.test("unsigned, tampered, and answer-signed requests cannot run inference", async () => {
  const body = JSON.stringify({ texts: ["chapter"] });
  let calls = 0;
  const embed = async () => {
    calls++;
  };
  const askSignature = new Headers(await signRagRequest(secret, body));
  await assert.rejects(
    () => internalEmbeddings(new Headers(), body, secret, embed),
    errorCode(401),
  );
  await assert.rejects(
    () => internalEmbeddings(askSignature, body, secret, embed),
    errorCode(401),
  );
  const headers = await signed(body);
  await assert.rejects(
    () =>
      internalEmbeddings(
        headers,
        body.replace("chapter", "secret"),
        secret,
        embed,
      ),
    errorCode(401),
  );
  assert.equal(calls, 0);
});

Deno.test("out-of-bounds batches and invalid model outputs are rejected", async () => {
  const tooMany = JSON.stringify({ texts: Array(9).fill("text") });
  const tooManyHeaders = await signed(tooMany);
  await assert.rejects(
    () => internalEmbeddings(tooManyHeaders, tooMany, secret, async () => []),
    errorCode(400),
  );
  const body = JSON.stringify({ texts: ["chapter"] });
  const headers = await signed(body);
  await assert.rejects(
    () =>
      internalEmbeddings(headers, body, secret, async () => Array(512).fill(1)),
    errorCode(503),
  );
  await assert.rejects(
    () =>
      internalEmbeddings(headers, body, secret, async () => Array(384).fill(0)),
    errorCode(503),
  );
});
