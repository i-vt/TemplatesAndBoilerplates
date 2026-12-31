#!/usr/bin/env bash
# Voice Clone Lab - reset.
# BLUF: takes down the old containers, prunes useless docker cache
# (stopped containers, dangling images, build cache), starts fresh containers.
# Usage: ./reset.sh [--clean [--yes]]
#   --clean   also delete ALL of ./data (models, datasets, runs, outputs) and
#             start over. Asks for confirmation unless --yes is given.
set -euo pipefail

cd "$(dirname "$0")"

CLEAN=0
ASSUME_YES=0
for arg in "$@"; do
  case "$arg" in
    --clean) CLEAN=1 ;;
    --yes) ASSUME_YES=1 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

log() { printf '[reset] %s\n' "$*"; }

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

# docker socket unreachable (user not in docker group after a root-run install):
# re-exec through sudo when available.
if ! docker info >/dev/null 2>&1; then
  if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
    exec sudo "$0" "$@"
  fi
  echo "cannot reach the docker daemon. Run as root or add your user to the docker group." >&2
  exit 1
fi

if [ "$CLEAN" -eq 1 ] && [ "$ASSUME_YES" -ne 1 ]; then
  printf 'This deletes ALL data under ./data (models, datasets, runs, outputs). Type "yes" to continue: '
  read -r reply
  if [ "$reply" != "yes" ]; then
    echo "aborted."
    exit 1
  fi
fi

log "taking down old containers"
docker compose down --remove-orphans >/dev/null 2>&1 || true
docker rm -f vcl-web vcl-worker >/dev/null 2>&1 || true

if [ "$CLEAN" -eq 1 ]; then
  log "deleting ./data (full start-over; models will re-download)"
  rm -rf ./data
fi

log "pruning docker cache (stopped containers, dangling images, build cache)"
docker container prune -f >/dev/null
docker image prune -f >/dev/null
docker builder prune -f >/dev/null

ensure_env

log "starting fresh containers"
docker compose up -d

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
