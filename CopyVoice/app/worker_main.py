"""Job worker. BLUF: claims jobs from the sqlite queue; each job runs in a fresh
subprocess (app.job_runner) so GPU memory and CUDA state are fully reclaimed on exit.

Usage: python -m app.worker_main
"""

import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

from app.config import get_settings
from app.constants import JobType
from app.db import (
    claim_next_job,
    get_conn,
    get_job,
    new_id,
    set_meta,
    update_job,
    utcnow,
)
from app.logging_setup import setup_logging
# tts_engines is referenced by the job handlers, which run inside the child process
# (app.job_runner); imported here so HANDLERS can use it from this module's namespace.
from app.services import models_sync, tts_engines  # noqa: F401

RUNNING = True


def _stop(_sig, _frame) -> None:
    global RUNNING
    RUNNING = False


def _mark_payload_failed(conn, job_type: str, payload: dict) -> None:
    """Unblock dependent rows when a job fails. BLUF: a crashed run/dataset must not
    stay 'running'/'preparing' forever, or the API refuses to start new ones."""
    if job_type == JobType.TRAIN.value and payload.get("run_id"):
        conn.execute(
            "UPDATE runs SET status='failed', finished_at=? WHERE id=? AND status='running'",
            (utcnow(), payload["run_id"]),
        )
    elif job_type == JobType.DATASET_PREP.value and payload.get("dataset_id"):
        conn.execute(
            "UPDATE datasets SET status='failed' WHERE id=? AND status='preparing'",
            (payload["dataset_id"],),
        )


def _reap_stale(conn, logger) -> None:
    """Single-worker deployment: any 'running' job at startup belonged to a dead
    worker and will never finish. Fail it (and its run/dataset) so the UI unblocks."""
    rows = conn.execute("SELECT id, payload, type FROM jobs WHERE status='running'").fetchall()
    for row in rows:
        payload = json.loads(row["payload"])
        update_job(conn, row["id"], status="failed", error="worker restarted before completion")
        _mark_payload_failed(conn, row["type"], payload)
        logger.warning("reaped stale job %s (%s)", row["id"], row["type"])


def _job_dataset_prep(conn, job, payload, settings, logger) -> dict:
    from app.services.prep import run_prep

    dataset_id = payload["dataset_id"]
    raw_dir = settings.datasets_dir / dataset_id / "raw_uploads"
    work_dir = settings.datasets_dir / dataset_id
    if not raw_dir.is_dir():
        raise FileNotFoundError(f"raw uploads missing for dataset {dataset_id}")

    def cb(percent: float) -> None:
        update_job(conn, job["id"], progress=percent)

    conn.execute("DELETE FROM segments WHERE dataset_id=?", (dataset_id,))
    stats, rows = run_prep(raw_dir, work_dir, settings, logger, progress_cb=cb)
    for row in rows:
        conn.execute(
            "INSERT INTO segments (id, dataset_id, file, text, duration, included,"
            " created_at) VALUES (?,?,?,?,?,1,?)",
            (new_id(), dataset_id, row.file, row.text, row.duration, utcnow()),
        )
    from app.services.prep import dataset_status

    conn.execute(
        "UPDATE datasets SET status=?, stats=? WHERE id=?",
        (
            dataset_status(stats),
            json.dumps(
                {
                    "files_total": stats.files_total,
                    "files_failed": stats.files_failed,
                    "duration_in": round(stats.duration_in, 2),
                    "segments": stats.segments,
                    "duration_out": round(stats.duration_out, 2),
                    "warnings": stats.warnings[:50],
                },
                ensure_ascii=False,
            ),
            dataset_id,
        ),
    )
    return {"segments": stats.segments, "duration_out": round(stats.duration_out, 2)}


def _job_train(conn, job, payload, settings, logger) -> dict:
    from app.services import training

    run_id = payload["run_id"]
    run_dir = settings.runs_dir / run_id
    run_dir.mkdir(parents=True, exist_ok=True)
    summary = training.train_xtts(
        dataset_dir=settings.datasets_dir / payload["dataset_id"],
        run_dir=run_dir,
        base_model_dir=settings.models_dir / "xtts_v2",
        params=payload["params"],
        models_dir=settings.models_dir,
        logger=logger,
    )
    ckpts = training.scan_checkpoints(run_dir)
    for c in ckpts:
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
    conn.execute(
        "UPDATE runs SET status='succeeded', finished_at=? WHERE id=?",
        (utcnow(), run_id),
    )
    return summary


