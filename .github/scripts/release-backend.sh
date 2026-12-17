#!/usr/bin/env bash
set -Eeuo pipefail

: "${GITHUB_SHA:?Set the release SHA}"
: "${WADE_STACK:?Set the AWS stack}"
: "${WADE_ARTIFACT_BUCKET:?Set the AWS artifact bucket}"
: "${WADE_CLOUDFORMATION_ROLE_ARN:?Set the CloudFormation execution role}"
: "${WADE_RUNTIME_SECRET_ARN:?Set the runtime secret ARN}"
: "${WADE_SUPABASE_URL:?Set the Supabase URL}"
: "${WADE_SUPABASE_PROJECT:?Set the Supabase project reference}"
: "${SUPABASE_ACCESS_TOKEN:?Set the Supabase release token}"

[[ "$GITHUB_SHA" =~ ^[a-f0-9]{40}$ && "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]]
[[ "$WADE_SUPABASE_URL" == "https://$WADE_SUPABASE_PROJECT.supabase.co" ]]
reserved_concurrency=${WADE_LAMBDA_RESERVED_CONCURRENCY:-5}
if [[ "$reserved_concurrency" != 5 && "$reserved_concurrency" != 0 ]]; then
  printf 'WADE_LAMBDA_RESERVED_CONCURRENCY must be 5 or 0.\n' >&2
  exit 1
fi
function_name="$WADE_STACK-rag"
release_dir=$(mktemp -d)
trap 'rm -rf -- "$release_dir"' EXIT
supabase=(npx --yes supabase@3.6.0)
smoke_origin=${WADE_SMOKE_ORIGIN:-}
smoke_origin=${smoke_origin%/}
if [[ -n "$smoke_origin" && ! "$smoke_origin" =~ ^https://[a-z0-9][a-z0-9.-]*(:[1-9][0-9]{0,4})?$ ]]; then
  printf 'WADE_SMOKE_ORIGIN must be an HTTPS origin.\n' >&2
  exit 1
fi

edge_info() {
  "${supabase[@]}" functions list --remote="$WADE_SUPABASE_PROJECT" --output json |
    jq -ce 'if type == "array" then first(.[] | select(.slug == "wade" and .status != "REMOVED")) // {}
      else error("Invalid Supabase function inventory") end'
}
edge_revision() {
  jq -c '[.id, .version]'
}
edge_deploy() {
  "${supabase[@]}" functions deploy wade --use-api --no-verify-jwt --remote="$WADE_SUPABASE_PROJECT" --workdir "$1" --yes
}
edge_smoke() {
  local url="$WADE_SUPABASE_URL/functions/v1/wade" status
  [[ "$(edge_info | jq -er '.status')" == ACTIVE ]] || return 1
  [[ "$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' -X POST "$url")" == 401 ]] || return 1
  if [[ -n "$smoke_origin" ]]; then
    status=$(curl -sS --max-time 15 -D "$release_dir/edge-headers" -o /dev/null -w '%{http_code}' -X OPTIONS \
      -H "Origin: $smoke_origin" -H 'Access-Control-Request-Method: POST' "$url") || return 1
    if [[ "$status" != 204 ]] || ! awk -v expected="$smoke_origin" '
      tolower($1) == "access-control-allow-origin:" && $2 == expected { found = 1 }
      END { exit !found }
    ' < <(tr -d '\r' < "$release_dir/edge-headers"); then
      printf 'Supabase Edge did not allow the configured smoke-test origin.\n' >&2
      return 1
    fi
  fi
}
verify_edge() {
  local attempt
  for attempt in 1 2 3 4 5; do
    if edge_smoke; then return 0; fi
    if (( attempt < 5 )); then sleep 2; fi
  done
  return 1
}
alias_info() {
  aws lambda get-alias --function-name "$function_name" --name live --output json
}
release_sha() {
  aws lambda get-function-configuration --function-name "$function_name" --qualifier "$1" \
    --query 'Environment.Variables.WADE_RELEASE_SHA' --output text
}
lambda_check() {
  local error payload
  payload=$(jq -nc --arg operation "${3:-check}" '{operation: $operation}')
  error=$(aws lambda invoke --function-name "$function_name" --qualifier "$1" \
    --cli-binary-format raw-in-base64-out --payload "$payload" --query FunctionError --output text \
    "$release_dir/check.json") || return 1
  [[ "$error" == None ]] &&
    jq -e --arg sha "$2" '.ready == true and .release == $sha' "$release_dir/check.json" > /dev/null
}

old_edge_info=$(edge_info)
old_edge=$(jq -r '.version // empty' <<< "$old_edge_info")
old_edge_revision=$(edge_revision <<< "$old_edge_info")
if [[ "$old_edge_info" != '{}' ]] &&
  { [[ ! "$old_edge" =~ ^[1-9][0-9]*$ ]] || ! jq -e '.id | type == "string" and length > 0' <<< "$old_edge_info" > /dev/null; }; then
  printf 'Unable to identify the existing Supabase Edge revision.\n' >&2
  exit 1
fi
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
if [[ -n "$old_edge" ]] &&
  { [[ ! "$previous_edge_sha" =~ ^[a-f0-9]{40}$ ]] || ! git cat-file -e "$previous_edge_sha:supabase/functions/wade/index.ts"; }; then
  printf 'The known-good Supabase Edge source commit is required for an existing function.\n' >&2
  exit 1
fi
printf 'Previous Lambda version: %s. Previous Supabase Edge version: %s.\n' "${previous_version:-none}" "${old_edge:-none}"

# Migrations expand the schema before either runtime calls the new SQL functions.
"${supabase[@]}" db push --remote="${WADE_SUPABASE_DB_URL:-$WADE_SUPABASE_PROJECT}" --skip-vault --yes
sam deploy --template-file infra/backend.yml --stack-name "$WADE_STACK" \
  --s3-bucket "$WADE_ARTIFACT_BUCKET" --s3-prefix "$WADE_STACK" --role-arn "$WADE_CLOUDFORMATION_ROLE_ARN" \
  --capabilities CAPABILITY_IAM --no-confirm-changeset --no-fail-on-empty-changeset \
  --parameter-overrides "SupabaseUrl=$WADE_SUPABASE_URL" "RuntimeSecretArn=$WADE_RUNTIME_SECRET_ARN" \
    "ReleaseSha=$GITHUB_SHA" "WorkerSchedule=${WADE_WORKER_SCHEDULE:-DISABLED}" \
    "LambdaReservedConcurrency=$reserved_concurrency"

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
  verify_edge || return 1
  if ! lambda_check live "$GITHUB_SHA" check-embeddings; then
    printf 'The released Lambda could not get a Supabase embedding.\n' >&2
    return 1
  fi
}
release_edge() {
  if [[ -n "$old_edge" ]] &&
    git diff --quiet "$previous_edge_sha" "$GITHUB_SHA" -- supabase/functions supabase/config.toml &&
    edge_smoke; then return 0; fi
  if [[ "$(edge_info | edge_revision)" != "$old_edge_revision" ]]; then
    printf 'Supabase Edge changed during the release. Inspect before publishing.\n' >&2
    return 1
  fi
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
  local active_info active active_id old_id
  active_info=$(edge_info) || return 1
  if [[ "$(edge_revision <<< "$active_info")" == "$old_edge_revision" ]]; then return 0; fi
  if [[ -z "$old_edge" ]]; then
    printf 'The first Supabase Edge release has no previous version to restore.\n' >&2
    return 1
  fi
  active=$(jq -er '.version' <<< "$active_info") || return 1
  active_id=$(jq -er '.id' <<< "$active_info") || return 1
  old_id=$(jq -er '.id' <<< "$old_edge_info") || return 1
  [[ "$active_id" == "$old_id" && "$active" == "$((old_edge + 1))" ]] || return 1
  mkdir -p "$release_dir/edge" || return 1
  git archive "$previous_edge_sha" supabase | tar -x -C "$release_dir/edge" || return 1
  edge_deploy "$release_dir/edge" && verify_edge &&
    printf 'Restored Supabase Edge source %s.\n' "$previous_edge_sha"
}
if [[ "$edge_attempted" == true ]]; then
  restore_edge || printf 'Supabase Edge rollback requires owner recovery.\n' >&2
fi
restore_lambda || printf 'Lambda rollback requires owner recovery.\n' >&2
exit 1
