#!/usr/bin/env bash
# Package either verified bridge files or the staged Electron distribution.
set -euo pipefail
kind=$1
version=$2
payload=$(realpath "$3")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-(preview|rc)\.[0-9]+)?$ ]]
case "$kind" in
  bridge)
    name=script-orchard-desktop-bridge
    title="Script Orchard Desktop Bridge"
    product=ScriptOrchard-DesktopBridge
    command=script-orchard-desktop-bridge
    dependencies="libc6 (>= 2.28), libstdc++6, libatomic1, python3-gi, gir1.2-gtk-3.0, xdg-utils"
    ;;
  desktop)
    name=script-orchard-desktop
    title="Script Orchard Desktop"
    product=ScriptOrchard-Desktop
    command=script-orchard
    dependencies="libc6 (>= 2.28), libstdc++6, libatomic1, libgtk-3-0, libnss3, libasound2, libxss1, libxtst6, libgbm1, libxkbcommon0, libdrm2, libx11-xcb1, libxcomposite1, libxdamage1, libxfixes3, libxrandr2, libatk-bridge2.0-0, libatspi2.0-0, libcups2, xdg-utils"
    ;;
  *) exit 2 ;;
esac
mkdir -p release/linux
out=$(realpath release/linux)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
debversion=${version/-preview/~preview}
debversion=${debversion/-rc/~rc}
# GitHub replaces ~ with a dot in asset names. Keep ~ in the package
# metadata so Debian sorts the preview before the final version.
deb="${name}_${version/-/.}_amd64.deb"
image="$product-$version-linux-x64.AppImage"
mkdir -p AppDir/usr/share/{applications,icons/hicolor/512x512/apps} AppDir/usr/bin AppDir/opt control
cp -a "$payload" "AppDir/opt/$name"
icon="AppDir/usr/share/icons/hicolor/512x512/apps/$name.png"
install -m 644 "$OLDPWD/server/icon-512.png" "$icon"
cat > "AppDir/usr/share/applications/$name.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=$title
Exec=$name
Icon=$name
Terminal=false
Categories=Office;
EOF
if [[ $kind == desktop ]]; then
  sed -i 's/^Exec=.*/& %f/' "AppDir/usr/share/applications/$name.desktop"
  mkdir -p AppDir/usr/share/mime/packages
  cat > AppDir/usr/share/mime/packages/script-orchard.xml <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
<mime-type type="application/x-scriptorchard"><comment>Script Orchard project</comment><glob pattern="*.scriptorchard"/></mime-type>
</mime-info>
EOF
  echo "MimeType=application/x-scriptorchard;application/vnd.openxmlformats-officedocument.wordprocessingml.document;application/zip;application/json;text/x-fountain;" >> "AppDir/usr/share/applications/$name.desktop"
fi
desktop-file-validate "AppDir/usr/share/applications/$name.desktop"
if [[ $kind == bridge ]]; then
  install -m 755 "$OLDPWD/packaging/rpm-launcher.sh" "AppDir/opt/$name/$command"
fi
ln -s "../../opt/$name/$command" "AppDir/usr/bin/$name"
cat > control/control <<EOF
Package: $name
Version: $debversion
Architecture: amd64
Maintainer: Script Orchard <pgetsos@users.noreply.github.com>
Section: editors
Priority: optional
Homepage: https://github.com/pgetsos/ScriptOrchard
Description: $title for self-hosted writing workspaces
Depends: $dependencies
EOF
if [[ $kind == desktop ]]; then
  # AppArmor 4 can restrict user namespaces needed by Chromium's sandbox.
  # Apply the exception only to the root-owned, installed executable.
  cat > "AppDir/opt/$name/apparmor.profile" <<'EOF'
abi <abi/4.0>,
include <tunables/global>
/opt/script-orchard-desktop/script-orchard flags=(unconfined) {
  userns,
  include if exists <local/script-orchard-desktop>
}
EOF
  cat > control/postinst <<'EOF'
#!/bin/sh
set -eu
profile=/etc/apparmor.d/script-orchard-desktop
source=/opt/script-orchard-desktop/apparmor.profile
if [ "$1" = configure ] && [ -f /etc/apparmor.d/abi/4.0 ]; then
  if [ ! -e "$profile" ] && [ ! -L "$profile" ]; then
    ln -s "$source" "$profile"
  fi
  if [ "$(readlink "$profile" || true)" = "$source" ] && [ -d /sys/kernel/security/apparmor ]; then
    apparmor_parser -r "$profile"
  fi
fi
EOF
  cat > control/prerm <<'EOF'
#!/bin/sh
set -eu
profile=/etc/apparmor.d/script-orchard-desktop
if [ "$1" = remove ] && [ "$(readlink "$profile" || true)" = /opt/script-orchard-desktop/apparmor.profile ]; then
  if [ -d /sys/kernel/security/apparmor ] && command -v apparmor_parser >/dev/null; then
    apparmor_parser -R "$profile" || true
  fi
  unlink "$profile"
fi
EOF
  chmod 755 control/postinst control/prerm
fi
mv control AppDir/DEBIAN
dpkg-deb --root-owner-group -Zxz -z4 --build AppDir "$out/$deb"
mv AppDir/DEBIAN control
if [[ $kind == desktop && ${BUILD_DESKTOP_RPM:-0} == 1 ]]; then
  rpmbuild -bb --define "_topdir $work/rpmbuild" --define "desktop_tree $work/AppDir" --define "desktop_version $debversion" "$OLDPWD/packaging/standalone/desktop.spec"
  rpm="$out/$product-$version-linux-x64.rpm"
  cp "$work"/rpmbuild/RPMS/x86_64/*.rpm "$rpm"
  rpm -K "$rpm"
  rpm -qpl "$rpm" > "$work/contents"
  grep -Fx /opt/script-orchard-desktop/script-orchard "$work/contents"
fi

# Supply both the tool and the runtime so the packager makes no unpinned download.
curl -fsSL --retry 3 https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage -o tool
curl -fsSL --retry 3 https://github.com/AppImage/type2-runtime/releases/download/continuous/runtime-x86_64 -o runtime
sha256sum --strict -c <<'EOF'
e8c1169c4af66c3184d7ee110713d4be04befe671fa358e2c1591ee840553b03  tool
617aa77314d57c8b8e4fae9c3f0b35af7b30d5529cb69e98f64f92510ed98a46  runtime
EOF
chmod +x tool runtime
cp "$icon" "AppDir/$name.png"
cp "AppDir/usr/share/applications/$name.desktop" AppDir/
cat > AppDir/AppRun <<EOF
#!/bin/sh
set -eu
exec "\$APPDIR/opt/$name/$command" "\$@"
EOF
chmod +x AppDir/AppRun
ARCH=x86_64 ./tool --appimage-extract-and-run --runtime-file "$PWD/runtime" AppDir "$out/$image"
cd "$out"
chmod +x "$image"
sha256sum "$image" > "$image.sha256"
sha256sum "$deb" > "$deb.sha256"
