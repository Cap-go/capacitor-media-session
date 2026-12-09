#!/usr/bin/env bash
set -euo pipefail

if [ "${#}" -lt 2 ]; then
  echo "Usage: $0 <short-sha> <screenshots-directory>"
  exit 1
fi

short_sha="$1"
source_dir="$2"
repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
worktree_dir="${RUNNER_TEMP:-/tmp}/screenshots-pr-69-worktree"
branch="screenshots/pr-69"

cd "$repo_root"
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

rm -rf "$worktree_dir"

if git ls-remote --heads origin "$branch" | grep -q "$branch"; then
  git fetch origin "$branch"
  git worktree add -B "$branch" "$worktree_dir" "origin/$branch"
else
  git worktree add -b "$branch" "$worktree_dir"
  (
    cd "$worktree_dir"
    git rm -rf . >/dev/null 2>&1 || true
    printf '%s\n' "# PR69 emulator screenshots" >README.md
    git add README.md
    git commit -m "Initialize screenshots branch for PR69"
  )
fi

mkdir -p "$worktree_dir/pr-69/${short_sha}"
cp "${source_dir}"/*.png "$worktree_dir/pr-69/${short_sha}/"

(
  cd "$worktree_dir"
  git add "pr-69/${short_sha}"
  git commit -m "PR69 emulator screenshots at ${short_sha}"
  git push origin "HEAD:refs/heads/${branch}"
)

for png in "$worktree_dir/pr-69/${short_sha}"/*.png; do
  name="$(basename "$png")"
  url="https://raw.githubusercontent.com/Cap-go/capacitor-media-session/${branch}/pr-69/${short_sha}/${name}"
  status="$(curl -s -o /dev/null -w '%{http_code}' "$url")"
  echo "${url} ${status}"
  if [ "$status" != "200" ]; then
    echo "Screenshot URL did not return 200: ${url}"
    exit 1
  fi
done