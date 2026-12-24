%global debug_package %{nil}
%global _build_id_links none
%global __os_install_post %{nil}
%global _binary_payload w6.xzdio
Name: script-orchard-desktop
Version: %{desktop_version}
Release: 1
Summary: Local writing studio for fiction, screenplays and narrative games
License: AGPL-3.0-only
URL: https://github.com/pgetsos/ScriptOrchard
ExclusiveArch: x86_64
AutoReqProv: no
Requires: libgtk-3.so.0()(64bit), libnspr4.so()(64bit), libnss3.so()(64bit), libasound.so.2()(64bit)
Requires: libX11.so.6()(64bit), libXcomposite.so.1()(64bit), libXdamage.so.1()(64bit), libXfixes.so.3()(64bit)
Requires: libXrandr.so.2()(64bit), libgbm.so.1()(64bit), libdrm.so.2()(64bit), libXext.so.6()(64bit)
Requires: libatk-1.0.so.0()(64bit), libatk-bridge-2.0.so.0()(64bit), libatspi.so.0()(64bit), libcups.so.2()(64bit)
Requires: libxkbcommon.so.0()(64bit), libstdc++.so.6()(64bit), libatomic.so.1()(64bit), libc.so.6(GLIBC_2.28)(64bit), xdg-utils

%description
Script Orchard Desktop includes its own editor, database and runtime.
Create a local workspace or connect to a hosted Script Orchard server.

%install
mkdir -p "%{buildroot}"
cp -a "%{desktop_tree}/." "%{buildroot}/"
chmod -R u+rwX,go+rX,go-w "%{buildroot}/opt/%{name}"

%files
/opt/%{name}
%{_bindir}/%{name}
%{_datadir}/applications/%{name}.desktop
%{_datadir}/icons/hicolor/512x512/apps/%{name}.png
%{_datadir}/mime/packages/script-orchard.xml
