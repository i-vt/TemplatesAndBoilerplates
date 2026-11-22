#!/usr/bin/env bash
# Purpose: install or reset the Shared Text Editor on Debian 12 or 13.
# Bottom line: run as root from the project directory. The script verifies
# Docker, builds the image, starts the service, and enables auto start.
#
# Usage:
#   ./install.sh                Install or update. Prompts before changes.
#   ./install.sh --yes          Same, without prompts.
#   ./install.sh --reset        Delete all data and volumes, then reinstall.
#   ./install.sh --reset --yes  Full reset without prompts.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

APP_NAME="shared-text-editor"
UNIT_NAME="$APP_NAME.service"
UNIT_PATH="/etc/systemd/system/$UNIT_NAME"
LOG_FILE="data/app/logs/install.log"
ASSUME_YES=0
RESET=0

DEFAULT_NODE_IMAGE="node:20-bookworm-slim"
# Prefixes that mirror the official node image when Docker Hub is unreachable.
NODE_IMAGE_MIRRORS=(
  "mirror.gcr.io/library"
  "public.ecr.aws/docker/library"
  "docker.m.daocloud.io/library"
)

log() {
  printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

die() {
  log "ERROR: $*"
  exit 1
}

usage() {
  sed -n '2,13p' "$0"
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --yes|-y) ASSUME_YES=1 ;;
    --reset) RESET=1 ;;
    --help|-h) usage; exit 0 ;;
    *) die "Unknown option: $1. See --help." ;;
  esac
  shift
done

if [ "$(id -u)" -ne 0 ]; then
  die "Run this script as root."
fi

mkdir -p "$SCRIPT_DIR/data/app/logs"
exec > >(tee -a "$SCRIPT_DIR/$LOG_FILE") 2>&1

trap 'die "Install failed at line $LINENO. See $LOG_FILE"' ERR

log "Install started. Project directory: $SCRIPT_DIR"

confirm() {
  if [ "$ASSUME_YES" -eq 1 ]; then
    return 0
  fi
  local answer
  read -r -p "$1 [y/N]: " answer
  [ "$answer" = "y" ] || [ "$answer" = "Y" ]
}

# Purpose: verify Docker and the Compose plugin, install what is missing.
ensure_docker() {
  if command -v docker >/dev/null 2>&1; then
    log "Docker found: $(docker --version)"
  else
    log "Docker not found. Installing it."
    curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
    sh /tmp/get-docker.sh
    rm -f /tmp/get-docker.sh
  fi

  if ! docker compose version >/dev/null 2>&1; then
    log "Docker Compose plugin not found. Installing it."
    apt-get update
    apt-get install -y docker-compose-plugin
  fi

  systemctl enable docker >/dev/null 2>&1 || true

  if ! docker info >/dev/null 2>&1; then
    die "Docker is installed but the daemon is not running. Start it with: systemctl start docker"
  fi
}

# Purpose: stop the stack, delete volumes and all local data.
do_reset() {
  log "Reset requested. This deletes all containers, volumes, and user data."
  if ! confirm "Continue with the full reset?"; then
    log "Reset cancelled."
    exit 0
  fi
  docker compose down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$SCRIPT_DIR/data"
  mkdir -p "$SCRIPT_DIR/data/app/logs"
  # Point the log tee at the fresh file after the old one was deleted.
  exec > >(tee -a "$SCRIPT_DIR/$LOG_FILE") 2>&1
  log "All user data and volumes deleted."
}

ensure_env() {
  if [ ! -f .env ]; then
    cp .env.example .env
    log "Created .env from .env.example."
  fi
}

ensure_data_dirs() {
  mkdir -p data/user/uploads data/user/rooms data/app/avatars data/app/logs data/certs
  chmod 755 data data/user data/user/uploads data/user/rooms data/app data/app/avatars data/app/logs data/certs
  log "Data directories ready under $SCRIPT_DIR/data"
}

