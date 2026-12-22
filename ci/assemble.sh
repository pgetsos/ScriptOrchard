#!/usr/bin/env bash
# Check every built file, list all checksums, then sign the list of files that
# installed copies accept as updates: assemble.sh <bridge|desktop> <version> <folder>
set -euo pipefail
product=$1
version=$2
folder=$3
tool=$(realpath "$(dirname "$0")/../packaging/sign.mjs")
key=$(dirname "$tool")/update-key.pub
cd "$folder"
shopt -s nullglob
for list in SHA256SUMS *.sha256; do
  if [[ -f "$list" ]]; then sha256sum --strict -c "$list"; fi
done
rm -f SHA256SUMS UPDATE-MANIFEST.json UPDATE-MANIFEST.json.sig
files=()
for file in *; do
  if [[ "$file" != *.sha256 ]]; then files+=("$file"); fi
done
sha256sum -- "${files[@]}" > SHA256SUMS
if [[ -f "$key" ]]; then
  if [[ -z "${UPDATE_SIGNING_KEY:-}" ]]; then
    echo "::error::packaging/update-key.pub is in the repository, so updates must be signed. Set UPDATE_SIGNING_KEY in the release environment." >&2
    exit 1
  fi
  node "$tool" files "$product" "$version" .
elif [[ -n "${UPDATE_SIGNING_KEY:-}" ]]; then
  echo "::error::UPDATE_SIGNING_KEY is set, but packaging/update-key.pub is missing. Commit the public key first." >&2
  exit 1
else
  echo "::warning::Update signatures are off. See \"Sign the updates\" in CONTRIBUTING.md."
fi
