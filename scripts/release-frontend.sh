#!/usr/bin/env bash
set -Eeuo pipefail

: "${WADE_FIREBASE_PROJECT:?Set the Firebase project}"
: "${WADE_FIREBASE_SITE:?Set the Firebase site}"
: "${WADE_FIREBASE_ACCOUNT:?Set the Firebase account}"
: "${WADE_FIREBASE_TOKEN:?Set the Google access token}"
: "${GITHUB_SHA:?Set the build SHA}"
[[ "$GITHUB_SHA" =~ ^[a-f0-9]{40}$ ]]

hosting="https://firebasehosting.googleapis.com/v1beta1/sites/$WADE_FIREBASE_SITE"
origin="https://$WADE_FIREBASE_SITE.web.app"
auth_file=$(mktemp)
trap 'rm -f -- "$auth_file"' EXIT
chmod 600 "$auth_file"
printf 'header = "Authorization: Bearer %s"\n' "$WADE_FIREBASE_TOKEN" > "$auth_file"
message="WADE manual release $GITHUB_SHA"
quota_header="X-Goog-User-Project: $WADE_FIREBASE_PROJECT"
get_release() {
  curl --config "$auth_file" -fsS --retry 3 --retry-all-errors --max-time 20 -H "$quota_header" "$hosting/releases?pageSize=1" | jq -c '.releases[0] // {}'
}
before=$(get_release)
before_version=$(jq -r '.version.name // empty' <<< "$before")
before_release=$(jq -r '.name // empty' <<< "$before")
printf 'Previous Firebase version: %s\n' "${before_version:-none}"

npx --yes firebase-tools@15.39.0 deploy --only hosting --project "$WADE_FIREBASE_PROJECT" --account "$WADE_FIREBASE_ACCOUNT" --non-interactive --message "$message" && publish_ok=1 || publish_ok=0

if ! after=$(get_release); then
  printf 'Firebase release state could not be read after publishing. Inspect the live site before recovery.\n' >&2
  exit 1
fi
published=$(jq -r --arg message "$message" 'select(.message == $message) | .name // empty' <<< "$after")
published_version=$(jq -r '.version.name // empty' <<< "$after")
smoke() {
  curl -fsS --retry 4 --retry-all-errors --max-time 20 -H 'Cache-Control: no-cache' "$origin/wade-release.txt?revision=$GITHUB_SHA" |
    grep -Fxq "$GITHUB_SHA" || return 1
  for route in / /auth/callback /vaults; do
    curl -fsS --retry 3 --retry-all-errors --max-time 15 -o /dev/null "$origin$route?revision=$GITHUB_SHA" || return 1
  done
}
if [[ "$publish_ok" == 1 && -n "$published" && "$published" != "$before_release" ]] && smoke; then
  printf 'Verified Firebase version: %s\n' "$published_version"
  exit 0
fi

printf 'Firebase release or smoke test failed.\n' >&2
if [[ -z "$published" || "$published" == "$before_release" ]]; then exit 1; fi
if [[ -z "$before_version" ]]; then
  printf 'No previous Firebase version is available.\n' >&2
  exit 1
fi
if [[ "$(get_release | jq -r '.name // empty')" != "$published" ]]; then
  printf 'The live Firebase release changed during verification. Inspect it before recovery.\n' >&2
  exit 1
fi

curl --config "$auth_file" -fsS --max-time 30 -X POST -H "$quota_header" -H 'Content-Type: application/json' \
  --data "$(jq -nc --arg sha "$GITHUB_SHA" '{message: ("Rollback of WADE manual release " + $sha)}')" \
  "$hosting/releases?versionName=$before_version" |
  jq -e --arg version "$before_version" '.version.name == $version' > /dev/null
for attempt in 1 2 3 4 5; do
  if [[ "$(get_release | jq -r '.version.name // empty')" == "$before_version" ]] &&
    curl -fsS --max-time 15 -o /dev/null "$origin/?rollback=$GITHUB_SHA"; then
    printf 'Restored Firebase version: %s\n' "$before_version"
    exit 1
  fi
  sleep 3
done
printf 'Firebase rollback could not be verified.\n' >&2
exit 1
