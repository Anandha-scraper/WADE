import { createClient } from "@supabase/supabase-js";
import { RequestError } from "../../supabase/functions/wade/providers.ts";
import { keywordAlternatives, type Candidate } from "../../supabase/functions/_shared/grounding.ts";

export type IndexJob = { file_id: string; user_id: string; bytes: number; lease: string; attempts: number };
export type Passage = { page: number; body: string; embedding: number[] };
export type Funding = "personal" | "shared";

function value<T>(response: { data: T; error: { code?: string; message?: string } | null }): T {
  if (response.error) {
    const { code, message } = response.error;
    if (code && /^PT[45]\d\d$/.test(code)) throw new RequestError(Number(code.slice(2)), message || "WADE could not complete this request.");
    throw new RequestError(503, "The WADE database is unavailable.");
  }
  return response.data;
}

export function database(url: string, key: string, deadline?: AbortSignal) {
  const db = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => fetch(input, {
      ...init,
      signal: AbortSignal.any([AbortSignal.timeout(4500), ...[deadline, init?.signal].filter((signal) => signal != null)]),
    }) },
  });
  const bucket = db.storage.from("wade-pdfs");

  return {
    async settings() {
      const settings = value(await db.from("wade_settings").select("rag_enabled,shared_open").eq("id", true).single());
      if (!settings) throw new RequestError(503, "The WADE database is unavailable.");
      return settings;
    },
    async ownsVault(actor: string, subject: string) {
      return Boolean(value(await db.from("wade_subjects").select("id").eq("user_id", actor).eq("id", subject).maybeSingle()));
    },
    async hasLaptopAcknowledgement(actor: string, version: string) {
      return Boolean(value(await db.from("wade_laptop_acknowledgements").select("version")
        .eq("user_id", actor).eq("version", version).maybeSingle()));
    },
    async evidenceIndex(actor: string, subject: string) {
      return value(await db.from("wade_files").select("rag_model").eq("user_id", actor).eq("subject_id", subject)
        .eq("status", "Ready").order("rag_model", { ascending: false, nullsFirst: false }).limit(1).maybeSingle());
    },
    async reserveEmbedding(actor: string, bytes: number) {
      value(await db.rpc("wade_reserve_embedding", { actor, bytes }));
    },
    async retrieve(actor: string, subject: string, question: string, queryEmbedding: number[] | null) {
      return value(await db.rpc("wade_retrieve_hybrid", {
        actor, subject, question, query_embedding: queryEmbedding, fallback_question: keywordAlternatives(question),
      })) as Candidate[];
    },
    async credential(actor: string, funding: Funding, requested: string) {
      const credential = value(await db.rpc("wade_key", { actor, funding, operation: "read" })) as
        { key: string; model: string } | null;
      if (!credential || credential.model !== requested) {
        throw new RequestError(409, "The selected connection is unavailable or has changed.");
      }
      return credential;
    },
    async reserveGeneration(actor: string, funding: Funding, model: string) {
      const reservation = value(await db.rpc("wade_write", { actor, action: "reserve_model", payload: { funding, model } })) as { id: string };
      return reservation.id;
    },
    async recordGeneration(actor: string, id: string, model: string) {
      value(await db.from("wade_requests").update({ served_model: model }).eq("id", id).eq("user_id", actor));
    },
    async claim() {
      const rows = value(await db.rpc("wade_claim_index")) as IndexJob[];
      return rows[0];
    },
    async document(job: IndexJob) {
      const result = value(await bucket.download(`${job.user_id}/${job.file_id}.pdf`));
      if (!result || result.size !== job.bytes) throw new RequestError(400, "The stored PDF did not match the upload.");
      return new Uint8Array(await result.arrayBuffer());
    },
    async finish(job: IndexJob, pages: number, passages: Passage[], failure?: string, retry = true, quotaWait = false) {
      return value(await db.rpc("wade_finish_index", {
        file: job.file_id, claim: job.lease, page_count: pages, passages, failure, retry, quota_wait: quotaWait,
      })) as boolean;
    },
    async cleanupDocuments() {
      const rows = value(await db.from("wade_object_cleanup").select("object_key").order("queued_at").limit(20)) ?? [];
      const ids = rows.map((row) => row.object_key);
      if (ids.length === 0) return;
      value(await bucket.remove(ids));
      value(await db.from("wade_object_cleanup").delete().in("object_key", ids));
    },
  };
}

export type Database = ReturnType<typeof database>;
