#!/usr/bin/env bash
# Build an unpublished bundle from the same verified payload as the DEB.
set -euo pipefail
id=io.github.pgetsos.ScriptOrchard
branch=25.08
out=$(realpath release/downloads)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
flatpak remote-add --user --if-not-exists flathub https://flathub.org/repo/flathub.flatpakrepo
flatpak install --user -y --noninteractive --no-related flathub "org.freedesktop.Sdk//$branch" "org.freedesktop.Platform//$branch" "org.electronjs.Electron2.BaseApp//$branch"
flatpak build-init --base=org.electronjs.Electron2.BaseApp --base-version="$branch" "$work/app" "$id" org.freedesktop.Sdk org.freedesktop.Platform "$branch"
base="$work/app/files"
mkdir -p "$base/bin" "$base/share/applications"
cp -a release/desktop "$base/orchard"
cat > "$base/bin/script-orchard" <<'EOF'
#!/bin/sh
exec /app/bin/zypak-wrapper.sh /app/orchard/script-orchard "$@"
EOF
chmod +x "$base/bin/script-orchard"
# The extensionless alias points to /app inside the sandbox, not the build root.
test -x "$base/bin/zypak-wrapper.sh"
test -x "$base/bin/zypak-helper"
test -x "$base/orchard/script-orchard"
cat > "$base/share/applications/$id.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Script Orchard
Exec=script-orchard %f
Icon=$id
Terminal=false
Categories=Office;WordProcessor;
MimeType=application/x-scriptorchard;
EOF
desktop-file-validate "$base/share/applications/$id.desktop"
install -Dm644 server/icon-512.png "$base/share/icons/hicolor/512x512/apps/$id.png"
install -Dm644 "packaging/standalone/$id.metainfo.xml" "$base/share/metainfo/$id.metainfo.xml"
install -Dm644 release/linux/squashfs-root/usr/share/mime/packages/script-orchard.xml "$base/share/mime/packages/$id.xml"
flatpak build-finish --command=script-orchard --share=network --share=ipc --socket=fallback-x11 --socket=wayland --socket=pulseaudio --device=dri "$work/app"
flatpak build-export "$work/repo" "$work/app" beta
flatpak build-bundle "$work/repo" "$out/$id.flatpak" "$id" beta
flatpak info --user "org.electronjs.Electron2.BaseApp//$branch"
test -s "$out/$id.flatpak"
