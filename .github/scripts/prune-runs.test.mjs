import assert from "node:assert/strict";
import test from "node:test";
import { obsoleteRuns, prune } from "./prune-runs.mjs";

test("keeps the current, active, and newer runs; removes older completed runs", () => {
  const current = { id: 4, run_number: 4 };
  const runs = [
    { id: 1, run_number: 1, status: "completed", conclusion: "success" },
    { id: 2, run_number: 2, status: "completed", conclusion: "failure" },
    { id: 3, run_number: 3, status: "in_progress" },
    { id: 4, run_number: 4, status: "in_progress" },
    { id: 5, run_number: 5, status: "completed" },
  ];
  assert.deepEqual(obsoleteRuns(runs, current).map((r) => r.id), [1, 2]);
});

test("cleanup checks its deployment workflow and deletes only eligible runs", async () => {
  const calls = [];
  const current = { id: 4, run_number: 4, workflow_id: 9, event: "push", head_branch: "deploy-backend", path: ".github/workflows/deploy-backend.yml" };
  const api = async (path, method = "GET") => {
    calls.push([path, method]);
    if (path === "/actions/runs/4") return current;
    if (path.startsWith("/actions/workflows/9/runs")) return { workflow_runs: [{ id: 2, run_number: 2, status: "completed" }, current] };
  };
  await prune(api, 4, "backend");
  assert.ok(calls.some(([path, method]) => path === "/actions/runs/2" && method === "DELETE"));
  await assert.rejects(prune(api, 4, "frontend"), /different workflow/);
});
