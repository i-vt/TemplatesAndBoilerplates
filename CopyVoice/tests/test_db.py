"""Storage and queue tests. BLUF: jobs claim atomically; statuses round-trip."""

from pathlib import Path

from app.db import (
    claim_next_job,
    create_job,
    get_conn,
    get_job,
    get_meta,
    set_meta,
    update_job,
)


def test_job_lifecycle(tmp_path: Path):
    conn = get_conn(tmp_path / "t.db")
    jid = create_job(conn, "synthesize", {"text": "hi"})
    row = get_job(conn, jid)
    assert row["status"] == "queued"
    assert row["progress"] == 0

    claimed = claim_next_job(conn, "w1")
    assert claimed["id"] == jid

    # second claim while running: nothing to claim
    assert claim_next_job(conn, "w2") is None

    update_job(conn, jid, progress=42.5)
    row = get_job(conn, jid)
    assert row["progress"] == 42.5
    assert row["status"] == "running"

    update_job(conn, jid, status="succeeded", result={"output_id": "x"})
    row = get_job(conn, jid)
    assert row["status"] == "succeeded"
    assert row["finished_at"] is not None
    import json

    assert json.loads(row["result"]) == {"output_id": "x"}


def test_fifo_order(tmp_path: Path):
    conn = get_conn(tmp_path / "t.db")
    import time

    a = create_job(conn, "synthesize", {})
    time.sleep(0.01)
    b = create_job(conn, "synthesize", {})
    first = claim_next_job(conn, "w")
    assert first["id"] == a
    update_job(conn, a, status="succeeded")
    second = claim_next_job(conn, "w")
    assert second["id"] == b


def test_failed_records_error(tmp_path: Path):
    conn = get_conn(tmp_path / "t.db")
    jid = create_job(conn, "train", {})
    claim_next_job(conn, "w")
    update_job(conn, jid, status="failed", error="boom")
    row = get_job(conn, jid)
    assert row["error"] == "boom"
    assert row["status"] == "failed"


def test_progress_clamped(tmp_path: Path):
    conn = get_conn(tmp_path / "t.db")
    jid = create_job(conn, "synthesize", {})
    update_job(conn, jid, progress=250.0)
    assert get_job(conn, jid)["progress"] == 100.0


def test_meta_roundtrip(tmp_path: Path):
    conn = get_conn(tmp_path / "t.db")
    set_meta(conn, "worker:last_beat", "2026-12-31T00:00:00+00:00")
    assert get_meta(conn, "worker:last_beat") == "2026-12-31T00:00:00+00:00"
    assert get_meta(conn, "missing") is None


def test_failed_job_unblocks_run_and_dataset(tmp_path: Path):
    """A crashed train job must mark its run failed, or new runs are refused."""
    from app.worker_main import _mark_payload_failed

    conn = get_conn(tmp_path / "t.db")
    from app.db import new_id, utcnow

    run_id, ds_id = new_id(), new_id()
    conn.execute(
        "INSERT INTO runs (id, name, dataset_id, params, status, created_at)"
        " VALUES (?,?,?,?,'running',?)",
        (run_id, "r", ds_id, "{}", utcnow()),
    )
    conn.execute(
        "INSERT INTO datasets (id, name, status, created_at) VALUES (?,?,?,?)",
        (ds_id, "d", "preparing", utcnow()),
    )
    _mark_payload_failed(conn, "train", {"run_id": run_id})
    _mark_payload_failed(conn, "dataset_prep", {"dataset_id": ds_id})
    assert conn.execute("SELECT status FROM runs WHERE id=?", (run_id,)).fetchone()[0] == "failed"
    assert conn.execute("SELECT status FROM datasets WHERE id=?", (ds_id,)).fetchone()[0] == "failed"
    # idempotent and scoped: finished runs are untouched
    _mark_payload_failed(conn, "train", {"run_id": run_id})
