#!/usr/bin/env bash
# Voice Clone Lab - clean start WITHOUT reboot persistence.
# BLUF: removes old/hanging containers, starts fresh ones with restart=no.
# For a persistent setup (survives reboot), run ./install.sh as root instead.
# Usage: ./start.sh
set -euo pipefail

cd "$(dirname "$0")"

log() { printf '[start] %s\n' "$*"; }

ensure_env() {
  if [ ! -f .env ]; then
    cp .env.example .env
    log "created .env from .env.example"
  fi
}

if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  echo "docker + compose plugin not found. Run ./install.sh first (as root)." >&2
  exit 1
fi

# docker socket unreachable (e.g. current user not in the docker group after a
# root-run install): re-exec through sudo when available.
if ! docker info >/dev/null 2>&1; then
  if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
    exec sudo "$0" "$@"
  fi
  echo "cannot reach the docker daemon. Run as root or add your user to the docker group." >&2
  exit 1
fi

ensure_env

log "removing old/hanging containers"
docker compose down --remove-orphans >/dev/null 2>&1 || true
docker rm -f vcl-web vcl-worker >/dev/null 2>&1 || true

log "starting containers (no reboot persistence)"
VCL_RESTART=no docker compose up -d

port="$(grep -E '^APP_PORT=' .env | cut -d= -f2)"
port="${port:-8500}"
for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:${port}/healthz" >/dev/null 2>&1; then
    log "up on http://127.0.0.1:${port}"
    exit 0
  fi
  sleep 2
done
echo "web interface did not become healthy in time. Check: docker compose logs" >&2
exit 1
