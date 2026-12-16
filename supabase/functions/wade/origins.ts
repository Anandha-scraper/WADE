const defaultOrigins = [
  "https://wade-rag.web.app",
  "https://wade-rag.firebaseapp.com",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];

export function workspaceOrigins(configured = "") {
  const origins = new Set(defaultOrigins);
  for (const entry of configured.split(",")) {
    const value = entry.trim();
    const url = URL.parse(value);
    if (
      url?.protocol === "https:" && !url.hostname.includes("*") &&
      (value === url.origin || value === `${url.origin}/`)
    ) {
      origins.add(url.origin);
    }
  }
  return origins;
}
