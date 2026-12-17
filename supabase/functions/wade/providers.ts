export const modelOptions = {
  OpenAI: ["gpt-4.1-mini", "gpt-4.1-nano", "gpt-4o-mini"],
  Anthropic: ["claude-haiku-4-5"],
  Gemini: ["gemini-3.1-flash-lite"],
  Groq: ["openai/gpt-oss-20b"],
} as const;

export type Provider = keyof typeof modelOptions;

export class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function detectProvider(key: string): Provider {
  if (/^sk-ant-[\w-]+$/.test(key)) return "Anthropic";
  if (/^sk-(?!ant-)[\w-]+$/.test(key)) return "OpenAI";
  if (/^AIza[\w-]+$/.test(key)) return "Gemini";
  if (/^gsk_[\w-]+$/.test(key)) return "Groq";
  throw new RequestError(400, "Enter an API key from OpenAI, Anthropic, Gemini, or Groq.");
}

const answerSchema = {
  type: "object",
  additionalProperties: false,
  required: ["status", "answer", "citations"],
  properties: {
    status: { type: "string", enum: ["supported", "partial", "conflict", "insufficient"] },
    answer: { type: "string" },
    citations: { type: "array", items: { type: "string" } },
  },
};

type ProviderResponse = {
  model?: string;
  modelVersion?: string;
  output?: { content?: { type: string; text?: string }[] }[];
  content?: { type: string; name?: string; input?: unknown }[];
  candidates?: { content?: { parts?: { text?: string }[] } }[];
  choices?: { message?: { content?: string } }[];
};

export async function structuredAnswer(
  key: string, model: string, instructions: string, input: string, maxTokens = 1024,
  transport: typeof fetch = fetch,
) {
  const provider = detectProvider(key);
  const legacyGroqModel = provider === "Groq" && ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"].includes(model);
  if (!(modelOptions[provider] as readonly string[]).includes(model) && !legacyGroqModel) {
    throw new RequestError(409, "This model is unavailable for the selected connection. Save your key again to select a supported model.");
  }
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const bearer = { Authorization: `Bearer ${key}` };
  let endpoint: string;
  let body: Record<string, unknown>;
  switch (provider) {
    case "OpenAI":
      endpoint = "https://api.openai.com/v1/responses";
      Object.assign(headers, bearer);
      body = { model, instructions, input, store: false, max_output_tokens: maxTokens,
        text: { format: { type: "json_schema", name: "grounded_answer", strict: true, schema: answerSchema } } };
      break;
    case "Anthropic":
      endpoint = "https://api.anthropic.com/v1/messages";
      Object.assign(headers, { "x-api-key": key, "anthropic-version": "2023-06-01" });
      body = { model, system: instructions, messages: [{ role: "user", content: input }], max_tokens: maxTokens,
        tools: [{ name: "grounded_answer", description: "Return the answer and supporting citations.", input_schema: answerSchema }],
        tool_choice: { type: "tool", name: "grounded_answer" } };
      break;
    case "Gemini":
      endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      Object.assign(headers, { "x-goog-api-key": key });
      body = {
        systemInstruction: { parts: [{ text: instructions }] }, contents: [{ role: "user", parts: [{ text: input }] }],
        generationConfig: { responseMimeType: "application/json", responseJsonSchema: answerSchema,
          maxOutputTokens: maxTokens, thinkingConfig: { thinkingLevel: "MINIMAL" } },
      };
      break;
    case "Groq":
      endpoint = "https://api.groq.com/openai/v1/chat/completions";
      Object.assign(headers, bearer);
      body = { model, max_completion_tokens: maxTokens,
        ...(legacyGroqModel ? { response_format: { type: "json_object" } } : { reasoning_effort: "low",
          response_format: { type: "json_schema", json_schema: { name: "grounded_answer", strict: true, schema: answerSchema } } }),
        messages: [{ role: "system", content: `${instructions} Return a JSON object matching this schema: ${JSON.stringify(answerSchema)}` },
          { role: "user", content: input }] };
      break;
  }
  let response: Response;
  try {
    response = await transport(endpoint, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(35_000) });
  } catch {
    throw new RequestError(504, `${provider} did not respond in time. Try again.`);
  }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new RequestError(422, `${provider} rejected this key or model.`);
    if (response.status === 404) throw new RequestError(404, `The selected ${provider} model is unavailable.`);
    if (response.status === 429) throw new RequestError(429, `${provider} rate or account limits prevented this request.`);
    throw new RequestError(502, `${provider} could not complete this request.`);
  }
  try {
    const result: ProviderResponse = await response.json();
    const output = provider === "OpenAI"
      ? result.output?.flatMap(item => item.content ?? []).find(part => part.type === "output_text")?.text
      : provider === "Anthropic"
        ? result.content?.find(part => part.type === "tool_use" && part.name === "grounded_answer")?.input
        : provider === "Gemini"
          ? result.candidates?.[0]?.content?.parts?.map(part => part.text ?? "").join("")
          : result.choices?.[0]?.message?.content;
    const data = typeof output === "string" ? JSON.parse(output) : output;
    if (!data || typeof data.answer !== "string" || (data.status !== "insufficient" && !data.answer.trim()) ||
      !Array.isArray(data.citations) ||
      !data.citations.every((citation: unknown) => typeof citation === "string") ||
      !["supported", "partial", "conflict", "insufficient"].includes(data.status)) throw new Error("Invalid response");
    return { data: data as { status: string; answer: string; citations: string[] }, model: result.model ?? result.modelVersion ?? model };
  } catch {
    throw new RequestError(502, `${provider} returned an incomplete or unreadable answer.`);
  }
}

export async function validateKey(key: string, transport: typeof fetch = fetch) {
  const provider = detectProvider(key);
  const candidates = modelOptions[provider];
  for (const [index, model] of candidates.entries()) {
    try {
      await structuredAnswer(key, model, 'Return an insufficient answer with text "OK" and no citations.', "Connection validation.", 384, transport);
      return { provider, model };
    } catch (error) {
      if (!(error instanceof RequestError) || error.status !== 404 || index === candidates.length - 1) throw error;
    }
  }
  throw new RequestError(422, `No supported ${provider} model is available for this key.`);
}
