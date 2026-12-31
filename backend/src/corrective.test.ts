import assert from "node:assert/strict";
import test from "node:test";
import { answerWorkflow } from "./answer.ts";
import { bridgeReranker, correctiveGate } from "./corrective.ts";
import { laptopConsentVersion } from "../../supabase/functions/_shared/laptop-consent.ts";
import { RequestError, type structuredAnswer } from "../../supabase/functions/wade/providers.ts";

const actor = "f1873f18-d4c1-4437-aa0d-98222e12c393";
const subjectId = "665fa62a-daf4-4786-a0fc-2df06ead048f";
const excerpt = {
  id: "9192e697-f5f1-4265-aeed-e3bf07a51338", file_id: "80b68ac1-9c4e-4b95-92f2-fde1c018cb28",
  page: 1, body: "The observatory opened in 1984.", name: "History",
};
const input = { actor, subjectId, question: "Please identify when the observatory opened.", funding: "personal" as const, model: "example" };

function fixture(owned = true, acknowledged = true) {
  const queries: string[] = [];
  const db = {
    settings: async () => ({ rag_enabled: true, shared_open: false }),
    ownsVault: async (user: string, vault: string) => owned && user === actor && vault === subjectId,
    hasLaptopAcknowledgement: async (user: string, version: string) => {
      assert.equal(owned, true);
      assert.deepEqual([user, version], [actor, laptopConsentVersion]);
      return acknowledged;
    },
    evidenceIndex: async () => ({ rag_model: null }),
    credential: async () => ({ key: "fixture", model: "example" }),
    reserveEmbedding: async () => {},
    retrieve: async (user: string, vault: string, question: string) => {
      assert.deepEqual([user, vault], [actor, subjectId]);
      queries.push(question);
      return [excerpt];
    },
    reserveGeneration: async () => "fixture",
    recordGeneration: async () => {},
  };
  const embed = async () => assert.fail("Fixture uses a keyword-only index");
  return { db, embed, queries };
}

const rank = async (_: string, passages: { id: string }[]) => passages.map(({ id }) => id);
const noGenerate: typeof structuredAnswer = async () => assert.fail("Generation must not run");

test("ownership and the current consent version gate all laptop calls", async () => {
  for (const owned of [true, false]) {
    const { db, embed, queries } = fixture(owned, false);
    const gate = correctiveGate(async () => assert.fail("No laptop calls before consent"), async () => assert.fail());
    const result = await answerWorkflow(db, embed, noGenerate, gate)(input);
    assert.ok("error" in result);
    assert.equal(result.status, owned ? 409 : 404);
    assert.deepEqual(queries, []);
  }
});

test("partial or conflicting evidence abstains after bounded same-vault correction", async () => {
  const { db, embed, queries } = fixture();
  let verdicts = 0;
  const gate = correctiveGate(rank, async () => (++verdicts === 1 ? "insufficient" : "contradictory"));
  const result = await answerWorkflow(db, embed, noGenerate, gate)(input);
  assert.ok("answer" in result);
  assert.equal(result.answer.status, "insufficient");
  assert.ok(verdicts >= 2 && verdicts <= 3);
  assert.equal(new Set(queries).size, queries.length);
});

test("supported evidence reaches the existing generator", async () => {
  const { db, embed } = fixture();
  const gate = correctiveGate(rank, async () => "supported");
  const generate: typeof structuredAnswer = async () => ({
    model: "example", data: { status: "supported", answer: "1984", citations: [excerpt.id] },
  });
  const result = await answerWorkflow(db, embed, generate, gate)(input);
  assert.ok("answer" in result);
  assert.equal(result.answer.status, "supported");
});

test("verifier outage and caller cancellation stay distinct from an abstention", async () => {
  const { db, embed } = fixture();
  const outage = correctiveGate(rank, async () => {
    throw new RequestError(503, "Evidence verification is unavailable. Try again.");
  });
  const failed = await answerWorkflow(db, embed, noGenerate, outage)(input);
  assert.ok("error" in failed);
  assert.equal(failed.status, 503);
  const controller = new AbortController();
  const cancelled = correctiveGate(rank, async () => {
    controller.abort();
    return "supported";
  }, controller.signal);
  const result = await answerWorkflow(db, embed, noGenerate, cancelled)(input);
  assert.ok("error" in result);
  assert.equal(result.status, 504);
});

test("the bridge client exposes busy or offline without a provider fallback", async () => {
  const url = new URL("https://example.workers.dev");
  const busy = bridgeReranker(url, "b".repeat(43), async () => new Response(null, { status: 429 }));
  await assert.rejects(busy("question", []), { status: 429 });
  const offline = bridgeReranker(url, "b".repeat(43), async () => { throw new Error(); });
  await assert.rejects(offline("question", []), { status: 503 });
  let calls = 0;
  const cancelled = bridgeReranker(url, "b".repeat(43), async () => { calls++; return new Response(); });
  await assert.rejects(cancelled("question", [], AbortSignal.abort()), { status: 504 });
  assert.equal(calls, 0);
});
