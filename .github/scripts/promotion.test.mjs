import assert from "node:assert/strict";
import test from "node:test";
import { relevantPath } from "./promotion.mjs";

test("frontend release paths cover static export and hosting configuration", () => {
  for (const path of ["src/app/page.tsx", "public/brand/wade-logo.svg", "package-lock.json", "firebase.json",
    ".firebaserc", ".github/workflows/deploy-frontend.yml", ".github/scripts/release-frontend.sh"]) {
    assert.equal(relevantPath("frontend", path), true, path);
    assert.equal(relevantPath("backend", path), false, path);
  }
});

test("backend release paths cover Lambda, infrastructure, and Supabase changes", () => {
  for (const path of ["backend/package-lock.json", "infra/backend.yml", "supabase/migrations/removed.sql",
    "supabase/functions/_shared/grounding.ts", ".github/workflows/deploy-backend.yml", ".github/scripts/release-backend.sh"]) {
    assert.equal(relevantPath("backend", path), true, path);
    assert.equal(relevantPath("frontend", path), false, path);
  }
});

test("promotion logic is shared and documentation alone requires no deployment", () => {
  for (const component of ["frontend", "backend"]) {
    assert.equal(relevantPath(component, ".github/scripts/promotion.mjs"), true);
    assert.equal(relevantPath(component, "README.md"), false);
  }
});