# Purpose: pick the base image for the Docker build.
# Bottom line: shell environment beats .env, .env beats the Docker Hub default.
# The file is read with a plain loop, so a missing key cannot fail the script.
resolve_base_image() {
  local key=""
  local value=""
  local from_file=""
  if [ -f .env ]; then
    while IFS='=' read -r key value; do
      if [ "$key" = "NODE_IMAGE" ]; then
        from_file="${value//[\'\"]/}"
      fi
    done < .env
  fi
  BASE_IMAGE="${NODE_IMAGE:-${from_file:-$DEFAULT_NODE_IMAGE}}"
}

have_image() {
  docker image inspect "$1" >/dev/null 2>&1
}

try_pull() {
  local ref="$1" attempt
  for attempt in 1 2; do
    log "Pulling base image $ref (attempt $attempt of 2)."
    if docker pull "$ref" >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  return 1
}

# Purpose: pull the base image, or a known mirror of it.
# Bottom line: exports NODE_IMAGE when a pull succeeds.
pull_base_image() {
  if try_pull "$BASE_IMAGE"; then
    export NODE_IMAGE="$BASE_IMAGE"
    return 0
  fi
  if [ "$BASE_IMAGE" != "$DEFAULT_NODE_IMAGE" ]; then
    return 1
  fi
  local prefix full
  for prefix in "${NODE_IMAGE_MIRRORS[@]}"; do
    full="$prefix/node:20-bookworm-slim"
    log "Docker Hub pull failed. Trying mirror $full."
    if try_pull "$full"; then
      export NODE_IMAGE="$full"
      log "Using mirror base image $full."
      return 0
    fi
  done
  return 1
}

# Purpose: find a DNS resolver that answers when the host blocks public DNS.
# Bottom line: prints the first working resolver IP, or nothing.
find_working_resolver() {
  command -v python3 >/dev/null 2>&1 || return 0
  python3 - <<'PY'
import random
import socket
import struct

TARGET = "registry-1.docker.io"
candidates = []
try:
    with open("/etc/resolv.conf") as fh:
        for line in fh:
            parts = line.split()
            if len(parts) >= 2 and parts[0] == "nameserver":
                candidates.append(parts[1])
except OSError:
    pass
for ip in ("185.12.64.11", "185.12.64.12", "1.1.1.1", "9.9.9.9", "8.8.8.8"):
    if ip not in candidates:
        candidates.append(ip)

def query(ip, use_tcp):
    tid = random.randint(0, 0xFFFF)
    qname = b"".join(bytes([len(label)]) + label.encode() for label in TARGET.split(".")) + b"\x00"
    packet = struct.pack(">HHHHHH", tid, 0x0100, 1, 0, 0, 0) + qname + struct.pack(">HH", 1, 1)
    family = socket.AF_INET6 if ":" in ip else socket.AF_INET
    sock = socket.socket(family, socket.SOCK_STREAM if use_tcp else socket.SOCK_DGRAM)
    sock.settimeout(2)
    try:
        if use_tcp:
            sock.connect((ip, 53))
            sock.sendall(struct.pack(">H", len(packet)) + packet)
            return len(sock.recv(512)) >= 2
        sock.sendto(packet, (ip, 53))
        data, _ = sock.recvfrom(512)
        return len(data) >= 12
    except OSError:
        return False
    finally:
        sock.close()

for ip in candidates:
    if query(ip, False) or query(ip, True):
        print(ip)
        break
PY
}

