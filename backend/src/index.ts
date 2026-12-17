import { verifyRagRequest } from "../../supabase/functions/_shared/rag-signature.ts";
import { structuredAnswer } from "../../supabase/functions/wade/providers.ts";
import { answerWorkflow, askInput } from "./answer.ts";
import { runtimeSecrets } from "./config.ts";
import { database } from "./database.ts";
import { supabaseEmbedding } from "./embedding.ts";
import { indexNext } from "./indexing.ts";

type HttpEvent = {
  requestContext: { http: { method: string; path: string } };
  headers?: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
};
type ServiceEvent = { operation: "index" | "check" | "check-embeddings" };

const release = process.env.WADE_RELEASE_SHA ?? "local";
const json = (statusCode: number, body: unknown) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

async function serve(event: HttpEvent) {
  const { method, path } = event.requestContext.http;
  if (method === "GET" && path === "/healthz") return json(200, { release });
  if (method !== "POST" || path !== "/internal/ask") return json(404, { error: "WADE endpoint unavailable." });

  const body = event.body && (event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body);
  if (!body || Buffer.byteLength(body) > 16000) return json(400, { error: "Invalid WADE request." });
  const timestamp = event.headers?.["x-wade-timestamp"];
  const signature = event.headers?.["x-wade-signature"];
  if (!timestamp || !signature) return json(401, { error: "WADE request could not be authenticated." });
  const secrets = await runtimeSecrets();
  if (!await verifyRagRequest(secrets.requestSigningKey, body, timestamp, signature)) {
    return json(401, { error: "WADE request could not be authenticated." });
  }
  let data: unknown;
  try { data = JSON.parse(body); }
  catch { return json(400, { error: "Invalid WADE request." }); }
  const input = askInput.safeParse(data);
  if (!input.success) return json(400, { error: "Invalid WADE request." });

  const budget = AbortSignal.timeout(24_000);
  const url = process.env.WADE_SUPABASE_URL!;
  const db = database(url, secrets.supabaseServiceKey, budget);
  const transport: typeof fetch = (request, init) => fetch(request, {
    ...init,
    signal: AbortSignal.any([budget, init?.signal ?? budget]),
  });
  const generate: typeof structuredAnswer = (key, model, instructions, content) =>
    structuredAnswer(key, model, instructions, content, 1024, (request, init) => transport(request, {
      ...init, signal: AbortSignal.any([init?.signal ?? budget, AbortSignal.timeout(16_000)]),
    }));
  const result = await answerWorkflow(db, supabaseEmbedding(url, secrets.requestSigningKey, transport), generate)(input.data);
  return "error" in result ? json(result.status, { error: result.error }) : json(200, result);
}

export async function handler(event: HttpEvent | ServiceEvent) {
  if ("requestContext" in event) {
    try { return await serve(event); }
    catch { return json(503, { error: "The WADE backend is unavailable." }); }
  }

  const secrets = await runtimeSecrets();
  const url = process.env.WADE_SUPABASE_URL!;
  const db = database(url, secrets.supabaseServiceKey);
  const embed = supabaseEmbedding(url, secrets.requestSigningKey);
  if (event.operation === "check" || event.operation === "check-embeddings") {
    const settings = await db.settings();
    if (event.operation === "check-embeddings") {
      await embed(["WADE embedding health check"], 30_000);
    }
    return { release, ready: Boolean(settings) };
  }
  if (event.operation !== "index") throw new Error("Unknown WADE background operation.");
  const settings = await db.settings();
  if (!settings.rag_enabled) return { release, status: "disabled" };
  const status = await indexNext(db, (texts) => embed(texts, 25_000));
  await db.cleanupDocuments();
  console.info(JSON.stringify({ event: "pdf-index", status, release }));
  return { release, status };
}
