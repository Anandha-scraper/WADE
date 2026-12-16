export const embeddingModel = "gte-small";
export const embeddingDimensions = 384;
export const embeddingVersion = `${embeddingModel}:${embeddingDimensions}`;
export const embeddingBatchSize = 8;
export const embeddingTextLimit = 2000;
export const embeddingRequestLimit =
  embeddingBatchSize * embeddingTextLimit * 6 + 128;

export function embeddingSignatureBody(body: string) {
  return `wade-embedding:${body}`;
}

export function isEmbeddingVector(value: unknown): value is number[] {
  return Array.isArray(value) && value.length === embeddingDimensions &&
    value.every((item) => typeof item === "number" && Number.isFinite(item)) &&
    value.some((item) => item !== 0);
}
