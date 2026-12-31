import { embeddingRequestLimit } from "../_shared/embedding-contract.ts";
import { internalEmbeddings } from "./embeddings.ts";
import { groundAnswer, groundingInstructions, keywordAlternatives, missingAnswer, type Candidate } from "../_shared/grounding.ts";
import { laptopConsentVersion } from "../_shared/laptop-consent.ts";
import { signRagRequest } from "../_shared/rag-signature.ts";
import { workspaceOrigins } from "./origins.ts";
import { RequestError, structuredAnswer, validateKey } from "./providers.ts";
import { createClient } from "npm:@supabase/supabase-js@2.120.1";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const allowedOrigins = workspaceOrigins(Deno.env.get("WADE_ALLOWED_ORIGINS"));
const bucket = db.storage.from("wade-pdfs");

function value<T>(response: { data: T; error: { code?: string; message?: string } | null }): T {
  if (response.error) {
    const { code, message } = response.error;
    if (code && /^PT[45]\d\d$/.test(code)) throw new RequestError(Number(code.slice(2)), message?.replaceAll("Subject", "Vault").replaceAll("subject", "vault") ?? "Request failed.");
    if (code === "23505") throw new RequestError(409, "That name is already in use.");
    if (code === "22P02" || code === "23514" || code === "23502") throw new RequestError(400, "One or more values are invalid.");
    throw new RequestError(500, "WADE could not complete this request.");
  }
  return response.data;
}

const write = async (actor: string, action: string, payload: Record<string, unknown>) =>
  value(await db.rpc("wade_write", { actor, action, payload }));

const key = async (actor: string, funding: "personal" | "shared", operation: string, newKey?: string, newModel?: string) =>
  value(await db.rpc("wade_key", { actor, funding, operation, new_key: newKey, new_model: newModel })) as { key: string; model: string } | null;

function text(input: unknown, max: number, label: string) {
  if (typeof input !== "string" || !input.trim() || input.trim().length > max) {
    throw new RequestError(400, `Enter a valid ${label}.`);
  }
  return input.trim();
}

function uuid(input: unknown) {
  if (typeof input !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input)) {
    throw new RequestError(400, "Invalid workspace record.");
  }
  return input;
}

