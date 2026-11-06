# compile.ps1 — Windows equivalent of compile.sh.
# Requires Docker Desktop (WSL2 backend). Run from the project folder in PowerShell:
#
#   .\compile.ps1
#
# Produces: data/app-debug-<yyyyMMdd-HHmmss>.apk
$ErrorActionPreference = 'Stop'

$IMAGE = "apk-builder:local"
$TIMESTAMP = Get-Date -Format "yyyyMMdd-HHmmss"
$OUT = "data/app-debug-$TIMESTAMP.apk"

New-Item -ItemType Directory -Force data | Out-Null

Write-Host "==> Building Docker image '$IMAGE'"
docker build -t $IMAGE .

Write-Host "==> Compiling APK in container"
docker run --rm -v "${PWD}:/project" -w /project $IMAGE bash build-apk.sh

Copy-Item build/app-debug.apk $OUT
Write-Host ""
Write-Host "==> APK written to $OUT"