def _job_synthesize(conn, job, payload, settings, logger) -> dict:
    from app.services import similarity

    out_id = new_id()
    out_path = settings.outputs_dir / f"{out_id}.wav"
    engine = payload["engine"]

    reference_wav = None
    ref_text = payload.get("ref_text") or None
    if payload.get("reference_id"):
        row = conn.execute(
            "SELECT file, ref_text FROM reference_voices WHERE id=?",
            (payload["reference_id"],),
        ).fetchone()
        if row is None:
            raise ValueError("reference not found")
        reference_wav = Path(row["file"])
        # Qwen voice clone needs the reference transcript; transcribe once on
        # first use (Russian, faster-whisper) and cache it on the row.
        if engine == "qwen_zero" and not ref_text and not row["ref_text"]:
            from app.services.prep import transcribe_file

            ref_text = transcribe_file(reference_wav, settings, logger)
            conn.execute(
                "UPDATE reference_voices SET ref_text=? WHERE id=?",
                (ref_text, payload["reference_id"]),
            )
            logger.info("transcribed reference %s (%d chars)", payload["reference_id"], len(ref_text))
        elif engine == "qwen_zero" and not ref_text:
            ref_text = row["ref_text"]

    checkpoint = None
    if payload.get("checkpoint_id"):
        row = conn.execute(
            "SELECT path FROM checkpoints WHERE id=?", (payload["checkpoint_id"],)
        ).fetchone()
        if row is None:
            raise ValueError("checkpoint not found")
        checkpoint = Path(row["path"])

    tts_engines.synthesize(
        engine,
        payload["text"],
        out_path,
        reference_wav=reference_wav,
        ref_text=ref_text,
        checkpoint=checkpoint,
        language=payload.get("language", "ru"),
        models_dir=settings.models_dir,
    )

    sim = None
    if reference_wav is not None:
        try:
            sim = round(
                similarity.cosine_similarity(reference_wav, out_path, settings.models_dir),
                4,
            )
        except Exception as exc:  # scoring must never fail the job
            logger.warning("similarity scoring failed: %s", exc)

    conn.execute(
        "INSERT INTO outputs (id, job_id, text, engine, reference_id, checkpoint_id,"
        " file, similarity, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
        (
            out_id,
            job["id"],
            payload["text"],
            engine,
            payload.get("reference_id"),
            payload.get("checkpoint_id"),
            str(out_path),
            sim,
            utcnow(),
        ),
    )
    return {"output_id": out_id, "file": f"/api/files/outputs/{out_id}.wav",
            "similarity": sim}


HANDLERS = {
    JobType.DATASET_PREP.value: _job_dataset_prep,
    JobType.TRAIN.value: _job_train,
    JobType.SYNTHESIZE.value: _job_synthesize,
}


def main() -> None:
    settings = get_settings()
    logger = setup_logging(
        settings.logs_dir,
        settings.log_level,
        settings.log_max_mb_per_file,
        settings.log_max_total_mb,
        settings.log_backup_count,
        "worker",
    )
    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)

    worker_id = f"{os.uname().nodename}-{os.getpid()}"
    conn = get_conn(settings.db_path)
    pidfile = settings.data_dir / "tmp" / "worker.pid"
    pidfile.write_text(str(os.getpid()), encoding="ascii")
    logger.info("worker %s starting", worker_id)
    _reap_stale(conn, logger)
    try:
        import torch

        if torch.cuda.is_available():
            set_meta(conn, "worker:gpu", torch.cuda.get_device_name(0))
        else:
            set_meta(conn, "worker:gpu", "cuda not available - check GPU passthrough")
    except Exception:
        set_meta(conn, "worker:gpu", "unknown - torch not importable")

    while RUNNING:
        try:
            needed = ("xtts_v2",)
            if not all(models_sync.is_complete(settings.models_dir, k) for k in needed):
                models_sync.ensure_models(settings.models_dir, settings, needed, logger)
            set_meta(conn, "worker:last_beat", utcnow())
            row = claim_next_job(conn, worker_id)
            if row is None:
                time.sleep(settings.worker_poll_seconds)
                continue
            job_id = row["id"]
            job_type = row["type"]
            payload = json.loads(row["payload"])
            logger.info("job %s (%s) claimed; spawning child process", job_id, job_type)
            update_job(conn, job_id, progress=1.0)
            try:
                # Each job runs in a fresh process (see app/job_runner.py): the OS
                # reclaims all GPU memory and CUDA state on exit, and a CUDA OOM can
                # never poison the next job.
                proc = subprocess.run([sys.executable, "-m", "app.job_runner", job_id])
                set_meta(conn, "worker:last_beat", utcnow())
                final = get_job(conn, job_id)
                if final["status"] == "running":
                    # child vanished without updating the row
                    update_job(conn, job_id, status="failed",
                               error=f"job subprocess exited rc={proc.returncode}")
                    _mark_payload_failed(conn, job_type, payload)
            except Exception as exc:  # spawn itself failed
                logger.error("job %s spawn error: %s", job_id, exc)
                update_job(conn, job_id, status="failed",
                           error=f"spawn failed: {exc}"[:500])
                _mark_payload_failed(conn, job_type, payload)
        except Exception as exc:
            logger.error("worker loop error: %s", exc)
            time.sleep(5)
    pidfile.unlink(missing_ok=True)
    logger.info("worker stopped")


if __name__ == "__main__":
    main()
