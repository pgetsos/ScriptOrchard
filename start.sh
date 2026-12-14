#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
if [ ! -f .env ]; then
  secret=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
  test "${#secret}" -eq 48
  printf 'WRITER_PASSWORD=%s\nWRITER_PORT=3017\nSECURE_COOKIE=false\nOLLAMA_MODEL=\n' "$secret" > .env
  echo 'Generated a workspace password in .env'
fi
mkdir -p import
if [ -f import/project.zip ]; then
  export REQUIRE_SEED=true
fi
case "${1:-server}" in
  desktop)
    docker compose -f compose.desktop.yaml config --quiet
    docker compose -f compose.desktop.yaml up -d --build writer
    docker compose -f compose.desktop.yaml ps
    echo 'Start connect-desktop.ps1 on the Windows computer and leave the SSH session open.'
    exit 0
    ;;
  server) ;;
  *) echo 'Usage: sh start.sh [desktop|server]' >&2; exit 2 ;;
esac
docker compose config --quiet
docker compose up -d --build writer
docker compose ps -a
echo 'No model is installed automatically.'
