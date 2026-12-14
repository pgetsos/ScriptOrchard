#!/usr/bin/env bash
set -euo pipefail
version=$(node -p "require('./package.json').version")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
if [[ -n "${GITHUB_REF_NAME:-}" ]]; then test "$GITHUB_REF_NAME" = "v$version"; fi
image="script-orchard:$version"
revision=${GITHUB_SHA:-$(git rev-parse HEAD)}
docker build --platform linux/amd64 --label "org.opencontainers.image.version=$version" \
  --label "org.opencontainers.image.revision=$revision" --label "org.opencontainers.image.licenses=AGPL-3.0-only" \
  --tag "$image" .
docker run -i --rm --network none --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  --tmpfs /data:uid=1000,gid=1000,mode=0700 "$image" sh -es < ci/smoke.sh
mkdir -p release/packages
cd release/packages
file="ScriptOrchard-$version-docker-linux-amd64.tar.gz"
docker save "$image" | gzip -1 > "$file.partial"
gzip -t "$file.partial"
mv "$file.partial" "$file"
sha256sum ScriptOrchard-*.tar.gz ScriptOrchard-*.zip > SHA256SUMS
