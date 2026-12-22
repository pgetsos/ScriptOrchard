#!/usr/bin/env bash
# Publish the finished files in one step. They wait in a draft until every
# upload is complete, so nobody sees half a release: publish.sh <folder>
set -euo pipefail
cd "$1"
tag=$GITHUB_REF_NAME
version=${tag#v}
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
sha256sum --strict -c SHA256SUMS
draft=$(gh release view "$tag" --json isDraft --jq .isDraft 2>/dev/null || true)
if [[ "$draft" == false ]]; then
  gh release view "$tag" --json assets --jq '.assets[].name' > "$RUNNER_TEMP/existing"
  for asset in *; do
    if grep -Fqx "$asset" "$RUNNER_TEMP/existing"; then
      echo "::error::Refusing to replace the published file $asset" >&2
      exit 1
    fi
  done
  gh release upload "$tag" ./*
  exit 0
fi
if [[ "$draft" != true ]]; then
  # Use the matching entry from the verified source archive. Resolve
  # documentation links against the tag on the GitHub release page.
  notes="$RUNNER_TEMP/notes.md"
  unzip -p "ScriptOrchard-$version-source.zip" "ScriptOrchard-$version/CHANGELOG.md" |
    awk -v heading="## $version" '/^## / { if (found) exit; found = ($0 == heading); next } found { print }' |
    sed -E "s|\\]\\(([[:alnum:]_./-]+\\.md)|](https://github.com/$GH_REPO/blob/$tag/\\1|g" > "$notes"
  grep -q '[^[:space:]]' "$notes" || { echo "::error::Missing changelog entry for $tag" >&2; exit 1; }
  shopt -s nullglob
  experimental=(*-linux-arm64.tar.gz *-macos-*.tar.gz)
  if ((${#experimental[@]})); then
    printf '\n**Experimental and unsigned:** the Bridge for macOS and for Linux on ARM. They pass an automatic start test only.\n' >> "$notes"
  fi
  printf '\n[Code signing policy](https://github.com/%s/blob/%s/CODE_SIGNING.md) · [Privacy policy](https://github.com/%s/blob/%s/PRIVACY.md)\n' \
    "$GH_REPO" "$tag" "$GH_REPO" "$tag" >> "$notes"
  gh release create "$tag" --verify-tag --draft --title "Script Orchard $tag" --notes-file "$notes"
fi
gh release upload "$tag" ./* --clobber
# Compare what GitHub received with what was built before anyone can see it.
gh release view "$tag" --json assets --jq '.assets[] | "\(.digest | ltrimstr("sha256:"))  \(.name)"' |
  LC_ALL=C sort -k 2 > "$RUNNER_TEMP/uploaded"
sha256sum -- * | LC_ALL=C sort -k 2 | diff - "$RUNNER_TEMP/uploaded"
gh release edit "$tag" --draft=false --latest
