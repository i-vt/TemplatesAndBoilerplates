"""Training run endpoints. BLUF: start XTTS fine-tune, list runs and checkpoints."""

import json
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException

from app.config import get_settings
from app.constants import JobType
from app.db import create_job, new_id, utcnow
from app.deps import get_db
from app.schemas import TrainRequest

router = APIRouter(tags=["runs"])


@router.post("/runs")
async def start_run(body: TrainRequest, db=Depends(get_db)):
    settings = get_settings()
    ds = db.execute(
        "SELECT status FROM datasets WHERE id=?", (body.dataset_id,)
    ).fetchone()
    if ds is None:
        raise HTTPException(404, "dataset not found")
    if ds["status"] != "ready":
        raise HTTPException(409, "dataset is not ready yet")
    count = db.execute(
        "SELECT COUNT(*) AS n FROM segments WHERE dataset_id=? AND included=1",
        (body.dataset_id,),
    ).fetchone()["n"]
    if count < 10:
        raise HTTPException(400, f"dataset has only {count} included segments (min 10)")
    if db.execute(
        "SELECT 1 FROM runs WHERE status='running' LIMIT 1"
    ).fetchone():
        raise HTTPException(409, "another training run is already in progress")
    run_id = new_id()
    params = {
        "epochs": body.epochs,
        "batch_size": body.batch_size,
        "eval_batch_size": body.eval_batch_size,
        "lr": body.lr,
        "save_step": body.save_step,
    }
    db.execute(
        "INSERT INTO runs (id, name, dataset_id, params, status, created_at)"
        " VALUES (?,?,?,?,?,?)",
        (run_id, body.name, body.dataset_id, json.dumps(params), "running", utcnow()),
    )
    job_id = create_job(
        db, JobType.TRAIN.value, {"run_id": run_id, "dataset_id": body.dataset_id,
                                  "params": params}
    )
    return {"run_id": run_id, "job_id": job_id, "included_segments": count}


@router.get("/runs")
async def list_runs(db=Depends(get_db)):
    rows = db.execute("SELECT * FROM runs ORDER BY created_at DESC").fetchall()
    out = []
    for r in rows:
        ckpts = db.execute(
            "SELECT id, step, created_at FROM checkpoints WHERE run_id=? ORDER BY step",
            (r["id"],),
        ).fetchall()
        job = db.execute(
            "SELECT status, error FROM jobs WHERE type=? AND"
            " json_extract(payload,'$.run_id')=? ORDER BY created_at DESC LIMIT 1",
            (JobType.TRAIN.value, r["id"]),
        ).fetchone()
        out.append(
            {
                "id": r["id"],
                "name": r["name"],
                "dataset_id": r["dataset_id"],
                "params": json.loads(r["params"]),
                "status": r["status"],
                "error": job["error"] if job else None,
                "created_at": r["created_at"],
                "finished_at": r["finished_at"],
                "checkpoints": [
                    {"id": c["id"], "step": c["step"], "created_at": c["created_at"]}
                    for c in ckpts
                ],
            }
        )
    return {"runs": out}


@router.get("/runs/{run_id}/progress")
async def run_progress(run_id: str, db=Depends(get_db)):
    settings = get_settings()
    row = db.execute("SELECT id FROM runs WHERE id=?", (run_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "run not found")
    progress_file = settings.runs_dir / run_id / "progress.json"
    data = None
    if progress_file.exists():
        try:
            data = json.loads(progress_file.read_text(encoding="ascii"))
        except (OSError, json.JSONDecodeError):
            data = None
    job = db.execute(
        "SELECT status, progress FROM jobs WHERE type=? AND json_extract(payload,'$.run_id')=?"
        " ORDER BY created_at DESC LIMIT 1",
        (JobType.TRAIN.value, run_id),
    ).fetchone()
    # Live view: periodic checkpoints exist on disk mid-run; the DB registration in
    # the worker only happens after fit() returns.
    from app.services.training import scan_checkpoints

    ckpts = [
        {"step": c["step"], "path": c["path"]}
        for c in scan_checkpoints(settings.runs_dir / run_id)
    ]
    return {
        "progress_file": data,
        "job_status": job["status"] if job else None,
        "job_progress": job["progress"] if job else None,
        "checkpoints": ckpts,
    }
