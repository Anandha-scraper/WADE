import { z } from "zod";
import { keywordAlternatives, type Candidate } from "../../supabase/functions/_shared/grounding.ts";
import { RequestError } from "../../supabase/functions/wade/providers.ts";

type Verdict = "supported" | "insufficient" | "contradictory";
type Passage = { id: string; text: string };
type ModelCall<T> = (question: string, passages: Passage[], signal?: AbortSignal) => Promise<T>;
type GateInput = {
  question: string;
  candidates: Candidate[];
  checkAccess: () => Promise<void>;
  retrieve: (question: string) => Promise<Candidate[]>;
};

export type CorrectiveGate = {
  assess: (input: GateInput) => Promise<Candidate[]>;
  signal?: AbortSignal;
};

const rerankResponse = z.object({ version: z.literal(1), passage_ids: z.array(z.string()).min(1).max(7) });

export function bridgeReranker(endpoint: URL, token: string, transport: typeof fetch = fetch) {
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || !/^[A-Za-z0-9_-]{43,128}$/.test(token)) {
    throw new Error("Invalid local model bridge configuration.");
  }
  const url = new URL("/v1/rerank", endpoint.origin);
  return async (question: string, passages: Passage[], caller?: AbortSignal) => {
    const deadline = AbortSignal.timeout(3500);
    const signal = caller ? AbortSignal.any([deadline, caller]) : deadline;
    let response: Response;
    try {
      signal.throwIfAborted();
      response = await transport(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ version: 1, question, passages, timeout_ms: 3000 }),
        redirect: "error", signal,
      });
    } catch {
      throw signal.aborted
        ? new RequestError(504, "Local model service timed out. Try again.")
        : new RequestError(503, "Local model service is offline. Try again.");
    }
    if (response.status === 429 || response.status === 504) {
      await response.body?.cancel();
      throw new RequestError(response.status, response.status === 429
        ? "Local model service is busy. Try again."
        : "Local model service timed out. Try again.");
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new RequestError(503, "Local model service is unavailable. Try again.");
    }
    const parsed = rerankResponse.safeParse(await response.json().catch(() => null));
    if (signal.aborted) throw new RequestError(504, "Local model service timed out. Try again.");
    if (!parsed.success) throw new RequestError(503, "Local model service returned an invalid response. Try again.");
    return parsed.data.passage_ids;
  };
}

export function correctiveGate(
  rerank: ModelCall<string[]>,
  verify: ModelCall<Verdict>,
  signal?: AbortSignal,
): CorrectiveGate {
  const passages = (candidates: Candidate[]) => candidates.map(({ id, body }) => ({ id, text: body }));

  return {
    signal,
    async assess({ question, candidates, checkAccess, retrieve }) {
      const condensed = question.replace(/^(?:which of the following|please identify|please state)\b/i, "").trim();
      const rewrites = [...new Set([condensed, keywordAlternatives(condensed)])]
        .filter((value) => value && value.toLowerCase() !== question.toLowerCase()).slice(0, 2);
      let pool = candidates.slice(0, 20);
      for (const rewrite of [null, ...rewrites]) {
        if (rewrite) {
          await checkAccess();
          pool = [...pool, ...(await retrieve(rewrite)).slice(0, 20)];
        }
        const allowed = new Map<string, Candidate>();
        for (const candidate of pool) if (!allowed.has(candidate.id)) allowed.set(candidate.id, candidate);
        if (allowed.size === 0) continue;

        await checkAccess();
        const ranked = await rerank(question, passages([...allowed.values()]), signal);
        if (!ranked.length || ranked.length > 7 || new Set(ranked).size !== ranked.length || ranked.some((id) => !allowed.has(id))) {
          throw new RequestError(503, "Local model service returned invalid rankings. Try again.");
        }
        pool = ranked.map((id) => allowed.get(id)!);
        await checkAccess();
        const verdict = await verify(question, passages(pool), signal);
        if (verdict === "supported") return pool;
        if (verdict !== "insufficient" && verdict !== "contradictory") {
          throw new RequestError(503, "Evidence verification is unavailable. Try again.");
        }
      }
      return [];
    },
  };
}
