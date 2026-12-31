#!/usr/bin/env bash
# Voice Clone Lab installer for Debian 12/13. Run as root.
# BLUF: installs docker/compose/nvidia-container-toolkit if missing, builds, starts,
# and configures the app to SURVIVE REBOOTS (docker enabled at boot + containers
# restart=unless-stopped). Creates .env from .env.example if missing.
# Usage: ./install.sh [--reset --yes]
#   --reset --yes  full reset first (via reset.sh --clean): deletes ./data
set -euo pipefail

cd "$(dirname "$0")"

RESET=0
ASSUME_YES=0
for arg in "$@"; do
  case "$arg" in
    --reset) RESET=1 ;;
    --yes) ASSUME_YES=1 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

log() { printf '[install] %s\n' "$*"; }

need_root() {
  if [ "$(id -u)" -ne 0 ]; then
    echo "This script must run as root (per README deployment rules)." >&2
    exit 1
  fi
}

ensure_env() {
  if [ ! -f .env ]; then
    cp .env.example .env
    log "created .env from .env.example"
  fi
  # reboot persistence: compose reads this for the containers' restart policy
  if ! grep -q '^VCL_RESTART=' .env; then
    printf 'VCL_RESTART=unless-stopped\n' >> .env
    log "set VCL_RESTART=unless-stopped in .env (survives reboot)"
  fi
}

ensure_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    log "installing docker.io"
    apt-get update
    DEBIAN_FRONTEND=noninteractive apt-get install -y docker.io
  fi
  systemctl enable --now docker >/dev/null 2>&1 || true
  if ! docker compose version >/dev/null 2>&1; then
    log "installing docker compose plugin (Docker official repo)"
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
    . /etc/os-release
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian ${VERSION_CODENAME} stable" > /etc/apt/sources.list.d/docker.list
    apt-get update
    DEBIAN_FRONTEND=noninteractive apt-get install -y docker-compose-plugin
  fi
}

ensure_nvidia_toolkit() {
  if ! command -v nvidia-ctk >/dev/null 2>&1; then
    log "installing nvidia-container-toolkit"
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://nvidia.github.io/libnvidia-container/gpgkey -o /etc/apt/keyrings/nvidia.asc
    chmod a+r /etc/apt/keyrings/nvidia.asc
    . /etc/os-release
    curl -fsSL "https://nvidia.github.io/libnvidia-container/stable/deb/nvidia-container-toolkit.list" \
      | sed "s#deb https://#deb [signed-by=/etc/apt/keyrings/nvidia.asc] https://#" > /etc/apt/sources.list.d/nvidia-container-toolkit.list
    apt-get update
    DEBIAN_FRONTEND=noninteractive apt-get install -y nvidia-container-toolkit
  fi
  # Always make sure the nvidia runtime is registered, even if the toolkit
  # was already installed before this script ran.
  if ! docker info --format '{{json .Runtimes}}' 2>/dev/null | grep -q nvidia; then
    log "registering the nvidia container runtime with docker"
    nvidia-ctk runtime configure --runtime=docker
    systemctl restart docker
  fi
}

gpu_smoke() {
  if ! docker info >/dev/null 2>&1; then
    echo "Docker daemon is not reachable after install." >&2
    exit 1
  fi
  if ! docker run --rm --gpus all voice-clone-lab:0.1.0 python3 -c \
      "import os, sys; sys.exit(0 if os.path.exists('/dev/nvidia0') else 1)" \
      >/dev/null 2>&1; then
    echo "WARNING: /dev/nvidia0 not visible in the container." >&2
    echo "Run: nvidia-ctk runtime configure --runtime=docker && systemctl restart docker" >&2
    return 0
  fi
  if docker run --rm --gpus all voice-clone-lab:0.1.0 python3 -c \
      "import torch; assert torch.cuda.is_available(), 'torch CUDA init failed'" \
      >/dev/null 2>&1; then
    log "GPU passthrough OK"
  else
    echo "WARNING: GPU device is visible but torch cannot use it." >&2
    echo "This image ships torch built for CUDA 12.4 (works with driver 550.x)." >&2
    nvidia-smi 2>/dev/null | grep -o 'CUDA Version: [0-9.]*' || true
    echo "Host driver newer than 12.4? Then rebuild without the cu124 pin." >&2
  fi
}

wait_web() {
  local port
  port="$(grep -E '^APP_PORT=' .env | cut -d= -f2)"
  port="${port:-8500}"
  for _ in $(seq 1 60); do
    if curl -fsS "http://127.0.0.1:${port}/healthz" >/dev/null 2>&1; then
      log "web interface is up on http://127.0.0.1:${port}"
      return 0
    fi
    sleep 2
  done
  echo "Web interface did not become healthy in time. Check: docker compose logs" >&2
  return 1
}

need_root

if [ "$RESET" -eq 1 ]; then
  if [ "$ASSUME_YES" -ne 1 ]; then
    echo "--reset requires --yes (it deletes all user data under ./data)." >&2
    exit 2
  fi
  # docker may not exist yet on a fresh machine - reset.sh needs it, so fall back
  # to a plain data wipe in that case.
  if command -v docker >/dev/null 2>&1; then
    ./reset.sh --clean --yes
  else
    log "no docker yet; deleting ./data directly"
    rm -rf ./data
  fi
fi

ensure_env
ensure_docker
ensure_nvidia_toolkit

log "building image (first build downloads several GB of ML dependencies)"
docker compose build

log "starting services (persistent: restart=unless-stopped)"
docker compose up -d

gpu_smoke
wait_web
log "done. Models download on first worker start (several GB, kept in ./data/models)."
