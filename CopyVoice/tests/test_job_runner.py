"""Job runner CLI tests. BLUF: usage errors exit 2; unknown job exits non-zero."""

import subprocess
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]


def test_usage_error_exits_2():
    proc = subprocess.run(
        [sys.executable, "-m", "app.job_runner"],
        cwd=PROJECT_ROOT,
        capture_output=True,
        text=True,
    )
    assert proc.returncode == 2
    assert "usage" in proc.stderr


def test_unknown_job_exits_nonzero():
    proc = subprocess.run(
        [sys.executable, "-m", "app.job_runner", "doesnotexist"],
        cwd=PROJECT_ROOT,
        capture_output=True,
        text=True,
    )
    assert proc.returncode == 1
