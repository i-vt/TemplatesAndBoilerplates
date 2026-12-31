#!/usr/bin/env bash
# Run the test suite on a bare-metal dev machine. BLUF: installs dev deps if pytest is missing.
set -euo pipefail
cd "$(dirname "$0")"

if ! python3 -c "import pytest, fastapi, httpx" >/dev/null 2>&1; then
  echo "[tests] installing dev dependencies"
  python3 -m pip install -r requirements-dev.txt
fi

exec python3 -m pytest tests/ -q
