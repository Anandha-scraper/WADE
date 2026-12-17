# WADE · Warp Augmented Data Engine

WADE uses Google sign-in, private PDF storage, and source-linked answers from supported AI providers. The static frontend runs on Firebase Hosting and calls the Supabase Edge Function for workspace operations.

## Setup

1. Use a Supabase Free project. Link the CLI to it and apply the versioned migration with `supabase db push`.
2. Configure a Google OAuth web client with the Supabase Auth callback `https://<project-ref>.supabase.co/auth/v1/callback`. Enable Google in Supabase Auth, set `https://wade-rag.web.app` as the Site URL, and allow `https://wade-rag.web.app/auth/callback`. For local development also allow `http://localhost:3000/auth/callback`.
3. Deploy the Edge Function with `supabase functions deploy wade`. The function validates each Google session using Supabase Auth. The bucket is private, and the Edge Function grants short-lived URLs only after checking file ownership.
4. Copy `.env.example` to `.env.local` and fill in the project's URL and **publishable** key. Keep service credentials and Google OAuth secrets in their respective service settings.

The migration enrolls the verified Google account `anandhakumarandev@gmail.com` as the first administrator on its first successful workspace load, then consumes the bootstrap entry. The admin can configure a shared provider key and open sharing to all signed-in accounts. Sharing is closed initially. Personal and shared keys are stored separately in Supabase Vault. WADE detects OpenAI, Anthropic, Gemini, and Groq keys and validates a supported model before replacing a connection.

PDFs stay in private storage. The browser extracts selectable text in a worker and uploads page-linked passages to WADE for indexing. If processing is interrupted, reopen the PDF's details and choose **Process PDF**. Scanned PDFs need an external OCR step first.

## Hybrid retrieval

Supabase remains the public workspace API and owns Google sessions, vaults, private storage, chat history, and provider credentials. The optional Lambda checks each signed Edge request and scopes both keyword and vector search to the requested vault. Mastra sends the retrieved passages to the selected generation model and validates the returned IDs against their document and page. The Lambda requests 384-dimensional `gte-small` embeddings from the built-in Supabase Edge inference API over a signed internal endpoint. This uses the project's Edge Function allowance and requires no separate embedding API key. Supabase documents `gte-small` for English text with a 512-token input window. For free-tier answers, configure a Groq Free plan key as the personal or shared connection. WADE uses the selected funding source and returns Groq's quota error when it reaches a limit.

The hybrid migration starts with `wade_settings.rag_enabled` off. When enabled, a scheduled Lambda reads private PDFs from Supabase, runs page-aware extraction, and commits the text and vectors together. The existing document list displays processing, ready, and failed states. Older files remain searchable by keyword during backfill. Embedding usage is tracked before requests are sent, with default limits of 600,000 input bytes per account and 6,000,000 globally per UTC day. The service defers indexing that hits those limits until the next UTC day. Changing the embedding model or dimensions requires a reviewed reindexing migration.

## Local checks

Use Node.js 22.16 or newer, Bash, and a disposable Docker-backed Supabase stack. The fixture test uses local storage, the worker, PostgreSQL retrieval, a signed Lambda request, and fake model responses. To exercise real `gte-small` in the fixture, set `WADE_TEST_GTE_SIGNING_KEY` to the disposable stack's `WADE_RAG_SIGNING_KEY`. Groq remains mocked in this check.

```sh
npm ci
npm run lint
npm run typecheck
npm run build:hosting
npm ci --prefix backend
npm run --prefix backend check
npm run --prefix backend build
node --test .github/scripts/promotion.test.mjs
npx --yes deno@2.9.9 check --no-lock --node-modules-dir=none supabase/functions/wade/index.ts
npx --yes deno@2.9.9 test --no-lock --node-modules-dir=none supabase/functions/wade

npx --yes supabase@3.6.0 start > /dev/null
for suite in supabase/tests/*.sql; do
  docker exec -i supabase_db_wade psql -U postgres -v ON_ERROR_STOP=1 < "$suite" || exit
done
local_status=$(npx --yes supabase@3.6.0 status --output json)
WADE_TEST_SUPABASE_URL="$(jq -er '.API_URL' <<< "$local_status")" \
WADE_TEST_SUPABASE_SERVICE_KEY="$(jq -er '.SERVICE_ROLE_KEY' <<< "$local_status")" npm run --prefix backend test
npx --yes supabase@3.6.0 stop

AWS_DEFAULT_REGION=ap-south-1 pipx run --spec aws-sam-cli==1.175.0 sam validate --lint --template-file infra/backend.yml
```

## GitHub promotion

