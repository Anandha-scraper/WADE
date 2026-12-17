import {
  embeddingBatchSize,
  embeddingModel,
  embeddingSignatureBody,
  embeddingTextLimit,
  embeddingVersion,
  isEmbeddingVector,
} from "../_shared/embedding-contract.ts";
import { verifyRagRequest } from "../_shared/rag-signature.ts";
import { RequestError } from "./providers.ts";

type InferenceSession = {
  run(
    text: string,
    options: { mean_pool: true; normalize: true },
  ): Promise<unknown>;
};

// Supabase provides this API inside its hosted and local Edge Runtime.
declare const Supabase: {
  ai: { Session: new (model: typeof embeddingModel) => InferenceSession };
};
let session: InferenceSession | undefined;

function embedText(text: string) {
  session ??= new Supabase.ai.Session(embeddingModel);
  return session.run(text, { mean_pool: true, normalize: true });
}

export async function internalEmbeddings(
  headers: Headers,
  body: string,
  secret: string,
  embed = embedText,
) {
  if (
    !await verifyRagRequest(
      secret,
      embeddingSignatureBody(body),
      headers.get("x-wade-timestamp") ?? undefined,
      headers.get("x-wade-signature") ?? undefined,
    )
  ) {
    throw new RequestError(401, "WADE request could not be authenticated.");
  }

  let input: unknown;
  try {
    input = JSON.parse(body).texts;
  } catch {
    throw new RequestError(400, "Invalid embedding request.");
  }
  if (
    !Array.isArray(input) || input.length < 1 ||
    input.length > embeddingBatchSize ||
    !input.every((text): text is string =>
      typeof text === "string" && Boolean(text.trim()) &&
      Array.from(text).length <= embeddingTextLimit
    )
  ) {
    throw new RequestError(400, "Invalid embedding request.");
  }

  const embeddings: number[][] = [];
  try {
    for (const text of input) {
      const output = await embed(text);
      const vector = output instanceof Float32Array
        ? Array.from(output)
        : output;
      if (!isEmbeddingVector(vector)) {
        throw new Error("Unexpected embedding shape");
      }
      embeddings.push(vector);
    }
  } catch {
    throw new RequestError(
      503,
      "Supabase embeddings are temporarily unavailable.",
    );
  }
  return { model: embeddingVersion, embeddings };
}