# Purpose: point the Docker daemon at a working resolver and restart it.
# Bottom line: existing daemon.json keys are kept. A backup is made first.
apply_daemon_dns() {
  local resolver="$1"
  command -v python3 >/dev/null 2>&1 || return 1
  [ -f /etc/docker/daemon.json ] && cp /etc/docker/daemon.json "/etc/docker/daemon.json.bak.$(date +%s)"
  python3 - "$resolver" <<'PY'
import json
import sys

path = "/etc/docker/daemon.json"
data = {}
try:
    with open(path) as fh:
        loaded = json.load(fh)
    if isinstance(loaded, dict):
        data = loaded
except (OSError, ValueError):
    pass
data["dns"] = [sys.argv[1]]
with open(path, "w") as fh:
    json.dump(data, fh, indent=2)
    fh.write("\n")
PY
  if command -v systemctl >/dev/null 2>&1; then
    systemctl restart docker
  else
    service docker restart
  fi
  local i
  for i in $(seq 1 30); do
    if docker info >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

# Purpose: explain why pulls fail and fix it when a working resolver exists.
diagnose_registry() {
  log "Could not pull $BASE_IMAGE from any registry."
  if command -v getent >/dev/null 2>&1 && getent hosts registry-1.docker.io >/dev/null 2>&1; then
    log "The host resolves Docker Hub, but the Docker daemon does not. The daemon may use a stale resolver."
  else
    log "The host cannot resolve registry-1.docker.io. Outbound DNS on udp port 53 looks blocked."
  fi

  local resolver=""
  resolver="$(find_working_resolver)"
  if [ -n "$resolver" ]; then
    log "Found a working DNS resolver: $resolver."
    if confirm "Set it as the Docker daemon DNS and restart Docker?"; then
      if apply_daemon_dns "$resolver"; then
        log "Daemon DNS set to $resolver. Retrying the pull."
        pull_base_image && return 0
        log "The pull still fails after the DNS fix."
      else
        log "Could not apply the DNS fix. A backup of daemon.json was kept when possible."
      fi
    fi
  fi

  cat <<EOF
The install needs the base image $BASE_IMAGE but the Docker daemon cannot reach a registry.

Fix one of these, then run ./install.sh again:
1. Set NODE_IMAGE in .env to the same image from a registry you can reach, for
   example mirror.gcr.io/library/node:20-bookworm-slim or
   public.ecr.aws/docker/library/node:20-bookworm-slim.
2. When your provider blocks public DNS, set the provider resolver in
   /etc/docker/daemon.json, then restart Docker:
     { "dns": ["<provider resolver ip>"] }
   On Hetzner hosts the resolvers are 185.12.64.11 and 185.12.64.12.
3. When Docker Hub itself is blocked, use a mirror as in option 1.
EOF
  exit 1
}

# Purpose: guarantee the base image is in the local store before the build.
# Bottom line: tries Docker Hub, then mirrors, then a DNS fix, then stops with guidance.
ensure_base_image() {
  resolve_base_image
  if have_image "$BASE_IMAGE"; then
    log "Base image present locally: $BASE_IMAGE"
    export NODE_IMAGE="$BASE_IMAGE"
    return 0
  fi
  log "Making sure the base image is available: $BASE_IMAGE"
  pull_base_image && return 0
  diagnose_registry
}

# Purpose: add a systemd unit so the stack comes back after a reboot.
install_unit() {
  local docker_bin
  docker_bin="$(command -v docker)"
  cat > "$UNIT_PATH" <<EOF
[Unit]
Description=Shared Text Editor (Docker Compose)
Requires=docker.service
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
RemainAfterExit=yes
WorkingDirectory=$SCRIPT_DIR
ExecStart=$docker_bin compose up -d
ExecStop=$docker_bin compose down
TimeoutStartSec=0

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable "$UNIT_NAME" >/dev/null 2>&1
  log "systemd unit $UNIT_NAME installed and enabled."
}

run_smoke() {
  log "Running smoke tests against the new deployment."
  if bash scripts/smoke.sh; then
    log "Smoke tests passed."
  else
    die "Smoke tests failed. Check the app logs with: docker compose logs app"
  fi
}

ensure_docker

if [ "$RESET" -eq 1 ]; then
  do_reset
fi

ensure_env
ensure_data_dirs
ensure_base_image

log "Building and starting the container."
docker compose build
docker compose up -d

install_unit

APP_PORT="$(grep -E '^APP_PORT=' .env | tail -1 | cut -d= -f2 || true)"
APP_PORT="${APP_PORT:-3000}"
export APP_PORT

run_smoke

log "Install complete."
log "Open:            http://localhost:$APP_PORT"
log "User data:       $SCRIPT_DIR/data/user"
log "App data:        $SCRIPT_DIR/data/app"
log "App logs:        docker compose logs -f app"
log "Install log:     $SCRIPT_DIR/$LOG_FILE"