1. Review and merge the existing deployment-only history into `main`. Create `deploy-backend` at that aligned baseline before merging the backend implementation. Keep both live release switches off during setup.
2. Install a WADE-only GitHub App with **Contents read** and **Pull requests write**. Set `WADE_PROMOTION_CLIENT_ID`, `WADE_PROMOTION_BOT` (the full login including `[bot]`), and the secret `WADE_PROMOTION_APP_KEY`. Set `WADE_PROMOTION_ENABLED=true` to enable reconciliation. A manual run on `main` also reconciles the open PRs.
3. On each deployment branch, require a pull request, one approval with stale approval dismissal, and the corresponding **Frontend promotion check** or **Backend promotion check**. Restrict merge methods to merge commits and disable bypasses, force pushes, and branch deletion. Leave strict branch updates off so the deployment merge commits do not have to flow back into `main`. The deployment gate additionally verifies the repository owner's approval of the exact source commit and the owner's merge.
4. Keep `main` as the source of both promotion PRs. Each workflow compares its component's paths against the deployment branch. A PR can include both components' changes. Review compatibility when that occurs. The deploy jobs use the reviewed merge commit. A failed release can be retried by rerunning its approved workflow or by promoting a reviewed fix or revert.
5. Turn on each release with `WADE_FRONTEND_ENABLED=true` or `WADE_BACKEND_ENABLED=true` after staging. After confirming run cleanup, enable `WADE_PRUNE_ENABLED=true`. Each successful verified release retains the latest two successful and three failed deployment runs for its component.

## Staging and production release

Use an isolated Firebase site, Supabase project, and AWS stack for staging. Verify a Google sign-in, a private upload through **Ready**, and a cited answer against a known PDF. Exercise a failed pre-deploy check, then force a failed post-deploy smoke check with a second staged version on each platform. Confirm the release is restored before enabling the production workflows. For a target with an existing `wade` Edge Function, confirm its source before setting the first rollback baseline SHA.

Manual releases can use an authenticated Supabase CLI session. When `WADE_SUPABASE_DB_URL` is unset, migrations use the named project's CLI connection. For a dedicated staging AWS account that cannot reserve Lambda concurrency, set `WADE_LAMBDA_RESERVED_CONCURRENCY=0`. The staging function shares that account's regional Lambda quota and retains the API Gateway throttle. The production workflow uses the default reservation of five.

- **Frontend.** Set repository variables `WADE_SUPABASE_URL` and `WADE_SUPABASE_PUBLISHABLE_KEY`. Keep the Firebase workload identity bound to this repository, the frontend workflow, and `deploy-frontend`. The deployment script accepts the isolated project, default Hosting site, and a Google access token for staging. Build the static export and write the build SHA to `out/wade-release.txt` before invoking it.
- **Staging browser access.** Set `WADE_ALLOWED_ORIGINS` in the staging Supabase Edge Function environment to a comma-separated list of exact HTTPS origins, such as `https://wade-staging.web.app`. Set `WADE_SMOKE_ORIGIN` to the staging site origin when running the backend release script so it verifies the browser preflight. Configure Google OAuth for the staging Supabase callback and allow the staging site's `/auth/callback` URL in Supabase Auth.
- **Backend.** Confirm the authorized AWS account, region, credits, and budget. The `backend-production` GitHub environment must allow only `deploy-backend`. Bind the AWS OIDC role to that environment and the WADE repository. Give the deploy role access to the dedicated artifact bucket, stack and Lambda release, and permission to pass only the separate CloudFormation execution role. Scope that execution role to the resources in `infra/backend.yml`. Use an S3 bucket in the same region as the stack and configure a budget alert.
- **Backend settings.** Set environment variables in GitHub for `WADE_AWS_ROLE_ARN`, `WADE_AWS_REGION`, `WADE_STACK`, `WADE_ARTIFACT_BUCKET`, `WADE_CLOUDFORMATION_ROLE_ARN`, `WADE_RUNTIME_SECRET_ARN`, `WADE_SUPABASE_PROJECT`, `WADE_SUPABASE_URL`, and `WADE_EDGE_BASELINE_SHA` if the target already has an Edge Function and AWS has no previous release SHA. For a fresh Supabase project, the backend release applies migrations and publishes `wade` once the Lambda candidate passes its check. It then verifies that the live Lambda can generate a Supabase embedding. Verify that first release to establish a baseline, then exercise rollback with a second release candidate. If the first published version fails verification, there is no previous Edge version to restore. Set the environment secrets `WADE_SUPABASE_DB_URL` and `WADE_SUPABASE_ACCESS_TOKEN` for migration and Edge Function releases. The runtime Secrets Manager JSON holds `supabaseServiceKey` and `requestSigningKey`. Before the first backend release, set the same randomly generated signing key of at least 32 bytes as `WADE_RAG_SIGNING_KEY` in Supabase. Set `WADE_RAG_API_URL` to the selected stack's HTTP API URL before enabling hybrid retrieval.
- **Cutover.** Verify the AWS version and Edge Function while the hybrid switch is off. Set `WADE_WORKER_SCHEDULE=ENABLED` for the approved worker release and enable `wade_settings.rag_enabled` on the chosen project after the staging checks. Staging can run the same release scripts with isolated settings and the same packaged artifacts. If a smoke check fails, the scripts restore the prior Firebase version or Lambda alias and, if updated, the previous Edge source. Additive database migrations stay applied. Disable `rag_enabled` to restore the browser indexing and keyword answering path during recovery.
