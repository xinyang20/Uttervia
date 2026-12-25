#!/bin/bash
set -euo pipefail
version="${1:?missing release version}"
tag="v$version"
asset=outputs/Uttervia.dmg
manifest=outputs/latest.json
notes="$RUNNER_TEMP/release-notes.txt"
git show -s --format=format:%B HEAD > "$notes"
title=$(head -n 1 "$notes")
if ! [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$title" == "Release V$version" ]]; then
  echo "Commit title does not match release version $version" >&2
  exit 1
fi
test -s "$asset"
jq -e --arg version "$version" '.version == $version' "$manifest" >/dev/null

# A non-forced tag push rejects a second commit claiming the same version.
git push origin "HEAD:refs/tags/$tag"
if release=$(gh release view "$tag" --json isDraft,name,assets,body); then
  if jq -e '.isDraft == false' <<< "$release" >/dev/null; then
    jq -e --arg title "$title" --rawfile notes "$notes" '
      .name == $title and (.body | rtrimstr("\n")) == ($notes | rtrimstr("\n"))
      and ([.assets[] | select((.state | ascii_downcase) == "uploaded") | .name] | contains(["Uttervia.dmg", "latest.json"]))
    ' <<< "$release"
    exit 0
  fi
else
  gh release create "$tag" --verify-tag --draft --title "$title" --notes-file "$notes"
fi

# Only drafts are updated, so interrupted uploads can be retried.
gh release upload "$tag" "$asset" "$manifest" --clobber
id=$(gh release view "$tag" --json databaseId --jq .databaseId)
gh api --method PATCH "repos/{owner}/{repo}/releases/$id" \
  -f name="$title" -F "body=@$notes" -F draft=false -f make_latest=legacy --jq .html_url
