# WADE · Warp Augmented Data Engine

WADE uses Google sign-in, private PDF storage, and source-linked answers from OpenAI. The static frontend runs on Firebase Hosting and calls the Supabase Edge Function for workspace operations.

## Setup

1. Use a Supabase Free project. Link the CLI to it and apply the versioned migration with `supabase db push`.
2. Configure a Google OAuth web client with the Supabase Auth callback `https://<project-ref>.supabase.co/auth/v1/callback`. Enable Google in Supabase Auth, set `https://wade-rag.web.app` as the Site URL, and allow `https://wade-rag.web.app/auth/callback`. For local development also allow `http://localhost:3000/auth/callback`.
3. Deploy the Edge Function with `supabase functions deploy wade`. The function validates each Google session using Supabase Auth. The bucket is private, and the Edge Function grants short-lived URLs only after checking file ownership.
4. Copy `.env.example` to `.env.local` and fill in the project's URL and **publishable** key. Keep service credentials and Google OAuth secrets in their respective service settings.

The migration enrolls the verified Google account `anandhakumarandev@gmail.com` as the first administrator on its first successful workspace load, then consumes the bootstrap entry. The admin can configure a shared OpenAI key and open sharing to all signed-in accounts. Sharing is closed initially. Personal keys and shared keys are stored separately in Supabase Vault.

PDFs stay in private storage. The browser extracts selectable text in a worker and uploads page-linked passages to WADE for indexing. If processing is interrupted, reopen the PDF's details and choose **Process PDF**. Scanned PDFs need an external OCR step first.

## Checks

Use Node.js 22.16 or newer.

```sh
npm ci
npm run lint
npm run typecheck
npx deno check --no-lock supabase/functions/wade/index.ts
npm run build:hosting
```

Run `supabase/tests/live_workspace.sql` against a fresh local test database after applying the migration. It exercises cross-account isolation, administrative permissions, quota enforcement, and PDF replacement. The account fixtures are rolled back.

## Release

Configure the repository variables `WADE_SUPABASE_URL` and `WADE_SUPABASE_PUBLISHABLE_KEY` with the public Supabase settings. Verify live Google sign-in, owner access, a second user's workspace isolation, and OpenAI configuration before promoting the frontend.

Pushes to `deploy-frontend` publish the static export to the existing Firebase Hosting site. The deployment job authenticates through a Google Cloud workload identity restricted to that branch and workflow.
