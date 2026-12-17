#!/usr/bin/env bash
# The GitHub state the release gate needs (release-check.js): the release named v<version> (draft or not, or null) into
# /tmp/release.json and the commit its tag points at (or nothing) into /tmp/tag-sha. Read-only.
set -euo pipefail
repo="$1"; v="$2"
gh api "repos/$repo/releases" --paginate --jq ".[] | select(.tag_name == \"v$v\")" | jq -s 'first // null' > /tmp/release.json
t=""
if ref=$(gh api "repos/$repo/git/ref/tags/v$v" 2>/dev/null); then
  type=$(echo "$ref" | jq -r '.object.type'); t=$(echo "$ref" | jq -r '.object.sha')
  if [ "$type" = "tag" ]; then t=$(gh api "repos/$repo/git/tags/$t" --jq '.object.sha'); fi # an annotated tag: the commit under it
fi
printf '%s' "$t" > /tmp/tag-sha
echo "release v$v: $(jq -c '{draft, target_commitish, assets: [.assets[]?.name]}' /tmp/release.json 2>/dev/null || echo null) · tag -> ${t:-none}"
