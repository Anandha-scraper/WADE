#!/usr/bin/env bash
set -Eeuo pipefail

component=${1:-}
usage() {
  printf 'Usage: bash scripts/deploy.sh frontend|backend [--inspect | --expect-sha COMMIT]\n' >&2
  exit 2
}
[[ "$component" == frontend || "$component" == backend ]] || usage
mode=${2:-}
case "$mode" in
  '') [[ $# == 1 ]] || usage ;;
  --inspect) [[ $# == 2 ]] || usage ;;
  --expect-sha) [[ $# == 3 && "$3" =~ ^[a-f0-9]{40}$ ]] || usage ;;
  *) usage ;;
esac

root=$(git rev-parse --show-toplevel)
remote=$(git -C "$root" remote get-url origin)
push_remote=$(git -C "$root" remote get-url --push origin)
case "$remote" in
  git@github.com:Anandha-scraper/WADE.git|https://github.com/Anandha-scraper/WADE.git|https://github.com/Anandha-scraper/WADE) ;;
  *) printf 'origin must point to Anandha-scraper/WADE on GitHub.\n' >&2; exit 1 ;;
esac
[[ "$push_remote" == "$remote" ]] || { printf 'Origin fetch and push URLs differ.\n' >&2; exit 1; }

if [[ "$mode" == --inspect ]]; then
  refs=$(git -C "$root" ls-remote --heads origin refs/heads/main "refs/heads/deploy-$component")
  main=$(awk '$2 == "refs/heads/main" { print $1 }' <<< "$refs")
  deployed=$(awk -v ref="refs/heads/deploy-$component" '$2 == ref { print $1 }' <<< "$refs")
  [[ "$main" =~ ^[a-f0-9]{40}$ ]] || { printf 'Cannot resolve GitHub main.\n' >&2; exit 1; }
  printf 'GitHub main %s\ndeploy-%s %s\n' "$main" "$component" "${deployed:-absent}"
  exit 0
fi

temp=$(mktemp -d "${TMPDIR:-/tmp}/wade-release.XXXXXXXX")
trap 'rm -rf -- "$temp"' EXIT
git clone --quiet --no-checkout --shared "$root" "$temp/repo"
git -C "$temp/repo" remote set-url origin "$remote"
git -C "$temp/repo" fetch --quiet origin main
sha=$(git -C "$temp/repo" rev-parse FETCH_HEAD^{commit})
if [[ "$mode" == --expect-sha && "$sha" != "$3" ]]; then
  printf 'GitHub main advanced from %s to %s. Review the latest commit before releasing.\n' "$3" "$sha" >&2
  exit 1
fi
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
