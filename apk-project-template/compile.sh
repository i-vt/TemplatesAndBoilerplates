#!/usr/bin/env bash
#
# Compile the template into a timestamped APK via Docker:
#
#   ./compile.sh
#   -> data/app-debug-YYYYMMDD-HHMMSS.apk
#
# The Docker image (Dockerfile) contains JDK 17 + Android SDK 34; the actual
# compilation happens in build-apk.sh inside the container.
set -euo pipefail

cd "$(dirname "$0")"

DOCKER="${DOCKER:-docker}"
IMAGE="apk-builder:local"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
OUT="data/app-debug-${TIMESTAMP}.apk"

mkdir -p data

echo "==> Building Docker image '$IMAGE'"
"$DOCKER" build -t "$IMAGE" .

echo "==> Compiling APK in container"
# --user keeps build/ artifacts owned by you instead of root.
# HOME=/tmp gives javac/keytool a writable home for any user id.
"$DOCKER" run --rm \
    --user "$(id -u):$(id -g)" \
    -e HOME=/tmp \
    -v "$PWD:/project" -w /project \
    "$IMAGE" bash build-apk.sh

cp build/app-debug.apk "$OUT"
echo
echo "==> APK written to $OUT"
