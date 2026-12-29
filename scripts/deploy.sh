#!/usr/bin/env bash
set -Eeuo pipefail

component=${1:-}
if [[ $# != 1 || ( "$component" != frontend && "$component" != backend ) ]]; then
  printf 'Usage: bash scripts/deploy.sh frontend|backend\n' >&2
  exit 2
fi

root=$(git rev-parse --show-toplevel)
remote=$(git -C "$root" remote get-url origin)
push_remote=$(git -C "$root" remote get-url --push origin)
case "$remote" in
  git@github.com:Anandha-scraper/WADE.git|https://github.com/Anandha-scraper/WADE.git|https://github.com/Anandha-scraper/WADE) ;;
  *) printf 'origin must point to Anandha-scraper/WADE on GitHub.\n' >&2; exit 1 ;;
esac
[[ "$push_remote" == "$remote" ]] || { printf 'Origin fetch and push URLs differ.\n' >&2; exit 1; }

temp=$(mktemp -d "${TMPDIR:-/tmp}/wade-release.XXXXXXXX")
trap 'rm -rf -- "$temp"' EXIT
git clone --quiet --no-checkout --shared "$root" "$temp/repo"
git -C "$temp/repo" remote set-url origin "$remote"
git -C "$temp/repo" fetch --quiet origin main
sha=$(git -C "$temp/repo" rev-parse FETCH_HEAD^{commit})
git -C "$temp/repo" checkout --quiet --detach "$sha"
printf 'Releasing %s from GitHub main at %s\n' "$component" "$sha"

(
  cd "$temp/repo"
  GITHUB_SHA=$sha bash scripts/run-release.sh "$component"
)

if git -C "$temp/repo" push origin "$sha:refs/heads/deploy-$component"; then
  printf 'Production and deploy-%s now record %s.\n' "$component" "$sha"
else
  printf 'Production release %s succeeded, but deploy-%s was NOT updated. Do not redeploy to retry the Git record.\n' "$sha" "$component" >&2
  printf 'Inspect the branch and, if safe, run: git push origin %s:refs/heads/deploy-%s\n' "$sha" "$component" >&2
  exit 3
fi
