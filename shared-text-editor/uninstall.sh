#!/usr/bin/env bash
# Purpose: remove the Shared Text Editor from this host.
# Bottom line: run as root. Stops the stack, removes the service, and asks
# before deleting user data.
#
# Usage:
#   ./uninstall.sh              Remove the app. Prompts before deleting data.
#   ./uninstall.sh --yes        Remove the app and all data without prompts.
#   ./uninstall.sh --purge      Also remove the Docker image.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

APP_NAME="shared-text-editor"
UNIT_NAME="$APP_NAME.service"
UNIT_PATH="/etc/systemd/system/$UNIT_NAME"
ASSUME_YES=0
PURGE=0
KEEP_DATA=0

log() {
  printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

die() {
  log "ERROR: $*"
  exit 1
}

usage() {
  sed -n '2,12p' "$0"
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --yes|-y) ASSUME_YES=1 ;;
    --purge) PURGE=1 ;;
    --keep-data) KEEP_DATA=1 ;;
    --help|-h) usage; exit 0 ;;
    *) die "Unknown option: $1. See --help." ;;
  esac
  shift
done

if [ "$(id -u)" -ne 0 ]; then
  die "Run this script as root."
fi

log "Uninstall of $APP_NAME started."

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  log "Stopping containers and removing volumes."
  docker compose down -v --remove-orphans || true
else
  log "Docker Compose not found. Skipping container removal."
fi

if [ "$PURGE" -eq 1 ]; then
  log "Removing Docker images."
  docker rmi "$APP_NAME:latest" >/dev/null 2>&1 || true
fi

if [ -f "$UNIT_PATH" ]; then
  systemctl disable "$UNIT_NAME" >/dev/null 2>&1 || true
  rm -f "$UNIT_PATH"
  systemctl daemon-reload
  log "Removed systemd unit $UNIT_NAME."
else
  log "No systemd unit found. Skipping."
fi

if [ "$KEEP_DATA" -eq 0 ]; then
  DELETE=0
  if [ "$ASSUME_YES" -eq 1 ]; then
    DELETE=1
  else
    answer=""
    read -r -p "Delete $SCRIPT_DIR/data with all user data? [y/N]: " answer
    if [ "$answer" = "y" ] || [ "$answer" = "Y" ]; then
      DELETE=1
    fi
  fi
  if [ "$DELETE" -eq 1 ]; then
    rm -rf "$SCRIPT_DIR/data"
    log "Deleted $SCRIPT_DIR/data."
  else
    log "Kept user data at $SCRIPT_DIR/data."
  fi
else
  log "Kept user data at $SCRIPT_DIR/data."
fi

log "Uninstall complete."
log "Docker itself was left in place. Remove it with: apt-get purge docker-ce docker-ce-cli containerd.io docker-compose-plugin"
