#!/usr/bin/env bash
set -Eeuo pipefail

: "${GITHUB_SHA:?Set the release SHA}"
: "${WADE_STACK:?Set the AWS stack}"
: "${WADE_ARTIFACT_BUCKET:?Set the AWS artifact bucket}"
: "${WADE_CLOUDFORMATION_ROLE_ARN:?Set the CloudFormation execution role}"
: "${WADE_RUNTIME_SECRET_ARN:?Set the runtime secret ARN}"
: "${WADE_SUPABASE_URL:?Set the Supabase URL}"
: "${WADE_SUPABASE_PROJECT:?Set the Supabase project reference}"
: "${WADE_SUPABASE_DB_URL:?Set the Supabase migration connection}"
: "${SUPABASE_ACCESS_TOKEN:?Set the Supabase release token}"

[[ "$GITHUB_SHA" =~ ^[a-f0-9]{40}$ && "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]]
[[ "$WADE_SUPABASE_URL" == "https://$WADE_SUPABASE_PROJECT.supabase.co" ]]
function_name="$WADE_STACK-rag"
release_dir=$(mktemp -d)
trap 'rm -rf -- "$release_dir"' EXIT
supabase=(npx --yes supabase@3.6.0)

edge_info() {
  curl -fsS --max-time 20 -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
    "https://api.supabase.com/v1/projects/$WADE_SUPABASE_PROJECT/functions/wade"
}
edge_deploy() {
  "${supabase[@]}" functions deploy wade --use-api --no-verify-jwt --remote="$WADE_SUPABASE_PROJECT" --workdir "$1" --yes
}
edge_smoke() {
  [[ "$(edge_info | jq -er '.status')" == ACTIVE ]] &&
    [[ "$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' -X POST \
      "$WADE_SUPABASE_URL/functions/v1/wade")" == 401 ]]
}
alias_info() {
  aws lambda get-alias --function-name "$function_name" --name live --output json
}
release_sha() {
  aws lambda get-function-configuration --function-name "$function_name" --qualifier "$1" \
    --query 'Environment.Variables.WADE_RELEASE_SHA' --output text
}
lambda_check() {
  local error
  error=$(aws lambda invoke --function-name "$function_name" --qualifier "$1" \
    --cli-binary-format raw-in-base64-out --payload '{"operation":"check"}' --query FunctionError --output text \
    "$release_dir/check.json") || return 1
  [[ "$error" == None ]] &&
    jq -e --arg sha "$2" '.ready == true and .release == $sha' "$release_dir/check.json" > /dev/null
}

old_edge=$(edge_info | jq -er '.version')
[[ "$old_edge" =~ ^[0-9]+$ ]]
previous_version=
previous_sha=
if prior_alias=$(alias_info 2>"$release_dir/alias-error"); then
  previous_version=$(jq -er '.FunctionVersion' <<< "$prior_alias")
  previous_sha=$(release_sha "$previous_version")
elif ! grep -q 'ResourceNotFoundException' "$release_dir/alias-error"; then
  printf 'Unable to look up the known-good Lambda alias.\n' >&2
  exit 1
fi
previous_edge_sha=${previous_sha:-${WADE_EDGE_BASELINE_SHA:-}}
if [[ ! "$previous_edge_sha" =~ ^[a-f0-9]{40}$ ]] || ! git cat-file -e "$previous_edge_sha:supabase/functions/wade/index.ts"; then
  printf 'The known-good Supabase Edge source commit is required.\n' >&2
  exit 1
fi
printf 'Previous Lambda version: %s. Previous Supabase Edge version: %s.\n' "${previous_version:-none}" "$old_edge"

# Migrations expand the schema before either runtime calls the new SQL functions.
"${supabase[@]}" db push --remote="$WADE_SUPABASE_DB_URL" --skip-vault --yes
sam deploy --template-file infra/backend.yml --stack-name "$WADE_STACK" \
  --s3-bucket "$WADE_ARTIFACT_BUCKET" --s3-prefix "$WADE_STACK" --role-arn "$WADE_CLOUDFORMATION_ROLE_ARN" \
  --capabilities CAPABILITY_IAM --no-confirm-changeset --no-fail-on-empty-changeset \
  --parameter-overrides "SupabaseUrl=$WADE_SUPABASE_URL" "RuntimeSecretArn=$WADE_RUNTIME_SECRET_ARN" \
    "ReleaseSha=$GITHUB_SHA" "WorkerSchedule=${WADE_WORKER_SCHEDULE:-DISABLED}"

api_url=$(aws cloudformation describe-stacks --stack-name "$WADE_STACK" \
  --query 'Stacks[0].Outputs[?OutputKey==`ApiUrl`].OutputValue | [0]' --output text)
[[ "$api_url" == https://* ]]
live=$(alias_info)
current_version=$(jq -er '.FunctionVersion' <<< "$live")
if [[ -n "$previous_version" && "$previous_version" != "$current_version" ]]; then
  printf 'Lambda alias changed during the infrastructure update. Inspect before publishing.\n' >&2
  exit 1
fi
candidate=$current_version
if [[ "$(release_sha "$candidate")" != "$GITHUB_SHA" ]]; then
  candidate=$(aws lambda list-versions-by-function --function-name "$function_name" \
    --query "Versions[?Description=='WADE $GITHUB_SHA'] | [-1].Version" --output text)
  if [[ "$candidate" == None ]]; then
    candidate=$(aws lambda publish-version --function-name "$function_name" --description "WADE $GITHUB_SHA" \
      --query Version --output text)
  fi
  [[ "$candidate" =~ ^[0-9]+$ ]]
  aws lambda wait published-version-active --function-name "$function_name" --qualifier "$candidate"
fi
lambda_check "$candidate" "$GITHUB_SHA"
promote_candidate() {
  if [[ "$candidate" == "$current_version" ]]; then return 0; fi
  aws lambda update-alias --function-name "$function_name" --name live --function-version "$candidate" \
    --revision-id "$(jq -er '.RevisionId' <<< "$live")" > /dev/null
}

edge_attempted=false
smoke() {
  lambda_check live "$GITHUB_SHA" || return 1
  curl -fsS --retry 4 --retry-all-errors --max-time 15 "$api_url/healthz" |
    jq -e --arg sha "$GITHUB_SHA" '.release == $sha' > /dev/null || return 1
  [[ "$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' -X POST \
    -H 'Content-Type: application/json' --data '{}' "$api_url/internal/ask")" == 401 ]] || return 1
  edge_smoke
}
release_edge() {
  if git diff --quiet "$previous_edge_sha" "$GITHUB_SHA" -- supabase/functions supabase/config.toml; then return 0; fi
  [[ "$(edge_info | jq -er '.version')" == "$old_edge" ]] || return 1
  edge_attempted=true
  edge_deploy "$PWD"
}

if promote_candidate && release_edge && smoke; then
  printf 'Verified backend release %s, Lambda version %s, Supabase Edge version %s.\n' \
    "$GITHUB_SHA" "$candidate" "$(edge_info | jq -er '.version')"
  exit 0
fi

printf 'Backend post-deploy verification failed.\n' >&2
restore_lambda() {
  if [[ -z "$previous_version" ]]; then
    printf 'No previous Lambda version is available.\n' >&2
    return 1
  fi
  local active active_version
  active=$(alias_info) || return 1
  active_version=$(jq -er '.FunctionVersion' <<< "$active") || return 1
  if [[ "$active_version" == "$previous_version" ]]; then
    lambda_check live "$previous_sha"
    return
  fi
  [[ "$active_version" == "$candidate" ]] || return 1
  aws lambda update-alias --function-name "$function_name" --name live --function-version "$previous_version" \
    --revision-id "$(jq -er '.RevisionId' <<< "$active")" > /dev/null &&
    lambda_check live "$previous_sha" &&
    printf 'Restored Lambda version %s.\n' "$previous_version"
}
restore_edge() {
  local active
  active=$(edge_info | jq -er '.version') || return 1
  if [[ "$active" == "$old_edge" ]]; then return 0; fi
  [[ "$active" == "$((old_edge + 1))" ]] || return 1
  mkdir -p "$release_dir/edge" || return 1
  git archive "$previous_edge_sha" supabase | tar -x -C "$release_dir/edge" || return 1
  edge_deploy "$release_dir/edge" && edge_smoke &&
    printf 'Restored Supabase Edge source %s.\n' "$previous_edge_sha"
}
if [[ "$edge_attempted" == true ]]; then
  restore_edge || printf 'Supabase Edge rollback requires owner recovery.\n' >&2
fi
restore_lambda || printf 'Lambda rollback requires owner recovery.\n' >&2
exit 1
