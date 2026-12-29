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

Use Node.js 22.16 or newer and Bash. The integration tests below additionally need a disposable Docker-backed Supabase stack. The fixture test uses local storage, the worker, PostgreSQL retrieval, a signed Lambda request, and fake model responses. To exercise real `gte-small` in the fixture, set `WADE_TEST_GTE_SIGNING_KEY` to the disposable stack's `WADE_RAG_SIGNING_KEY`. Groq remains mocked in this check.

```sh
npm ci
npm run lint
npm run typecheck
npm run build:hosting
npm ci --prefix backend
npm run --prefix backend check
npm run --prefix backend build
npm run --prefix backend test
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

## Manual production releases

GitHub Actions is not used. Push the desired source changes to GitHub `main` first, then run either command from a checkout of this repository:

```sh
bash scripts/deploy.sh backend
bash scripts/deploy.sh frontend
```

Each command fetches the latest GitHub `main`, freezes that commit in a temporary checkout, runs local checks, deploys only the chosen component, verifies it, and then updates `deploy-backend` or `deploy-frontend` to that exact commit. Your checkout and its uncommitted changes are untouched. The commands never force-push. If the deployment succeeds but the branch push fails, follow the printed recovery instructions instead of redeploying. Avoid simultaneous deployments of the same component.

Before the first use, install Node.js 22.16 or newer, npm, Git, curl, and jq, and configure GitHub access for fetching and pushing. For frontend releases, install the Google Cloud CLI, run `gcloud auth application-default login`, and make sure that identity has access to Firebase Hosting in `wade-rag`. Set the production Supabase **publishable** key in your shell:

```sh
export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='<production publishable key>'
```

Alternatively, store that export in the trusted local shell file `~/.config/wade/production.env`. The release command loads this file; it is outside the repository and must not be shared if it contains credentials. The command also searches `~/.local/bin` for locally installed AWS tools.

The Firebase CLI uses the signed-in account `anandhakumarandev@gmail.com` by default; override it with `WADE_FIREBASE_ACCOUNT` if needed. If its read-only preflight reports an authentication error, sign in with `npx --yes firebase-tools@15.39.0 login`. If `gcloud` is installed outside your PATH, set `WADE_GCLOUD_COMMAND` to its executable path.

For backend releases, install the AWS CLI and AWS SAM CLI, sign in to AWS account `362176667347` (WADE Production), and sign in to the Supabase CLI (`npx --yes supabase@3.6.0 login`). The Supabase CLI must be able to apply production migrations; provide `WADE_SUPABASE_DB_URL` through a secure local environment if needed. Do not commit service credentials or passwords. The backend command checks the AWS account before deploying. Local integration tests using Docker are optional and can be run separately as shown above.

Frontend checks are lint, typecheck, and a production static build. Backend checks are typecheck, build, unit tests, and Supabase Edge checks. Both releases perform smoke checks; rollback is attempted where a previous release is available. Pending database migrations remain applied even if a later runtime rollback is needed. On the first backend release there is no previous Lambda version to restore; the prior Edge source and Firebase version remain the rollback baselines.

For the first production release, verify the signing key matches between Supabase and AWS Secrets Manager, production credentials and Lambda quota are ready, and `rag_enabled` remains off. Deploy the backend, verify Lambda and Edge, set `WADE_RAG_API_URL` in Supabase to the deployed API URL, then deploy the frontend and verify it before enabling hybrid retrieval. Backend and frontend releases are separate and happen only when you run their commands.
