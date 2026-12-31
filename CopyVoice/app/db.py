"""SQLite storage and job queue. BLUF: stdlib sqlite3, parameterized queries, FIFO claim."""

import json
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

_local = threading.local()

SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    progress REAL NOT NULL DEFAULT 0,
    payload TEXT NOT NULL DEFAULT '{}',
    result TEXT,
    error TEXT,
    worker_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
);
CREATE TABLE IF NOT EXISTS datasets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'preparing',
    created_at TEXT NOT NULL,
    stats TEXT
);
CREATE TABLE IF NOT EXISTS segments (
    id TEXT PRIMARY KEY,
    dataset_id TEXT NOT NULL,
    file TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    duration REAL NOT NULL DEFAULT 0,
    included INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reference_voices (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    file TEXT NOT NULL,
    duration REAL NOT NULL DEFAULT 0,
    ref_text TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    dataset_id TEXT NOT NULL,
    params TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'running',
    created_at TEXT NOT NULL,
    finished_at TEXT
);
CREATE TABLE IF NOT EXISTS checkpoints (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    step INTEGER NOT NULL DEFAULT 0,
    path TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS outputs (
    id TEXT PRIMARY KEY,
    job_id TEXT,
    text TEXT NOT NULL,
    engine TEXT NOT NULL,
    reference_id TEXT,
    checkpoint_id TEXT,
    file TEXT NOT NULL,
    similarity REAL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, created_at);
CREATE INDEX IF NOT EXISTS idx_segments_dataset ON segments(dataset_id);
CREATE INDEX IF NOT EXISTS idx_checkpoints_run ON checkpoints(run_id);
CREATE INDEX IF NOT EXISTS idx_outputs_created ON outputs(created_at);
"""


def utcnow() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def get_conn(db_path: Path) -> sqlite3.Connection:
    key = str(db_path)
    conn = getattr(_local, key, None)
    if conn is None:
        # check_same_thread=False: FastAPI may hop the same request across
        # event-loop threads; each thread still gets its own connection below.
        conn = sqlite3.connect(
            str(db_path), timeout=30, isolation_level=None, check_same_thread=False
        )
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA foreign_keys=ON")
        conn.executescript(SCHEMA)
        _migrate(conn)
        setattr(_local, key, conn)
    return conn


def _migrate(conn: sqlite3.Connection) -> None:
    """Additive migrations for databases created by older app versions."""
    try:
        conn.execute(
            "ALTER TABLE reference_voices ADD COLUMN ref_text TEXT NOT NULL DEFAULT ''"
        )
    except sqlite3.OperationalError:
        pass  # column already exists


@contextmanager
def tx(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise


def new_id() -> str:
    return uuid.uuid4().hex[:12]


def create_job(conn: sqlite3.Connection, job_type: str, payload: dict) -> str:
    jid = new_id()
    now = utcnow()
    conn.execute(
        "INSERT INTO jobs (id, type, status, progress, payload, created_at, updated_at)"
        " VALUES (?,?,?,?,?,?,?)",
        (jid, job_type, "queued", 0.0, json.dumps(payload, ensure_ascii=False), now, now),
    )
    return jid


def claim_next_job(conn: sqlite3.Connection, worker_id: str) -> sqlite3.Row | None:
    with tx(conn):
        row = conn.execute(
            "SELECT * FROM jobs WHERE status='queued' ORDER BY created_at LIMIT 1"
        ).fetchone()
        if row is None:
            return None
        now = utcnow()
        cur = conn.execute(
            "UPDATE jobs SET status='running', worker_id=?, started_at=?, updated_at=?"
            " WHERE id=? AND status='queued'",
            (worker_id, now, now, row["id"]),
        )
        if cur.rowcount != 1:
            return None
    return row


def update_job(
    conn: sqlite3.Connection,
    job_id: str,
    *,
    progress: float | None = None,
    status: str | None = None,
    result: dict | None = None,
    error: str | None = None,
) -> None:
    sets = ["updated_at=?"]
    args: list[Any] = [utcnow()]
    if progress is not None:
        sets.append("progress=?")
        args.append(min(100.0, max(0.0, progress)))
    if status is not None:
        sets.append("status=?")
        args.append(status)
        if status in ("succeeded", "failed", "canceled"):
            sets.append("finished_at=?")
            args.append(utcnow())
    if result is not None:
        sets.append("result=?")
        args.append(json.dumps(result, ensure_ascii=False))
    if error is not None:
        sets.append("error=?")
        args.append(error)
    args.append(job_id)
    conn.execute(f"UPDATE jobs SET {', '.join(sets)} WHERE id=?", args)


def get_job(conn: sqlite3.Connection, job_id: str) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()


def list_jobs(conn: sqlite3.Connection, limit: int = 100) -> list[sqlite3.Row]:
    return conn.execute(
        "SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?", (limit,)
    ).fetchall()


def set_meta(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        "INSERT INTO meta (key, value) VALUES (?, ?)"
        " ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (key, value),
    )


def get_meta(conn: sqlite3.Connection, key: str) -> str | None:
    row = conn.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
    return row["value"] if row else None
