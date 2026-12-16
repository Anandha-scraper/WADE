import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const workflow = {
  frontend: "deploy-frontend",
  backend: "deploy-backend",
};

export function relevantPath(component, path) {
  if (path === ".github/scripts/promotion.mjs" || path === ".github/workflows/" + workflow[component] + ".yml") return true;
  if (component === "backend") {
    return /^(backend|infra|supabase)\//.test(path) || path === ".github/scripts/release-backend.sh";
  }
  return /^(src|public)\//.test(path) ||
    ["package.json", "package-lock.json", "tsconfig.json", "next.config.ts", "eslint.config.mjs", "firebase.json",
      ".firebaserc", ".github/scripts/release-frontend.sh"].includes(path);
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const head = (ref) => git("rev-parse", ref).trim();
const pathsBetween = (from, to, component) => git("diff", "--name-only", "-z", "--no-renames", from, to)
  .split("\0").filter((path) => relevantPath(component, path));

function output(key, value) {
  appendFileSync(process.env.GITHUB_OUTPUT, key + "=" + value + "\n");
}

async function api(path, method = "GET", body) {
  const response = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.GH_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`GitHub ${method} ${path} returned ${response.status}.`);
  return response.status === 204 ? undefined : response.json();
}

async function reconcile(component) {
  const branch = workflow[component];
  const bot = process.env.WADE_PROMOTION_BOT;
  if (!bot) throw new Error("The GitHub App bot login was not configured.");
  const owner = process.env.GITHUB_REPOSITORY_OWNER;
  const deploymentRef = `refs/remotes/origin/${branch}`;
  git("fetch", "--prune", "origin", "+refs/heads/*:refs/remotes/origin/*");
  if (!git("for-each-ref", "--format=%(refname)", deploymentRef).trim()) {
    console.info(`Create ${branch} from the reviewed baseline before reconciling its first promotion.`);
    return;
  }

  const source = head("refs/remotes/origin/main");
  const base = head(deploymentRef);
  const paths = pathsBetween(base, source, component);
  const list = await api(`/pulls?state=open&head=${encodeURIComponent(owner + ":main")}&base=${branch}`);
  const existing = list.find((pr) => pr.head.repo?.full_name === process.env.GITHUB_REPOSITORY);
  if (existing && existing.user.login !== bot) throw new Error(`Promotion PR #${existing.number} belongs to another author.`);
  if (!paths.length) {
    if (existing) await api(`/pulls/${existing.number}`, "PATCH", { state: "closed" });
    console.info(`No pending ${component} changes.`);
    return;
  }

  const other = component === "frontend" ? "backend" : "frontend";
  const otherPaths = pathsBetween(base, source, other);
  const title = `Promote ${component} from main`;
  const lines = paths.slice(0, 100).map((path) => "- " + path.replace(/[\r\n`]/g, " "));
  const body = [
    `Target source commit: \`${source}\`.`,
    `This merge deploys the ${component} only. Review the PR's current head and checks before merging.`,
    otherPaths.length ? "This PR includes changes for both components. Check compatibility with the other live component before merging." : "",
    "### Paths that trigger this deployment",
    ...lines,
    paths.length > 100 ? `And ${paths.length - 100} additional paths.` : "",
  ].filter(Boolean).join("\n");
  if (existing) {
    if (existing.body !== body || existing.title !== title) await api(`/pulls/${existing.number}`, "PATCH", { title, body });
  } else {
    await api("/pulls", "POST", { title, body, head: "main", base: branch });
  }
}

async function gate(component) {
  const branch = workflow[component];
  const sha = process.env.GITHUB_SHA;
  if (process.env.GITHUB_REF !== `refs/heads/${branch}` || !/^[0-9a-f]{40}$/.test(sha ?? "")) {
    throw new Error("Invalid deployment event.");
  }
  const parents = git("rev-list", "--parents", "-n", "1", sha).trim().split(" ");
  if (parents.length !== 3 || !pathsBetween(parents[1], sha, component).length) {
    return output("deploy", "false");
  }

  const pulls = await api(`/commits/${sha}/pulls?per_page=100`);
  const match = pulls.find((pr) => pr.merge_commit_sha === sha && pr.base.ref === branch &&
    pr.head.ref === "main" && pr.head.repo?.full_name === process.env.GITHUB_REPOSITORY);
  if (!match) return output("deploy", "false");

  const pull = await api(`/pulls/${match.number}`);
  const owner = process.env.GITHUB_REPOSITORY_OWNER;
  if (!pull.merged || pull.merged_by?.login !== owner || pull.user.login !== process.env.WADE_PROMOTION_BOT) {
    return output("deploy", "false");
  }
  let ownerReview;
  for (let page = 1; ; page++) {
    const reviews = await api(`/pulls/${match.number}/reviews?per_page=100&page=${page}`);
    for (const review of reviews) {
      if (review.user?.login === owner && ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(review.state)) {
        ownerReview = review;
      }
    }
    if (reviews.length < 100) break;
  }
  const approved = ownerReview?.state === "APPROVED" && ownerReview.commit_id === parents[2];
  output("deploy", approved ? "true" : "false");
  console.info(approved ? `Verified owner approval and merge for PR #${match.number}.` : "The exact source commit needs owner approval.");
}

async function prune(component) {
  const runId = Number(process.env.GITHUB_RUN_ID);
  const current = await api(`/actions/runs/${runId}`);
  const branch = workflow[component];
  if (current.head_branch !== branch || current.event !== "push" || current.path !== `.github/workflows/${branch}.yml`) {
    throw new Error("Cleanup was invoked for a different workflow or branch.");
  }
  let successes = 1;
  let failures = 0;
  const oldRuns = [];
  for (let page = 1; ; page++) {
    const result = await api(`/actions/workflows/${current.workflow_id}/runs?per_page=100&page=${page}`);
    const runs = result.workflow_runs;
    oldRuns.push(...runs.filter((run) => run.head_branch === branch && run.event === "push" &&
      run.id !== runId && run.status === "completed" && run.run_number < current.run_number));
    if (runs.length < 100) break;
  }
  for (const run of oldRuns.sort((a, b) => b.run_number - a.run_number)) {
    if (!["success", "failure", "timed_out"].includes(run.conclusion)) continue;
    const { jobs } = await api(`/actions/runs/${run.id}/jobs?per_page=100`);
    const releaseJob = jobs.find((job) => ["Publish to Firebase Hosting", "Publish AWS and Supabase backend"].includes(job.name));
    const buildJob = jobs.find((job) => ["Check and build", "Build frontend release", "Build backend release"].includes(job.name));
    if (releaseJob?.conclusion === "success") {
      if (++successes <= 2) continue;
    } else if (jobs.some((job) => ["failure", "timed_out"].includes(job.conclusion)) &&
      [releaseJob, buildJob].some((job) => ["failure", "timed_out"].includes(job?.conclusion))) {
      if (++failures <= 3) continue;
    } else {
      continue;
    }
    await api(`/actions/runs/${run.id}`, "DELETE");
    console.info(`Deleted older ${component} deployment run ${run.id}.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [operation, component] = process.argv.slice(2);
  if (!Object.hasOwn(workflow, component)) throw new Error("Unknown deployment component.");
  switch (operation) {
    case "reconcile": await reconcile(component); break;
    case "gate": await gate(component); break;
    case "prune": await prune(component); break;
    default: throw new Error("Unknown deployment operation.");
  }
}
