#!/usr/bin/env bash
# GitHub Action step: compares agent files with the pull request's base, then writes the result to the
# job summary and to one comment that later runs update. It only reports, so it never fails the job.
set -uo pipefail

warn() { echo "::warning title=tidyagents::$1"; exit 0; }

# On the default checkout HEAD is the pull request merged into its base, so the first parent is the
# exact base. Its hash is readable even in a shallow clone.
base=$BASE_SHA
if [ "$(git rev-parse HEAD)" = "$GITHUB_SHA" ]; then
  base=$(git cat-file -p HEAD | awk '/^parent /{print $2; exit}')
fi
if ! git cat-file -e "$base^{commit}" 2>/dev/null; then
  git fetch --quiet --no-tags --depth=1 origin "$base" || warn "Could not fetch the base commit, so there is no score comparison."
fi

marker="<!-- tidyagents ${CHECK_DIR} -->"
body=$(node "$GITHUB_ACTION_PATH/bin/tidyagents.js" compare "$base" --format markdown) || warn "Could not compare agent files with the base commit."
printf '%s\n' "$body" >> "$GITHUB_STEP_SUMMARY"

comments="repos/$GITHUB_REPOSITORY/issues/$PR_NUMBER/comments"
id=$(gh api --paginate "$comments" --jq '.[] | select(.user.type == "Bot") | "\(.id) \(.body | split("\n")[0] | rtrimstr("\r"))"' \
  | awk -v marker="$marker" '!id && substr($0, index($0, " ") + 1) == marker {id = $1} END {print id}') \
  || warn "Could not read the pull request's comments; the comparison is in the job summary."

# Stay quiet on pull requests that don't affect agent files, but correct an earlier comment.
if [ -z "$id" ] && grep -q '^No change to agent file' <<< "$body"; then exit 0; fi

if [ -n "$id" ]; then
  target=(--method PATCH "repos/$GITHUB_REPOSITORY/issues/comments/$id")
else
  target=(--method POST "$comments")
fi
printf '%s\n%s\n' "$marker" "$body" | gh api "${target[@]}" -F body=@- --silent \
  || warn "Could not comment. The job needs 'pull-requests: write', which pull requests from forks don't get. The comparison is in the job summary."
