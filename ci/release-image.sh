#!/usr/bin/env bash
# Build, test and save the release image: release-image.sh [amd64|arm64]
# Run it on a computer of that architecture. Emulation takes far too long.
set -euo pipefail
arch=${1:-amd64}
[[ "$arch" == amd64 || "$arch" == arm64 ]]
version=$(node -p "require('./package.json').version")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
if [[ -n "${GITHUB_REF_NAME:-}" ]]; then test "$GITHUB_REF_NAME" = "v$version"; fi
image="script-orchard:$version"
revision=${GITHUB_SHA:-$(git rev-parse HEAD)}
docker build --platform "linux/$arch" --label "org.opencontainers.image.version=$version" \
  --label "org.opencontainers.image.revision=$revision" --label "org.opencontainers.image.licenses=AGPL-3.0-only" \
  --tag "$image" .
docker run -i --rm --network none --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  --tmpfs /data:uid=1000,gid=1000,mode=0700 "$image" sh -es < ci/smoke.sh
mkdir -p release/packages
cd release/packages
file="ScriptOrchard-$version-docker-linux-$arch.tar.gz"
docker save "$image" | gzip -1 > "$file.partial"
gzip -t "$file.partial"
mv "$file.partial" "$file"
if [[ "$arch" == amd64 ]]; then
  shopt -s nullglob
  sha256sum ScriptOrchard-*.tar.gz ScriptOrchard-*.zip ScriptOrchard-*.json > SHA256SUMS
else
  sha256sum "$file" > "$file.sha256"
fi
