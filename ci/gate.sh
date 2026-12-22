#!/usr/bin/env bash
# Allow a release only for a version tag on master whose commit passed CI.
set -euo pipefail
fail() { echo "::error::$1" >&2; exit 1; }
version=$(node -p "require('./package.json').version")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "package.json needs a stable version."
[[ "$GITHUB_REF_NAME" == "v$version" ]] || fail "The tag must be v$version."
base=$(gh api "repos/$GH_REPO/compare/$GITHUB_SHA...master" --jq .merge_base_commit.sha)
[[ "$base" == "$GITHUB_SHA" ]] || fail "The tagged commit is not on master."
# The tag is often pushed together with master, so give CI time to finish.
for ((try = 0; try < ${GATE_TRIES:-120}; try++)); do
  state=$(gh api "repos/$GH_REPO/actions/workflows/ci.yml/runs?head_sha=$GITHUB_SHA&per_page=50" --jq '
    [.workflow_runs[] | select(.event == "push" or .event == "workflow_dispatch")]
    | if any(.[]; .conclusion == "success") then "success"
      elif any(.[]; .status != "completed") then "running"
      elif length == 0 then "missing"
      else "failed" end')
  case "$state" in
    success) echo "CI passed for $GITHUB_SHA"; exit 0 ;;
    failed) fail "CI did not pass for this commit. Fix it, or re-run CI, then re-run this workflow." ;;
    # A run can take a moment to appear after the push.
    missing) ((try < 10)) || fail "CI never ran for this commit." ;;
  esac
  sleep "${GATE_WAIT:-20}"
done
fail "CI is still running. Re-run this workflow when it has passed."
