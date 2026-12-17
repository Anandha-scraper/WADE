import { detectProvider, RequestError, structuredAnswer, validateKey } from "./providers.ts";

const sample = { status: "insufficient", answer: "OK", citations: [] };
const json = JSON.stringify(sample);

Deno.test("detects and validates each key with only its own provider", async () => {
  const tests = [
    ["sk-project-test", "OpenAI", "api.openai.com", { output: [{ content: [{ type: "output_text", text: json }] }] }],
    ["sk-ant-test", "Anthropic", "api.anthropic.com", { content: [{ type: "tool_use", name: "grounded_answer", input: sample }] }],
    ["AIzaTest123", "Gemini", "generativelanguage.googleapis.com", { candidates: [{ content: { parts: [{ text: json }] } }] }],
    ["gsk_test123", "Groq", "api.groq.com", { choices: [{ message: { content: json } }] }],
  ] as const;
  for (const [key, provider, host, payload] of tests) {
    let calls = 0;
    const transport: typeof fetch = async (input, options) => {
      const url = new URL(String(input));
      if (url.hostname !== host || String(input).includes(key)) throw new Error("Key routed incorrectly");
      if (options?.method !== "POST") throw new Error("Expected inference validation");
      calls++;
      return Response.json(payload);
    };
    const result = await validateKey(key, transport);
    if (calls !== 1 || result.provider !== provider || !result.model) throw new Error("Unexpected provider result");
  }
});

Deno.test("invalid keys and quota errors never fall through to another provider", async () => {
  try { detectProvider("unknown-test"); throw new Error("Unexpected key acceptance"); }
  catch (error) { if (!(error instanceof RequestError) || error.status !== 400) throw error; }
  let calls = 0;
  try {
    await validateKey("sk-ant-test", async () => { calls++; return new Response(null, { status: 429 }); });
    throw new Error("Unexpected validation success");
  } catch (error) {
    if (!(error instanceof RequestError) || error.status !== 429 || calls !== 1) throw error;
  }
});

Deno.test("tries the next approved model only when the first is unavailable", async () => {
  let calls = 0;
  const result = await validateKey("sk-test", async () => {
    calls++;
    return calls === 1 ? new Response(null, { status: 404 }) : Response.json({ output: [{ content: [{ type: "output_text", text: json }] }] });
  });
  if (calls !== 2 || result.model !== "gpt-4.1-nano") throw new Error("Expected approved fallback");
});

Deno.test("accepts an empty Groq answer when the model reports insufficient evidence", async () => {
  const respond = (status: string): typeof fetch => async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ status, answer: "", citations: [] }) } }],
  });
  const result = await structuredAnswer("gsk_test123", "openai/gpt-oss-20b", "", "", 1024, respond("insufficient"));
  if (result.data.status !== "insufficient" || result.data.citations.length !== 0) {
    throw new Error("Expected a valid abstention");
  }

  try {
    await structuredAnswer("gsk_test123", "openai/gpt-oss-20b", "", "", 1024, respond("supported"));
    throw new Error("Unexpected empty supported answer");
  } catch (error) {
    if (!(error instanceof RequestError) || error.status !== 502) throw error;
  }
});
