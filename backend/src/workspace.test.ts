import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { signRagRequest, verifyRagRequest } from "../../supabase/functions/_shared/rag-signature.ts";
import { embeddingDimensions, embeddingVersion } from "../../supabase/functions/_shared/embedding-contract.ts";
import { internalEmbeddings } from "../../supabase/functions/wade/embeddings.ts";
import { groundAnswer } from "../../supabase/functions/_shared/grounding.ts";
import { handler } from "./index.ts";
import { extractPdf } from "./indexing.ts";

const phrase = "The observatory opened in 1984.";
const signingKey = "wade-local-test-signing-key-not-for-production";

function fixturePdf() {
  const streams = ["Introduction to star charts.", phrase].map((text) => `BT /F1 12 Tf 36 700 Td (${text}) Tj ET`);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>",
    ...streams.map((_, index) =>
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents ${6 + index} 0 R >>`),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...streams.map((stream) => `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`),
  ];
  let output = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(output);
    output += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = Buffer.byteLength(output);
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) output += `${String(offset).padStart(10, "0")} 00000 n \n`;
  return new Uint8Array(Buffer.from(output + `trailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n${xref}\n%%EOF\n`));
}

test("server extraction preserves PDF page boundaries", async () => {
  const { pages, chunks } = await extractPdf(fixturePdf());
  assert.equal(pages, 2);
  assert.deepEqual(chunks[1], { page: 2, body: phrase });
  await assert.rejects(extractPdf(new Uint8Array([0, 1, 2])), /valid, unlocked PDF/);
});

test("citations require retrieved IDs and use the stored document and page", () => {
  const evidence = [{ id: "c", file_id: "document", page: 2, body: phrase, name: "Observatory.pdf" }];
  const answer = groundAnswer({ status: "supported", answer: "1984", citations: ["c"] }, evidence);
  assert.equal(answer.sources[0].page, 2);
  assert.equal(answer.sources[0].materialId, "document");
  assert.equal(groundAnswer({ status: "supported", answer: "1984", citations: ["unretrieved"] }, evidence).status, "insufficient");
});

test("only current, unmodified Edge requests authenticate to Lambda", async () => {
  const time = Date.now();
  const signed = await signRagRequest(signingKey, "body", time);
  const verify = (body: string, now: number) =>
    verifyRagRequest(signingKey, body, signed["x-wade-timestamp"], signed["x-wade-signature"], now);
  assert.equal(await verify("body", time), true);
  assert.equal(await verify("modified", time), false);
  assert.equal(await verify("body", time + 60_001), false);
});

const localUrl = process.env.WADE_TEST_SUPABASE_URL;
const serviceKey = process.env.WADE_TEST_SUPABASE_SERVICE_KEY;
test("private PDF indexes with Supabase embeddings and both Groq funding paths cite the correct page", {
  skip: !localUrl || !serviceKey,
}, async (t) => {
  const url = new URL(localUrl!);
  assert.match(url.hostname, /^(localhost|127\.0\.0\.1)$/);
  const db = createClient(url.origin, serviceKey!, { auth: { persistSession: false } });
  process.env.WADE_SUPABASE_URL = url.origin;
  process.env.WADE_SUPABASE_SERVICE_KEY = serviceKey!;
  const nativeSigningKey = process.env.WADE_TEST_GTE_SIGNING_KEY;
  const integrationSigningKey = nativeSigningKey ?? signingKey;
  process.env.WADE_RAG_SIGNING_KEY = integrationSigningKey;
  const originalFetch = globalThis.fetch;
  const fundingKeys = new Set<string>();
  let groqQuotaReached = false;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const request = new URL(input instanceof Request ? input.url : input);
    if (request.origin === url.origin) {
      if (!nativeSigningKey && request.pathname === "/functions/v1/wade" && request.searchParams.get("embeddings") === "1") {
        assert.equal(init?.method, "POST");
        const result = await internalEmbeddings(new Headers(init?.headers), String(init?.body), integrationSigningKey, async (text) =>
          Array.from({ length: embeddingDimensions }, (_, dim) => Number(dim === (/observatory/i.test(text) ? 0 : 1)))
        );
        return Response.json(result);
      }
      return originalFetch(input, init);
    }
    assert.equal(request.origin, "https://api.groq.com");
    assert.equal(request.pathname, "/openai/v1/chat/completions");
    if (groqQuotaReached) return new Response(null, { status: 429 });
    fundingKeys.add(new Headers(init?.headers).get("Authorization") ?? "");
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, inputModel);
    const { question, excerpts } = JSON.parse(body.messages.find((message: { role: string }) => message.role === "user").content);
    const proof = /observatory/i.test(question)
      ? excerpts.find((excerpt: { body: string }) => excerpt.body.includes(phrase))
      : undefined;
    const data = proof
      ? { status: "supported", answer: "1984", citations: [proof.id] }
      : { status: "insufficient", answer: "The PDF does not say.", citations: [] };
    return Response.json({ model: inputModel, choices: [{ message: { content: JSON.stringify(data) } }] });
  });

  function success<T>(result: { data: T; error: { message: string } | null }): NonNullable<T> {
    assert.equal(result.error, null, result.error?.message);
    assert.notEqual(result.data, null);
    return result.data!;
  }

  const users: string[] = [];
  let objectPath: string | undefined;
  const inputModel = "openai/gpt-oss-20b";
  const addUser = async () => {
    const result = await db.auth.admin.createUser({ email: `${randomUUID()}@example.test`, email_confirm: true });
    assert.equal(result.error, null, result.error?.message);
    const { user } = result.data;
    assert.ok(user);
    users.push(user.id);
    return user.id;
  };
  const prior = success(await db.from("wade_settings").select("rag_enabled,shared_open").eq("id", true).single());
  try {
    const actor = await addUser();
    const other = await addUser();
    assert.equal((await db.from("wade_admins").insert({ user_id: actor })).error, null);
    for (const [funding, key] of [["personal", "gsk_personal_test"], ["shared", "gsk_shared_test"]]) {
      assert.equal((await db.rpc("wade_key", { actor, funding, operation: "save", new_key: key, new_model: inputModel })).error, null);
    }
    assert.equal((await db.from("wade_settings").update({ rag_enabled: true, shared_open: true }).eq("id", true)).error, null);
    const subject = success(await db.rpc("wade_write", {
      actor, action: "subject_create", payload: { name: "History" },
    })).id;
    const pdf = fixturePdf();
    const id = success(await db.rpc("wade_write", {
      actor, action: "file_reserve", payload: { subjectId: subject, name: "Observatory.pdf", size: pdf.byteLength },
    })).id;
    objectPath = `${actor}/${id}.pdf`;
    success(await db.storage.from("wade-pdfs").upload(objectPath, pdf, { contentType: "application/pdf" }));
    success(await db.rpc("wade_write", { actor, action: "file_uploaded", payload: { id } }));
    assert.deepEqual(await handler({ operation: "index" }), { release: "local", status: "indexed" });
    assert.deepEqual(await handler({ operation: "check-embeddings" }), { release: "local", ready: true });
    const indexed = success(await db.from("wade_files").select("status,rag_model").eq("id", id).single());
    assert.deepEqual(indexed, { status: "Ready", rag_model: embeddingVersion });

    const ask = async (owner: string, funding: "personal" | "shared", question: string) => {
      const body = JSON.stringify({ actor: owner, subjectId: subject, question, model: inputModel, funding });
      const result = await handler({
        requestContext: { http: { method: "POST", path: "/internal/ask" } }, body,
        headers: await signRagRequest(integrationSigningKey, body),
      });
      assert.ok("statusCode" in result);
      return { status: result.statusCode, body: JSON.parse(result.body) };
    };
    for (const funding of ["personal", "shared"] as const) {
      const result = await ask(actor, funding, "When did the observatory open?");
      assert.equal(result.status, 200, JSON.stringify(result.body));
      assert.equal(result.body.answer.status, "supported");
      assert.equal(result.body.answer.sources[0].materialId, id);
      assert.equal(result.body.answer.sources[0].page, 2);
      assert.equal(result.body.answer.sources[0].excerpt, phrase);
    }
    assert.deepEqual([...fundingKeys].sort(), ["Bearer gsk_personal_test", "Bearer gsk_shared_test"]);
    groqQuotaReached = true;
    assert.equal((await ask(actor, "personal", "observatory")).status, 429);
    groqQuotaReached = false;
    assert.equal((await ask(other, "shared", "observatory")).status, 404);
    assert.equal((await ask(actor, "personal", "rainfall")).body.answer.status, "insufficient");
    success(await db.rpc("wade_write", { actor, action: "file_delete", payload: { id } }));
    assert.deepEqual((await ask(actor, "personal", "observatory")).body.answer.sources, []);
  } finally {
    if (users[0]) {
      for (const funding of ["personal", "shared"]) {
        await db.rpc("wade_key", { actor: users[0], funding, operation: "remove" });
      }
    }
    await db.from("wade_settings").update(prior).eq("id", true);
    if (objectPath) await db.storage.from("wade-pdfs").remove([objectPath]);
    for (const user of users) await db.auth.admin.deleteUser(user);
    if (objectPath) await db.from("wade_object_cleanup").delete().eq("object_key", objectPath);
  }
});