async function boundedBody(request: Request, limit: number) {
  const reader = request.body?.getReader();
  if (!reader) throw new RequestError(400, "Request body missing.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    length += part.value.byteLength;
    if (length > limit) {
      await reader.cancel();
      throw new RequestError(413, "This request exceeds the size limit.");
    }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}

const objectPath = (user: string, id: string) => `${user}/${id}.pdf`;
async function generate(apiKey: string, model: string, question: string, candidates: Candidate[]) {
  const result = await structuredAnswer(apiKey, model, groundingInstructions,
    JSON.stringify({ question, excerpts: candidates.map(({ id, body }) => ({ id, body })) }));
  return { answer: groundAnswer(result.data, candidates), model: result.model };
}

async function ragEnabled() {
  return Boolean(value(await db.from("wade_settings").select("rag_enabled").eq("id", true).single())?.rag_enabled);
}

async function hybridAnswer(input: { actor: string; subjectId: string; question: string; funding: string; model: string }) {
  const endpoint = Deno.env.get("WADE_RAG_API_URL");
  const secret = Deno.env.get("WADE_RAG_SIGNING_KEY");
  if (!endpoint || !secret || secret.length < 32) throw new RequestError(503, "Hybrid retrieval is unavailable.");
  const body = JSON.stringify(input);
  const response = await fetch(new URL("/internal/ask", endpoint), {
    method: "POST",
    headers: { ...await signRagRequest(secret, body), "Content-Type": "application/json" },
    body,
    redirect: "error",
    signal: AbortSignal.timeout(29_000),
  }).catch(() => null);
  const result = await response?.json().catch(() => null);
  if (!response?.ok) {
    if (response && [400, 403, 404, 409, 422, 429, 502, 503, 504].includes(response.status) && typeof result?.error === "string") {
      throw new RequestError(response.status, result.error);
    }
    throw new RequestError(503, "Hybrid retrieval is unavailable. Try again.");
  }
  if (!result?.answer || typeof result.model !== "string") throw new RequestError(502, "WADE returned an incomplete answer.");
  return result as { answer: unknown; model: string };
}

async function cleanup() {
  const stale = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  value(await db.from("wade_files").delete().eq("status", "Uploading").lt("created_at", stale));
  const rows = value(await db.from("wade_object_cleanup").select("object_key").order("queued_at").limit(20)) ?? [];
  if (!rows.length) return;
  const keys = rows.map((row) => row.object_key);
  const { error } = await bucket.remove(keys);
  if (!error) value(await db.from("wade_object_cleanup").delete().in("object_key", keys));
}

async function snapshot(actor: string, email: string, isAdmin: boolean) {
  const [settings, subjects, files, chats, connections, preferences] = (await Promise.all([
    db.from("wade_settings").select("*").eq("id", true).single(),
    db.from("wade_subjects").select("id,name,description").eq("user_id", actor).order("name"),
    db.from("wade_files").select("id,subject_id,name,bytes,pages,status,error").eq("user_id", actor).order("created_at", { ascending: false }),
    db.from("wade_chats").select("id,subject_id,title,updated_at,saved").eq("user_id", actor).order("updated_at", { ascending: false }),
    db.from("wade_connections").select("scope,model,ending").in("scope", [actor, "shared"]),
    db.from("wade_preferences").select("theme").eq("user_id", actor).maybeSingle(),
  ])).map(value);
  const personal = connections.find((row: { scope: string }) => row.scope === actor);
  const shared = connections.find((row: { scope: string }) => row.scope === "shared");
  return {
    email, isAdmin, subjects, serverIndex: settings.rag_enabled === true, theme: preferences?.theme ?? "light",
    limits: { subjects: settings.subjects, files: settings.files, fileBytes: settings.file_mb * 1048576, chats: 50 },
    policy: { revision: settings.revision, accountDaily: settings.account_daily, globalDaily: settings.global_daily,
      open: settings.shared_open, model: shared && (isAdmin || settings.shared_open) ? shared.model : null,
      ending: isAdmin ? shared?.ending ?? null : null },
    personal: personal ? { model: personal.model, ending: personal.ending } : null,
    materials: files.map((row: Record<string, unknown>) => ({
      id: row.id, subjectId: row.subject_id, name: row.name, size: row.bytes, pages: row.pages, status: row.status, error: row.error,
    })),
    conversations: chats.map((row: Record<string, unknown>) => ({
      id: row.id, subjectId: row.subject_id, title: row.title, date: row.updated_at, saved: row.saved, turns: [],
    })),
  };
}

async function getChat(actor: string, id: string) {
  const chat = value(await db.from("wade_chats").select("id,subject_id,title,updated_at,saved").eq("user_id", actor).eq("id", id).maybeSingle());
  if (!chat) throw new RequestError(404, "Conversation unavailable.");
  const rows = value(await db.from("wade_turns").select("id,question,model,funding,answer,flagged").eq("chat_id", id).order("created_at")) ?? [];
  const files = value(await db.from("wade_files").select("id").eq("user_id", actor).eq("subject_id", chat.subject_id)) ?? [];
  const available = new Set(files.map((file) => file.id));
  return { id, subjectId: chat.subject_id, title: chat.title, date: chat.updated_at, saved: chat.saved,
    turns: rows.map(({ model, answer, ...row }) => ({ ...row, modelId: model,
      answer: { ...answer, sources: answer.sources.map((source: { materialId: string }) =>
        available.has(source.materialId) ? source : { ...source, excerpt: "", context: "" }) },
    })) };
}

async function laptopAcknowledgement(actor: string, record: boolean, version: unknown) {
  const acknowledgements = db.from("wade_laptop_acknowledgements");
  if (record) {
    if (version !== laptopConsentVersion) {
      throw new RequestError(409, "The laptop inference acknowledgement has changed. Refresh and review it again.");
    }
    value(await acknowledgements.upsert({ user_id: actor, version }, {
      onConflict: "user_id,version", ignoreDuplicates: true,
    }));
  }
  const acknowledgement = value(await acknowledgements.select("acknowledged_at")
    .eq("user_id", actor).eq("version", laptopConsentVersion).maybeSingle());
  return { version: laptopConsentVersion, acknowledgedAt: acknowledgement?.acknowledged_at ?? null };
}

async function ask(actor: string, payload: Record<string, unknown>) {
  const subject = uuid(payload.subjectId);
  const chatId = payload.chatId ? uuid(payload.chatId) : null;
  const question = text(payload.question, 2000, "question");
  const funding = payload.funding;
  if (funding !== "personal" && funding !== "shared") throw new RequestError(400, "Choose a funding source.");
  const requested = text(payload.model, 70, "model");
  if (chatId) {
    const chat = await getChat(actor, chatId);
    if (chat.subjectId !== subject) throw new RequestError(400, "Conversation vault does not match.");
    if (chat.turns.length >= 40) throw new RequestError(409, "Start a new conversation to continue.");
  } else {
    const count = await db.from("wade_chats").select("id", { count: "exact", head: true }).eq("user_id", actor);
    value(count);
    if ((count.count ?? 0) >= 50) throw new RequestError(409, "Delete a conversation before starting another.");
    const exists = value(await db.from("wade_subjects").select("id").eq("id", subject).eq("user_id", actor).maybeSingle());
    if (!exists) throw new RequestError(404, "Vault unavailable.");
  }
  const { answer, model } = await ragEnabled()
    ? await hybridAnswer({ actor, subjectId: subject, question, funding, model: requested })
    : await keywordAnswer(actor, subject, question, funding, requested);
  const result = await write(actor, "save_turn", { chatId, subjectId: subject, question, model, funding, answer });
  return { ...result, conversation: await getChat(actor, result.chatId) };
}

async function keywordAnswer(actor: string, subject: string, question: string, funding: "personal" | "shared", requested: string) {
  let candidates = value(await db.rpc("wade_retrieve", { actor, subject, question })) as Candidate[];
  if (!candidates.length) {
    const terms = keywordAlternatives(question);
    if (terms) candidates = value(await db.rpc("wade_retrieve", { actor, subject, question: terms })) as Candidate[];
  }
  // Resolve and reserve the exact requested funding source, never substitute another key.
  const credential = await key(actor, funding, "read");
  if (!credential || credential.model !== requested) throw new RequestError(409, "The selected connection is unavailable or has changed.");
  if (funding === "shared" && !candidates.length) {
    const settings = value(await db.from("wade_settings").select("shared_open").eq("id", true).single());
    if (!settings?.shared_open) throw new RequestError(403, "Shared model access is closed.");
  }
  if (candidates.length) {
    const reservation = await write(actor, "reserve_model", { funding, model: requested });
    const generated = await generate(credential.key, requested, question, candidates);
    value(await db.from("wade_requests").update({ served_model: generated.model }).eq("id", reservation.id).eq("user_id", actor));
    return generated;
  }
  return { answer: missingAnswer, model: "No model called" };
}

const mutations = new Set(["subject_create", "subject_delete", "file_delete", "file_index", "file_failed", "workspace_clear"]);

async function invoke(req: Request, actor: string, email: string) {
  const url = new URL(req.url);
  if (url.searchParams.get("upload") === "1") {
    const subjectId = uuid(url.searchParams.get("subject"));
    const name = text(url.searchParams.get("name"), 250, "file name");
    if (!/\.pdf$/i.test(name)) throw new RequestError(400, "Choose a PDF file.");
    const replacementId = url.searchParams.get("replacement");
    if (replacementId) uuid(replacementId);
    const cfg = value(await db.from("wade_settings").select("file_mb,rag_enabled").eq("id", true).single());
    if (!cfg) throw new RequestError(503, "Workspace limits are unavailable.");
    const bytes = await boundedBody(req, cfg.file_mb * 1048576);
    if (new TextDecoder().decode(bytes.subarray(0, 1024)).indexOf("%PDF-") < 0) throw new RequestError(400, "The file is not a valid PDF.");
    const { id } = await write(actor, "file_reserve", { subjectId, name, size: bytes.length, replacementId });
    try {
      value(await bucket.upload(objectPath(actor, id), bytes, { contentType: "application/pdf" }));
      await write(actor, "file_uploaded", { id });
      return { id, serverIndex: cfg.rag_enabled === true };
    } catch (error) {
      await write(actor, "file_delete", { id });
      throw error;
    } finally {
      EdgeRuntime.waitUntil(cleanup().catch(() => {}));
    }
  }

  let payload: Record<string, unknown>;
  try { payload = JSON.parse(new TextDecoder().decode(await boundedBody(req, 240000))); }
  catch (error) { if (error instanceof RequestError) throw error; throw new RequestError(400, "Invalid request."); }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new RequestError(400, "Invalid request.");
  const action = text(payload.action, 40, "action");

  if (action === "load") return snapshot(actor, email, value(await db.rpc("wade_claim_owner", { actor })));
  if (action === "chat") return getChat(actor, uuid(payload.id));
  if (action === "laptop_ack_status" || action === "laptop_acknowledge") {
    return laptopAcknowledgement(actor, action === "laptop_acknowledge", payload.version);
  }
  if (action === "ask") return ask(actor, payload);
  if (action === "accounts") return value(await db.rpc("wade_account_history", { actor, page_offset: Math.max(0, Number(payload.offset) || 0) }));
  if (action === "limits") return write(actor, action, payload);
  if (action === "file_url") {
    const id = uuid(payload.id);
    const file = value(await db.from("wade_files").select("id").eq("user_id", actor).eq("id", id).neq("status", "Uploading").maybeSingle());
    if (!file) throw new RequestError(404, "PDF unavailable.");
    return value(await bucket.createSignedUrl(objectPath(actor, id), 120));
  }
  if (action === "theme") {
    if (payload.theme !== "light" && payload.theme !== "dark") throw new RequestError(400, "Invalid theme.");
    return value(await db.from("wade_preferences").upsert({ user_id: actor, theme: payload.theme }));
  }
  if (action === "key_save" || action === "key_remove") {
    const funding = payload.funding;
    if (funding !== "personal" && funding !== "shared") throw new RequestError(400, "Invalid funding source.");
    if (funding === "shared" && !value(await db.rpc("wade_claim_owner", { actor }))) throw new RequestError(403, "Administrator access required.");
    if (action === "key_remove") return key(actor, funding, "remove");
    const apiKey = text(payload.key, 400, "API key");
    const { provider, model } = await validateKey(apiKey);
    await key(actor, funding, "save", apiKey, model);
    return { provider, model };
  }
  if (action === "chat_delete" || action === "chat_rename" || action === "chat_save") {
    const id = uuid(payload.id);
    const table = db.from("wade_chats");
    if (action === "chat_delete") return value(await table.delete().eq("id", id).eq("user_id", actor));
    const patch = action === "chat_rename" ? { title: text(payload.title, 100, "title") } : { saved: payload.saved === true };
    return value(await table.update(patch).eq("id", id).eq("user_id", actor));
  }
  if (action === "flag") {
    const chat = await getChat(actor, uuid(payload.chatId));
    return value(await db.from("wade_turns").update({ flagged: payload.flagged === true }).eq("id", uuid(payload.id)).eq("chat_id", chat.id));
  }
  if (["file_index", "file_failed", "file_process"].includes(action)) {
    if (await ragEnabled()) {
      if (action !== "file_failed") value(await db.rpc("wade_retry_index", { actor, file: uuid(payload.id) }));
      return { id: uuid(payload.id) };
    }
    if (action === "file_process") throw new RequestError(409, "Refresh the workspace before processing this PDF.");
  }
  if (mutations.has(action)) {
    const result = await write(actor, action, payload);
    if (action === "workspace_clear") await key(actor, "personal", "remove");
    if (action.endsWith("delete") || action === "workspace_clear" || action === "file_index") EdgeRuntime.waitUntil(cleanup().catch(() => {}));
    return result;
  }
  throw new RequestError(404, "Unknown WADE action.");
}

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store", Vary: "Origin",
    "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS" });
  if (origin && !allowedOrigins.has(origin)) return new Response(null, { status: 403 });
  if (origin) headers.set("Access-Control-Allow-Origin", origin);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return new Response(null, { status: 405, headers });
  try {
    if (new URL(req.url).searchParams.get("embeddings") === "1") {
      if (!req.headers.has("x-wade-signature") || !req.headers.has("x-wade-timestamp")) {
        throw new RequestError(401, "WADE request could not be authenticated.");
      }
      const secret = Deno.env.get("WADE_RAG_SIGNING_KEY");
      if (!secret || secret.length < 32) throw new RequestError(503, "Supabase embeddings are unavailable.");
      const body = new TextDecoder().decode(await boundedBody(req, embeddingRequestLimit));
      return Response.json(await internalEmbeddings(req.headers, body, secret), { headers });
    }
    const token = req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) throw new RequestError(401, "Sign in with Google to continue.");
    const { data, error } = await db.auth.getUser(token);
    if (error || !data.user?.email || data.user.app_metadata.provider !== "google" || !data.user.email_confirmed_at) {
      throw new RequestError(401, "Your Google session has expired or is unavailable.");
    }
    const result = await invoke(req, data.user.id, data.user.email);
    return new Response(JSON.stringify({ data: result }), { headers });
  } catch (error) {
    const known = error instanceof RequestError;
    return new Response(JSON.stringify({ error: known ? error.message : "WADE could not complete this request." }),
      { status: known ? error.status : 500, headers });
  }
});
