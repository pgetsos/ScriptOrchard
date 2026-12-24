#!/usr/bin/env bash
# Package the Bridge as DEB and AppImage and start both, the DEB on a system
# that has nothing but what the package asks for: bridge-linux.sh <version> <folder>
set -euo pipefail
version=$1
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
sudo apt-get update -qq
sudo apt-get install -y desktop-file-utils
bash packaging/linux.sh bridge "$version" "$2"
cd release/linux
sha256sum -c --strict ./*.sha256
./ScriptOrchard*.AppImage --appimage-extract-and-run --version | grep -F "Desktop Bridge $version "
docker run --rm -i -e VERSION="$version" -v "$PWD:/packages:ro" debian:bookworm-slim bash -eu <<'EOF'
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends /packages/*.deb
python3 -c 'import gi; gi.require_version("Gtk","3.0"); from gi.repository import Gtk'
su -s /bin/sh nobody -c 'HOME=/tmp script-orchard-desktop-bridge --version' | grep -F "Desktop Bridge $VERSION "
dpkg -r script-orchard-desktop-bridge
test ! -e /usr/bin/script-orchard-desktop-bridge
EOF
