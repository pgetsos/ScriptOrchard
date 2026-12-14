#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec "$root/runtime/node" "$root/app/packaging/launcher.mjs" "$@"
