import { RequestError } from "../../supabase/functions/wade/providers.ts";

const dimensions = 512;

export function openAIEmbedding(key: string, transport: typeof fetch = fetch) {
  return async (texts: string[]): Promise<number[][]> => {
    const response = await transport("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "text-embedding-3-small", dimensions, input: texts, encoding_format: "float" }),
      signal: AbortSignal.timeout(6000),
    }).catch(() => null);
    if (!response?.ok) throw new RequestError(503, "The embedding provider is temporarily unavailable.");
    const result = await response.json().catch(() => null);
    const items = result?.data;
    if (!Array.isArray(items) || items.length !== texts.length) {
      throw new RequestError(503, "The embedding provider returned an incomplete result.");
    }

    const vectors = new Map<number, number[]>();
    for (const item of items) {
      const vector = item?.embedding;
      if (!Number.isInteger(item?.index) || item.index < 0 || item.index >= texts.length || vectors.has(item.index) ||
        !Array.isArray(vector) || vector.length !== dimensions ||
        !vector.every((element: unknown) => typeof element === "number" && Number.isFinite(element)) ||
        vector.every((element: number) => element === 0)) {
        throw new RequestError(503, "The embedding provider returned an invalid result.");
      }
      vectors.set(item.index, vector);
    }
    return texts.map((_, index) => vectors.get(index)!);
  };
}

export type Embed = ReturnType<typeof openAIEmbedding>;
