#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if [ "$#" -eq 0 ]; then
  if [ -z "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] || ! python3 -c 'import gi; gi.require_version("Gtk","3.0"); from gi.repository import Gtk' 2>/dev/null; then
    echo "Desktop or GTK unavailable. Starting in console mode." >&2
    set -- --console
  fi
fi
exec "$root/runtime/node" "$root/app/packaging/entry.mjs" "$@"
