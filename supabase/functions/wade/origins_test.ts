import { workspaceOrigins } from "./origins.ts";

function assertAllowed(
  origins: Set<string>,
  origin: string,
  expected: boolean,
) {
  if (origins.has(origin) !== expected) {
    throw new Error(
      `Expected ${origin} to be ${expected ? "allowed" : "rejected"}`,
    );
  }
}

Deno.test("keeps production and local origins while adding exact configured HTTPS origins", () => {
  const origins = workspaceOrigins(
    " https://wade-staging.web.app , https://review.example.com/ ",
  );
  for (
    const origin of [
      "https://wade-rag.web.app",
      "https://wade-rag.firebaseapp.com",
      "http://localhost:3000",
      "http://127.0.0.1:3000",
      "https://wade-staging.web.app",
      "https://review.example.com",
    ]
  ) assertAllowed(origins, origin, true);
  assertAllowed(
    origins,
    "https://wade-staging.web.app.attacker.example",
    false,
  );
  assertAllowed(workspaceOrigins(), "https://wade-staging.web.app", false);
});

Deno.test("does not treat wildcards or URLs with paths, credentials, or queries as origins", () => {
  const origins = workspaceOrigins([
    "*",
    "null",
    "https://*.web.app",
    "http://review.example.com",
    "https://example.com/path",
    "https://query.example.com?preview=1",
    "https://fragment.example.com#review",
    "https://user:pass@auth.example.com",
  ].join(","));
  for (
    const origin of [
      "*",
      "null",
      "https://*.web.app",
      "https://anything.web.app",
      "http://review.example.com",
      "https://example.com",
      "https://query.example.com",
      "https://fragment.example.com",
      "https://auth.example.com",
    ]
  ) assertAllowed(origins, origin, false);
});
