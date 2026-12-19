%global debug_package %{nil}
%global _build_id_links none
# Keep the verified runtime intact. Do not strip it or byte-compile the tray.
%global __os_install_post %{nil}
%global __requires_exclude_from ^/opt/script-orchard-desktop-bridge/app/.*

Name: script-orchard-desktop-bridge
Version: %{bridge_version}
Release: 3
Summary: Connect Script Orchard to local AI tools and Godot
License: AGPL-3.0-only
URL: https://github.com/pgetsos/ScriptOrchard
Source0: ScriptOrchard-DesktopBridge-%{version}-linux-x64.tar.gz
Source1: rpm-launcher.sh
ExclusiveArch: x86_64
Requires: /usr/bin/python3
Requires: python3-gobject
# openSUSE splits the GTK introspection data out of the GTK runtime.
Requires: (gtk3 if redhat-release else typelib-1_0-Gtk-3_0)
Requires: (xdg-utils or /usr/bin/gio)
Recommends: xdg-utils
Recommends: python3-gobject-Gdk

%description
Desktop Bridge connects a running Script Orchard server to this computer.
Includes the web editor, Node.js runtime and GTK tray.

%prep
%setup -q -n ScriptOrchard-DesktopBridge-%{version}-linux-x64

%install
mkdir -p %{buildroot}/opt/%{name} %{buildroot}%{_datadir}/applications
cp -a . %{buildroot}/opt/%{name}/
chmod -R u+rwX,go+rX,go-w %{buildroot}/opt/%{name}
install -Dm755 %{SOURCE1} %{buildroot}%{_bindir}/%{name}
# Red Hat UBI includes GIO but has no xdg-utils. Only the bridge sees this shim.
mkdir -p %{buildroot}/opt/%{name}/bin
cat > %{buildroot}/opt/%{name}/bin/xdg-open <<'EOF'
#!/bin/sh
exec /usr/bin/gio open "$@"
EOF
chmod 755 %{buildroot}/opt/%{name}/bin/xdg-open
install -Dm644 app/dist/writer.svg %{buildroot}%{_datadir}/icons/hicolor/scalable/apps/%{name}.svg
cat > %{buildroot}%{_datadir}/applications/%{name}.desktop <<'EOF'
[Desktop Entry]
Type=Application
Name=Script Orchard Desktop Bridge
Exec=%{name}
Icon=%{name}
Terminal=false
Categories=Office;
EOF

%files
/opt/%{name}
%{_bindir}/%{name}
%{_datadir}/applications/%{name}.desktop
%{_datadir}/icons/hicolor/scalable/apps/%{name}.svg
