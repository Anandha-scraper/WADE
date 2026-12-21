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
node --test .github/scripts/prune-runs.test.mjs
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

## Deployment

Push changes to `main` first. Both workflows run checks on `main` without deploying. To release a component, push the current `main` commit to its deployment branch:

```sh
git push origin main:deploy-backend
git push origin main:deploy-frontend
```

Push each branch only when its component is ready to release. Each push runs checks before building and deploying that component. Failed runs remain available until the next successful deployment, which keeps its own run and removes older completed runs of that workflow. A failed release can be retried by rerunning its workflow or pushing a fix.

The frontend deploys to Firebase Hosting using the `WADE_SUPABASE_URL` and `WADE_SUPABASE_PUBLISHABLE_KEY` repository variables. The backend workflow uses the `backend-production` environment, restricted to `deploy-backend`, for AWS and Supabase settings. AWS OIDC and Firebase workload identity are restricted to their deployment workflows. Keep the service and signing keys in the designated secret stores.

Before the first backend release, make sure `WADE_RAG_SIGNING_KEY` in Supabase matches the `requestSigningKey` in AWS Secrets Manager. Verify the production Supabase connection, AWS credits and concurrency. The release applies pending database migrations, which remain applied even if a later runtime rollback is needed. Verify the Lambda and Edge Function while `rag_enabled` is off, then set `WADE_RAG_API_URL` to the deployed API URL before enabling hybrid retrieval. On the first release there is no earlier Lambda version to restore; the prior Edge source and Firebase version remain the rollback baselines.
