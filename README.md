# WADE · Warp Augmented Data Engine

WADE is an evidence-aware study workspace. This frontend previews how to organize course PDFs, ask scoped questions, and inspect the sources and gaps behind an answer.

## Run locally

Use Node.js 20.9 or newer.

```sh
npm ci
npm run dev
```

Open <http://localhost:3000> for the landing page. Choose **Explore the demo**, or open **View source** to start with a citation. Try **Conflicting course requirements** in Chats to preview competing evidence. The demo account menu links to the fictional admin console.

## Demo mode

The frontend starts in demo mode. It uses a typed adapter with sample subjects, passages, conversations, provider connections, and accounts. Changes persist in this browser. Uploads validate the PDF signature and size, save metadata, and simulate ingestion. Answers use fixed sample excerpts and mark unsupported questions as insufficient evidence. The provider UI accepts sample connections only.

Set `WADE_WORKSPACE_MODE=disabled` to make the demo workspace unavailable, or `WADE_DEMO_ADMIN=disabled` to hide and disable the fictional admin preview. Set these before running Next.js. Google OAuth, real access grants, secret storage, PDF processing, retrieval, and live provider requests require backend integration.

## Checks

```sh
npm run lint
npm run typecheck
npm run build
```

## Firebase Hosting

Build the static frontend and publish to the existing WADE project using a Firebase account with access to it.

```sh
npm run build:hosting
npx firebase-tools deploy --only hosting --project wade-rag
```

The static build writes to `out/`. For Hosting, set demo and admin preview environment values before building. Browser-created chats and subjects use query parameters on exported routes so they can be reopened after a refresh.

GitHub Actions publishes the static build on pushes to `deploy-frontend`.
Promote changes from `main` to that branch when they are ready for the live site.
The deployment job uses a Google Cloud workload identity restricted to this repository,
the deployment branch, and the deployment workflow.
