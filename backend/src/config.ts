import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { z } from "zod";

const schema = z.object({
  supabaseServiceKey: z.string().min(1),
  embeddingKey: z.string().min(1),
  requestSigningKey: z.string().min(32),
});
export type RuntimeSecrets = z.infer<typeof schema>;

let cache: { value: RuntimeSecrets; expires: number } | undefined;

export async function runtimeSecrets() {
  if (cache && cache.expires > Date.now()) return cache.value;
  const arn = process.env.WADE_SECRET_ARN;
  const input = arn
    ? JSON.parse((await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: arn }),
      { abortSignal: AbortSignal.timeout(3000) })).SecretString ?? "{}")
    : {
      supabaseServiceKey: process.env.WADE_SUPABASE_SERVICE_KEY,
      embeddingKey: process.env.WADE_EMBEDDING_KEY,
      requestSigningKey: process.env.WADE_RAG_SIGNING_KEY,
    };
  const result = schema.safeParse(input);
  if (!result.success) throw new Error("WADE runtime secrets are incomplete.");
  cache = { value: result.data, expires: Date.now() + 5 * 60_000 };
  return result.data;
}
