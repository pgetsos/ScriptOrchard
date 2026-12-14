#!/bin/sh
set -eu
name=novelwriter-staging
# A managed deployment keeps its existing bind mounts and optional LAN address.
# New installations supply these values through the Jenkins environment.
root=${NOVELWRITER_ROOT:-}
lan=${NOVELWRITER_LAN_IP:-}
if docker container inspect "$name" >/dev/null 2>&1; then
  test "$(docker inspect -f '{{index .Config.Labels "novelwriter.managed"}}' "$name")" = staging
  if [ -z "$root" ]; then
    data=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}' "$name")
    case "$data" in /*/data) root=${data%/data} ;; *) exit 2 ;; esac
  fi
  if [ -z "$lan" ]; then
    lan=$(docker inspect -f '{{range index .HostConfig.PortBindings "3000/tcp"}}{{println .HostIp}}{{end}}' "$name" | grep -Ev '^(127[.]0[.]0[.]1|0[.]0[.]0[.]0|)$' | head -n 1)
  fi
fi
: "${root:?Set NOVELWRITER_ROOT to the prepared server directory}"
set --
case "$lan" in
  ""|off) ;;
  *[!0-9.]*|0.0.0.0) echo 'Choose a specific LAN IPv4 address or off' >&2; exit 2 ;;
  *) set -- --publish "$lan:3017:3000" ;;
esac
image=${IMAGE_TAG:?Missing tested image}
case "$image" in novelwriter:*) ;; *) exit 2 ;; esac
docker image inspect "$image" >/dev/null
# Bind mounts are resolved by the staging Docker daemon, not the Jenkins agent.
docker run --rm --network none --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  --mount type=bind,source="$root/runtime.env",target=/run/writer.env,readonly \
  --mount type=bind,source="$root/data",target=/data \
  "$image" node --env-file=/run/writer.env -e 'const fs=require("node:fs");fs.accessSync("/data/writer.sqlite",6);if((process.env.WRITER_PASSWORD||"").length<16)process.exit(1)'
old=
if docker container inspect "$name" >/dev/null 2>&1; then
  test "$(docker inspect -f '{{index .Config.Labels "novelwriter.managed"}}' "$name")" = staging
  old="$name-previous-$(date +%s)"
  docker rename "$name" "$old"
  docker stop -t 25 "$old" >/dev/null
fi
rollback(){
  if [ "$(docker inspect -f '{{index .Config.Labels "novelwriter.managed"}}' "$name" 2>/dev/null || true)" = staging ]; then
    docker rm -f "$name" >/dev/null
  fi
  if [ -n "$old" ]; then docker rename "$old" "$name"; docker start "$name"; fi
  exit 1
}
trap rollback EXIT
docker run -d --name "$name" --label novelwriter.managed=staging --restart unless-stopped \
 --publish 127.0.0.1:3017:3000 "$@" --read-only --cap-drop=ALL --security-opt=no-new-privileges \
 --mount type=bind,source="$root/runtime.env",target=/run/writer.env,readonly \
 --mount type=bind,source="$root/data",target=/data \
 --mount type=bind,source="$root/backups",target=/backups \
 -e WRITER_REVISION="${image#novelwriter:}" -e LAPTOP_COMPUTE=1 -e BACKUP_DIR=/backups -e HOST=0.0.0.0 -e PORT=3000 -e OLLAMA_URL=http://127.0.0.1:11435 \
 --health-cmd="node -e \"fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1))\"" \
 --health-interval=10s --health-timeout=5s --health-retries=3 \
 "$image" node --env-file=/run/writer.env server/main.ts
i=0
until [ "$(docker inspect -f '{{.State.Health.Status}}' "$name")" = healthy ]; do
  i=$((i+1)); test "$i" -lt 35; sleep 2
done
trap - EXIT
if [ -n "$old" ]; then docker rm "$old"; fi
docker ps --filter name="^/$name$" --format '{{.Names}} {{.Image}} {{.Status}}'
