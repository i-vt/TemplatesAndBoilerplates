#!/usr/bin/env bash
# Voice Clone Lab uninstaller. BLUF: removes containers and the image.
# Keeps ./data (models, datasets, outputs, logs) unless --purge.
# Usage: ./uninstall.sh [--purge]
set -euo pipefail

cd "$(dirname "$0")"

PURGE=0
for arg in "$@"; do
  case "$arg" in
    --purge) PURGE=1 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

echo "[uninstall] stopping and removing containers"
docker compose down --remove-orphans >/dev/null 2>&1 || true
docker rm -f vcl-web vcl-worker >/dev/null 2>&1 || true

echo "[uninstall] removing image"
docker rmi voice-clone-lab:0.1.0 >/dev/null 2>&1 || true

if [ "$PURGE" -eq 1 ]; then
  echo "[uninstall] deleting ./data (models, datasets, outputs, logs)"
  rm -rf ./data
fi

echo "[uninstall] done"
