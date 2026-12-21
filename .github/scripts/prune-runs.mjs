import { pathToFileURL } from "node:url";

export function obsoleteRuns(runs, current) {
  return runs.filter((run) => run.id !== current.id && run.status === "completed" && run.run_number < current.run_number);
}

export async function prune(api, runId, component) {
  const current = await api(`/actions/runs/${runId}`);
  if (!['frontend', 'backend'].includes(component) || current.head_branch !== `deploy-${component}` ||
      current.event !== "push" || current.path !== `.github/workflows/deploy-${component}.yml`) {
    throw new Error("Cleanup was invoked for a different workflow or branch.");
  }
  const allRuns = [];
  for (let page = 1; ; page++) {
    const { workflow_runs: runs } = await api(`/actions/workflows/${current.workflow_id}/runs?per_page=100&page=${page}`);
    allRuns.push(...runs);
    if (runs.length < 100) break;
  }
  for (const run of obsoleteRuns(allRuns, current)) {
    await api(`/actions/runs/${run.id}`, "DELETE");
    console.info(`Deleted completed ${component} workflow run ${run.id}.`);
  }
}

async function githubApi(path, method = "GET") {
  const response = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${path}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.GH_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`GitHub ${method} ${path} returned ${response.status}.`);
  return response.status === 204 ? undefined : response.json();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await prune(githubApi, Number(process.env.GITHUB_RUN_ID), process.argv[2]);
}
