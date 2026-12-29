#!/usr/bin/env bash
set -Eeuo pipefail

: "${GITHUB_SHA:?A frozen GitHub main commit is required}"
[[ "$GITHUB_SHA" =~ ^[a-f0-9]{40}$ && "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]]
component=${1:-}
export PATH="$HOME/.local/bin:$PATH"
config_file="${XDG_CONFIG_HOME:-$HOME/.config}/wade/production.env"
if [[ -f "$config_file" ]]; then
  # This is a trusted, user-owned shell file outside the repository.
  # shellcheck source=/dev/null
  source "$config_file"
fi
export WADE_SUPABASE_PROJECT=bfafydjphmnylouhkcau
export WADE_SUPABASE_URL="https://$WADE_SUPABASE_PROJECT.supabase.co"

case "$component" in
  frontend)
    : "${NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:?Set NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to the production publishable key}"
    export NEXT_PUBLIC_SUPABASE_URL=$WADE_SUPABASE_URL
    export WADE_FIREBASE_PROJECT=wade-rag WADE_FIREBASE_SITE=wade-rag GOOGLE_CLOUD_QUOTA_PROJECT=wade-rag
    export WADE_FIREBASE_ACCOUNT=${WADE_FIREBASE_ACCOUNT:-anandhakumarandev@gmail.com}
    gcloud_command=${WADE_GCLOUD_COMMAND:-gcloud}
    command -v "$gcloud_command" >/dev/null || { printf 'Install and sign in to the Google Cloud CLI.\n' >&2; exit 1; }
    "$gcloud_command" auth print-access-token --account="$WADE_FIREBASE_ACCOUNT" >/dev/null
    npx --yes firebase-tools@15.39.0 hosting:sites:list --project "$WADE_FIREBASE_PROJECT" --account "$WADE_FIREBASE_ACCOUNT" --non-interactive >/dev/null
    npm ci
    npm run lint
    npm run typecheck
    npm run build:hosting
    printf '%s\n' "$GITHUB_SHA" > out/wade-release.txt
    export WADE_FIREBASE_TOKEN
    WADE_FIREBASE_TOKEN=$("$gcloud_command" auth print-access-token --account="$WADE_FIREBASE_ACCOUNT")
    bash scripts/release-frontend.sh
    ;;
  backend)
    for command in aws sam jq; do command -v "$command" >/dev/null || { printf 'Install %s before deploying.\n' "$command" >&2; exit 1; }; done
    export AWS_DEFAULT_REGION=ap-southeast-2 AWS_REGION=ap-southeast-2 SAM_CLI_TELEMETRY=0
    [[ "$(aws sts get-caller-identity --query Account --output text)" == 362176667347 ]] || { printf 'AWS credentials must belong to WADE Production.\n' >&2; exit 1; }
    export WADE_STACK=wade-production WADE_ARTIFACT_BUCKET=wade-production-artifacts-362176667347
    export WADE_CLOUDFORMATION_ROLE_ARN=arn:aws:iam::362176667347:role/wade-production-cfn
    export WADE_EDGE_BASELINE_SHA=5b064afe25bd5e458e3bf004afa912e70b283b96 WADE_WORKER_SCHEDULE=ENABLED
    export WADE_RUNTIME_SECRET_ARN
    WADE_RUNTIME_SECRET_ARN=$(aws secretsmanager describe-secret --secret-id wade/production/rag-runtime --query ARN --output text)
    npm ci --prefix backend
    npm run --prefix backend check
    npm run --prefix backend build
    npm run --prefix backend test
    npx --yes deno@2.9.9 check --no-lock --node-modules-dir=none supabase/functions/wade/index.ts
    npx --yes deno@2.9.9 test --no-lock --node-modules-dir=none supabase/functions/wade
    cp backend/package.json backend/package-lock.json backend/dist/
    npm ci --prefix backend/dist --omit=dev
    [[ $(du -sb backend/dist | cut -f1) -lt 262144000 ]]
    bash scripts/release-backend.sh
    ;;
  *) printf 'Invalid component.\n' >&2; exit 2 ;;
esac
