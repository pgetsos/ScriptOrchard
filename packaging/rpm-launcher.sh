#!/bin/sh
set -eu
base=/opt/script-orchard-desktop-bridge
export PATH="$PATH:$base/bin"
home=${XDG_DATA_HOME:-"$HOME/.local/share"}/script-orchard-desktop-bridge

# The portable entry point locates settings and update slots beside the app.
# Keep that layout per user without copying the runtime or changing /opt.
umask 077
mkdir -p "$home"
for file in app runtime bridge.example.json; do
  ln -sfnT "$base/$file" "$home/$file"
done
if [ "$#" -eq 0 ] && [ -z "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
  set -- --console
fi
exec "$base/runtime/node" --preserve-symlinks-main "$home/app/packaging/entry.mjs" "$@"
