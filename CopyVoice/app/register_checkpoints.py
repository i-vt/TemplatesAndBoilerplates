"""Registers on-disk checkpoints of a run into the database.

BLUF: after an interrupted run (stopped container, crash), checkpoints exist on disk
but the worker only registers them after a completed fit(). This command scans the run
directory and inserts any checkpoint files the DB does not know about yet, so the
Synthesize and Compare pages can use them.

Usage: python -m app.register_checkpoints <run_id>
"""

import sys
from pathlib import Path

from app.config import get_settings
from app.db import get_conn, new_id, utcnow
from app.services.training import scan_checkpoints


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: python -m app.register_checkpoints <run_id>", file=sys.stderr)
        return 2
    run_id = sys.argv[1]
    settings = get_settings()
    conn = get_conn(settings.db_path)
    run = conn.execute("SELECT id FROM runs WHERE id=?", (run_id,)).fetchone()
    if run is None:
        print(f"run not found: {run_id}", file=sys.stderr)
        return 1
    checkpoints = scan_checkpoints(settings.runs_dir / run_id)
    if not checkpoints:
        print(f"no checkpoint files found under {settings.runs_dir / run_id}", file=sys.stderr)
        return 1
    added = 0
    for c in checkpoints:
        dup = conn.execute(
            "SELECT 1 FROM checkpoints WHERE run_id=? AND path=?",
            (run_id, c["path"]),
        ).fetchone()
        if dup:
            continue
        conn.execute(
            "INSERT INTO checkpoints (id, run_id, step, path, created_at)"
            " VALUES (?,?,?,?,?)",
            (new_id(), run_id, c["step"], c["path"], utcnow()),
        )
        cfg = Path(c["path"]).parent / "config.json"
        status = "ok" if cfg.exists() else "MISSING config.json (inference will fail)"
        print(f"registered step {c['step']}: {c['path']} [{status}]")
        added += 1
    print(f"done: {added} checkpoint(s) registered for run {run_id}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
