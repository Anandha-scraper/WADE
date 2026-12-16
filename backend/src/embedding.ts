import {
  embeddingSignatureBody,
  embeddingVersion,
  isEmbeddingVector,
} from "../../supabase/functions/_shared/embedding-contract.ts";
import { signRagRequest } from "../../supabase/functions/_shared/rag-signature.ts";
import { RequestError } from "../../supabase/functions/wade/providers.ts";

export function supabaseEmbedding(url: string, signingKey: string, transport: typeof fetch = fetch) {
  const endpoint = new URL("/functions/v1/wade?embeddings=1", url);
  return async (texts: string[], timeout = 8000): Promise<number[][]> => {
    const body = JSON.stringify({ texts });
    const response = await transport(endpoint, {
      method: "POST",
      headers: { ...await signRagRequest(signingKey, embeddingSignatureBody(body)), "Content-Type": "application/json" },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(timeout),
    }).catch(() => null);
    if (!response?.ok) throw new RequestError(503, "Supabase embeddings are temporarily unavailable.");
    const result = await response.json().catch(() => null);
    const vectors = result?.embeddings;
    if (result?.model !== embeddingVersion || !Array.isArray(vectors) ||
      vectors.length !== texts.length || !vectors.every(isEmbeddingVector)) {
      throw new RequestError(503, "Supabase returned an invalid embedding result.");
    }
    return vectors;
  };
}

export type Embed = ReturnType<typeof supabaseEmbedding>;
