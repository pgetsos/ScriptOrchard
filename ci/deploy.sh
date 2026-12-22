#!/bin/sh
set -eu
name=script-orchard-staging
# Adopt the original managed container once, retaining its data and rollback path.
current=$name
label=script-orchard.managed
if ! docker container inspect "$name" >/dev/null 2>&1 && docker container inspect novelwriter-staging >/dev/null 2>&1; then
  current=novelwriter-staging
  label=novelwriter.managed
fi
# A deployment that was cut off, for example by a restart of the host, leaves
# the previous release stopped under its rollback name.
if ! docker container inspect "$current" >/dev/null 2>&1; then
  left=$(docker ps -a --filter "name=^/$name-previous-" --filter label=script-orchard.managed=staging --format '{{.Names}}' | sort | tail -n 1)
  if [ -n "$left" ]; then docker rename "$left" "$name"; fi
fi
# A managed deployment keeps its existing bind mounts and optional LAN address.
# New installations supply these values through the Jenkins environment.
root=${SCRIPT_ORCHARD_ROOT:-}
lan=${SCRIPT_ORCHARD_LAN_IP:-}
if docker container inspect "$current" >/dev/null 2>&1; then
  test "$(docker inspect -f "{{index .Config.Labels \"$label\"}}" "$current")" = staging
  if [ -z "$root" ]; then
    data=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}' "$current")
    case "$data" in /*/data) root=${data%/data} ;; *) exit 2 ;; esac
  fi
  if [ -z "$lan" ]; then
    lan=$(docker inspect -f '{{range index .HostConfig.PortBindings "3000/tcp"}}{{println .HostIp}}{{end}}' "$current" | grep -Ev '^(127[.]0[.]0[.]1|0[.]0[.]0[.]0|)$' | head -n 1)
  fi
fi
: "${root:?Set SCRIPT_ORCHARD_ROOT to the prepared server directory}"
set --
case "$lan" in
  ""|off) ;;
  *[!0-9.]*|0.0.0.0) echo 'Choose a specific LAN IPv4 address or off' >&2; exit 2 ;;
  *) set -- --publish "$lan:3017:3000" ;;
esac
image=${IMAGE_TAG:?Missing tested image}
case "$image" in script-orchard:*) ;; *) exit 2 ;; esac
docker image inspect "$image" >/dev/null
# Bind mounts are resolved by the staging Docker daemon, not the Jenkins agent.
docker run --rm --network none --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  --mount type=bind,source="$root/runtime.env",target=/run/writer.env,readonly \
  --mount type=bind,source="$root/data",target=/data \
  "$image" node --env-file=/run/writer.env -e 'const fs=require("node:fs");fs.accessSync("/data/writer.sqlite",6);if((process.env.WRITER_PASSWORD||"").length<16)process.exit(1)'
# Only the pending check and health confirmation run alongside a server.
database(){
  docker run --rm --init --network none --read-only --cap-drop=ALL --security-opt=no-new-privileges \
    --mount type=bind,source="$root/data",target=/data "$image" node server/database.ts "$@"
}
old=
upgrading=
rollback(){
  trap - EXIT
  # A second signal must not cut the rollback short.
  trap '' HUP INT TERM
  if [ "$(docker inspect -f '{{index .Config.Labels "script-orchard.managed"}}' "$name" 2>/dev/null || true)" = staging ]; then
    docker rm -f "$name" >/dev/null
  fi
  if [ -n "$old" ]; then
    # The previous release refuses a database upgraded by this one, so put the
    # exact verified copy from before the upgrade back first.
    if [ -n "$upgrading" ] && ! database rollback; then
      echo 'Could not restore the database. Follow "Storage and access" in OPERATIONS.md.' >&2
      exit 1
    fi
    docker rename "$old" "$current"
    docker start "$current"
  fi
  exit 1
}
if docker container inspect "$current" >/dev/null 2>&1; then
  test "$(docker inspect -f "{{index .Config.Labels \"$label\"}}" "$current")" = staging
  # A host restart can also leave the unconfirmed candidate under the normal
  # name. Keep the matching previous container for its original database.
  previous=$(docker inspect -f '{{index .Config.Labels "script-orchard.previous"}}' "$current")
  case "$previous" in
    "$name-previous-"*)
      if docker container inspect "$previous" >/dev/null 2>&1; then
        pending=$(database pending)
        if [ "$pending" = yes ]; then
          test "$(docker inspect -f '{{index .Config.Labels "script-orchard.managed"}}' "$previous")" = staging
          old=$previous
          docker rm -f "$current" >/dev/null
        fi
      fi ;;
  esac
  if [ -z "$old" ]; then
    previous="$name-previous-$(date +%s)"
    docker rename "$current" "$previous"
    old=$previous
  fi
fi
# From here $name is free, so rollback never removes the running release.
trap rollback EXIT
# Not every shell runs the line above when a signal ends the script.
trap 'exit 1' HUP INT TERM
if [ -n "$old" ]; then docker stop -t 25 "$old" >/dev/null; fi
# Upgrade before starting the server, so converting a large workspace can't run
# into the health check's time limit.
upgrading=yes
database upgrade
# Inside the container 127.0.0.1 is the container itself. This name is the host.
ollama=${SCRIPT_ORCHARD_OLLAMA_URL:-http://host.docker.internal:11434}
docker run -d --init --name "$name" --label script-orchard.managed=staging --restart unless-stopped \
 --label "script-orchard.previous=$old" \
 --add-host host.docker.internal:host-gateway \
 --publish 127.0.0.1:3017:3000 "$@" --read-only --cap-drop=ALL --security-opt=no-new-privileges \
 --mount type=bind,source="$root/runtime.env",target=/run/writer.env,readonly \
 --mount type=bind,source="$root/data",target=/data \
 --mount type=bind,source="$root/backups",target=/backups \
 -e WRITER_REVISION="${image#script-orchard:}" -e DESKTOP_COMPUTE=1 -e BACKUP_DIR=/backups -e HOST=0.0.0.0 -e PORT=3000 -e OLLAMA_URL="$ollama" \
 --health-cmd="node -e \"fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1))\"" \
 --health-interval=10s --health-timeout=5s --health-retries=3 \
 "$image" node --env-file=/run/writer.env server/main.ts
i=0
while :; do
  health=$(docker inspect -f '{{.State.Health.Status}}' "$name")
  if [ "$health" = healthy ]; then break; fi
  i=$((i+1))
  if [ "$health" = unhealthy ] || [ "$i" -ge 35 ]; then
    echo "The new release is $health. Returning to the previous one." >&2
    exit 1
  fi
  sleep 2
done
# Once healthy, never restart an old image against a finalized database,
# even if Jenkins loses the reply to the final command.
trap - EXIT HUP INT TERM
database finish
if [ -n "$old" ]; then docker rm "$old"; fi
docker ps --filter name="^/$name$" --format '{{.Names}} {{.Image}} {{.Status}}'
