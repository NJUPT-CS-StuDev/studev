#!/usr/bin/env bash
set -euo pipefail
[[ "$GITHUB_REPOSITORY" == NJUPT-CS-StuDev/studev && "$GITHUB_REF" == refs/heads/main ]]
[[ "$GITHUB_WORKFLOW_REF" == "$GITHUB_REPOSITORY/.github/workflows/release-downloads.yml@refs/heads/main" && "$GITHUB_EVENT_NAME" == workflow_dispatch ]]
[[ "$RELEASE_REVISION" =~ ^[0-9a-f]{40}$ && "$GITHUB_SHA" == "$RELEASE_REVISION" ]]
test "$(git rev-parse HEAD)" = "$RELEASE_REVISION"
git diff --quiet HEAD --
test "$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)" = "$RELEASE_REVISION"
