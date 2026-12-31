import { embeddingVersion } from "../../supabase/functions/_shared/embedding-contract.ts";
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import { groundAnswer, groundingInstructions, missingAnswer } from "../../supabase/functions/_shared/grounding.ts";
import { laptopConsentVersion } from "../../supabase/functions/_shared/laptop-consent.ts";
import { RequestError, structuredAnswer } from "../../supabase/functions/wade/providers.ts";
import type { Database } from "./database.ts";
import type { Embed } from "./embedding.ts";
import type { CorrectiveGate } from "./corrective.ts";

export const askInput = z.object({
  actor: z.uuid(),
  subjectId: z.uuid(),
  question: z.string().trim().min(1).max(2000),
  funding: z.enum(["personal", "shared"]),
  model: z.string().min(1).max(70),
});
const candidate = z.object({
  id: z.uuid(), file_id: z.uuid(), page: z.number().int().min(1).max(100), body: z.string(), name: z.string(),
});
const errorResult = z.object({ error: z.string(), status: z.number().int().min(400).max(599) });
const retrievalResult = z.union([errorResult, z.object({ input: askInput, candidates: z.array(candidate) })]);
const output = z.union([
  errorResult,
  z.object({
    model: z.string(),
    answer: z.object({
      status: z.string(),
      intro: z.object({ text: z.string(), citations: z.array(z.string()).optional() }),
      notice: z.object({ title: z.string(), detail: z.string() }).optional(),
      sources: z.array(z.object({
        id: z.string(), materialId: z.string(), fileName: z.string(), page: z.number(),
        heading: z.string(), excerpt: z.string(), context: z.string(),
      })),
    }),
  }),
]);

function safeError(error: unknown) {
  if (error instanceof RequestError) return { error: error.message, status: error.status };
  return { error: "WADE could not complete the answer.", status: 503 };
}

export function answerWorkflow(
  db: Pick<Database, "settings" | "ownsVault" | "evidenceIndex" | "credential" |
    "reserveEmbedding" | "retrieve" | "reserveGeneration" | "recordGeneration" | "hasLaptopAcknowledgement">,
  embed: Embed,
  generate = structuredAnswer,
  gate?: CorrectiveGate,
) {
  async function checkGateAccess(input: z.infer<typeof askInput>) {
    if (gate?.signal?.aborted) throw new RequestError(504, "Evidence check was cancelled or timed out. Try again.");
    if (!await db.ownsVault(input.actor, input.subjectId)) throw new RequestError(404, "Vault unavailable.");
    if (gate && !await db.hasLaptopAcknowledgement(input.actor, laptopConsentVersion)) {
      throw new RequestError(409, "Acknowledge laptop inference before sending course material.");
    }
    if (gate?.signal?.aborted) throw new RequestError(504, "Evidence check was cancelled or timed out. Try again.");
  }

  async function retrieveFromVault(input: z.infer<typeof askInput>, question: string) {
    const index = await db.evidenceIndex(input.actor, input.subjectId);
    if (!index) return [];
    let vector = null;
    if (index.rag_model === embeddingVersion) {
      await db.reserveEmbedding(input.actor, Buffer.byteLength(question));
      [vector] = await embed([question]);
    }
    return db.retrieve(input.actor, input.subjectId, question, vector);
  }

  const retrieve = createStep({
    id: "authorized-vault-retrieval",
    inputSchema: askInput,
    outputSchema: retrievalResult,
    execute: async ({ inputData: input }) => {
      try {
        const settings = await db.settings();
        if (!settings.rag_enabled) throw new RequestError(503, "Hybrid retrieval is unavailable.");
        await checkGateAccess(input);
        if (input.funding === "shared" && !settings.shared_open) throw new RequestError(403, "Shared model access is closed.");
        await db.credential(input.actor, input.funding, input.model);
        const candidates = await retrieveFromVault(input, input.question);
        return { input, candidates };
      } catch (error) {
        return safeError(error);
      }
    },
  });
  const answer = createStep({
    id: "cite-retrieved-pages",
    inputSchema: retrievalResult,
    outputSchema: output,
    execute: async ({ inputData: result }) => {
      if ("error" in result) return result;
      const { input } = result;
      try {
        const candidates = gate
          ? await gate.assess({
            question: input.question,
            candidates: result.candidates,
            checkAccess: () => checkGateAccess(input),
            retrieve: (question) => retrieveFromVault(input, question),
          })
          : result.candidates;
        if (gate) await checkGateAccess(input);
        if (candidates.length === 0) return { answer: missingAnswer, model: "No model called" };
        const credential = await db.credential(input.actor, input.funding, input.model);
        const reservation = await db.reserveGeneration(input.actor, input.funding, input.model);
        const generated = await generate(credential.key, credential.model, groundingInstructions, JSON.stringify({
          question: input.question,
          excerpts: candidates.map(({ id, body }) => ({ id, body })),
        }));
        await db.recordGeneration(input.actor, reservation, generated.model);
        return { answer: groundAnswer(generated.data, candidates), model: generated.model };
      } catch (error) {
        return safeError(error);
      }
    },
  });

  const workflow = createWorkflow({ id: "vault-answer", inputSchema: askInput, outputSchema: output })
    .then(retrieve).then(answer).commit();
  return async (input: z.infer<typeof askInput>) => {
    const run = await workflow.createRun();
    const result = await run.start({ inputData: input });
    if (result.status !== "success") return safeError(null);
    return result.result;
  };
}
