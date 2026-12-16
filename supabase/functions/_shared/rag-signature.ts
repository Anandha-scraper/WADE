const encoder = new TextEncoder();

function signingKey(secret: string) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function signRagRequest(secret: string, body: string, time = Date.now()) {
  const timestamp = String(time);
  const signature = await crypto.subtle.sign("HMAC", await signingKey(secret), encoder.encode(`${timestamp}.${body}`));
  const hex = Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return { "x-wade-timestamp": timestamp, "x-wade-signature": hex };
}

export async function verifyRagRequest(secret: string, body: string, timestamp?: string, signature?: string, now = Date.now()) {
  if (!timestamp || !/^\d{13}$/.test(timestamp) || Math.abs(now - Number(timestamp)) > 60_000 ||
    !signature || !/^[0-9a-f]{64}$/.test(signature)) return false;
  const bytes = Uint8Array.from(signature.match(/../g)!, (pair) => Number.parseInt(pair, 16));
  return crypto.subtle.verify("HMAC", await signingKey(secret), bytes, encoder.encode(`${timestamp}.${body}`));
}
