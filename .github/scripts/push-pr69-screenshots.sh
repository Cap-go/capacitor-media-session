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
max_push_attempts=5

cd "$repo_root"
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

cleanup_worktree() {
  if [ -d "$worktree_dir" ] || git worktree list --porcelain | grep -Fq "worktree ${worktree_dir}"; then
    git worktree remove --force "$worktree_dir" 2>/dev/null || true
  fi
  git worktree prune 2>/dev/null || true
}

trap cleanup_worktree EXIT

cleanup_worktree

if git ls-remote --heads origin "$branch" | grep -q "$branch"; then
  git fetch origin "$branch"
  git worktree add -B "$branch" "$worktree_dir" "origin/$branch"
elif git show-ref --verify --quiet "refs/heads/${branch}"; then
  git worktree add -B "$branch" "$worktree_dir" "$branch"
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

stage_screenshot_pngs() {
  mkdir -p "$worktree_dir/pr-69/${short_sha}"
  cp "${source_dir}"/*.png "$worktree_dir/pr-69/${short_sha}/"
  (
    cd "$worktree_dir"
    git add "pr-69/${short_sha}"
    if git diff --cached --quiet; then
      echo "Screenshot PNGs unchanged for ${short_sha}; skipping commit"
    else
      git commit -m "PR69 emulator screenshots at ${short_sha}"
    fi
  )
}

reapply_on_winning_branch() {
  (
    cd "$worktree_dir"
    git fetch origin "$branch"
    git reset --hard "origin/$branch"
  )
  stage_screenshot_pngs
}

stage_screenshot_pngs

push_err_file="$(mktemp)"
push_ok=0
for attempt in $(seq 1 "$max_push_attempts"); do
  if (
    cd "$worktree_dir"
    git push origin "HEAD:refs/heads/${branch}"
  ) 2>"$push_err_file"; then
    push_ok=1
    break
  fi

  if grep -qiE 'non-fast-forward|rejected|fetch first' "$push_err_file"; then
    reapply_on_winning_branch
    if [ "$attempt" -eq "$max_push_attempts" ]; then
      cat "$push_err_file" >&2
      rm -f "$push_err_file"
      echo "Screenshot branch push failed after ${max_push_attempts} attempts"
      exit 1
    fi
    continue
  fi

  cat "$push_err_file" >&2
  rm -f "$push_err_file"
  exit 1
done
rm -f "$push_err_file"

if [ "$push_ok" -ne 1 ]; then
  echo "Screenshot branch push failed"
  exit 1
fi

screenshots_sha="$(cd "$worktree_dir" && git rev-parse HEAD)"

for png in "$worktree_dir/pr-69/${short_sha}"/*.png; do
  name="$(basename "$png")"
  url="https://raw.githubusercontent.com/Cap-go/capacitor-media-session/${screenshots_sha}/pr-69/${short_sha}/${name}"
  status="$(curl -s -o /dev/null -w '%{http_code}' "$url")"
  echo "${url} ${status}"
  if [ "$status" != "200" ]; then
    echo "Screenshot URL did not return 200: ${url}"
    exit 1
  fi
done