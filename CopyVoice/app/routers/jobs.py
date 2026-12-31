"""Job endpoints. BLUF: list, poll, cancel queued jobs."""

import json

from fastapi import APIRouter, Depends, HTTPException, Query

from app.constants import TERMINAL_STATUSES
from app.deps import get_db

router = APIRouter(tags=["jobs"])


def _job_dict(row) -> dict:
    return {
        "id": row["id"],
        "type": row["type"],
        "status": row["status"],
        "progress": row["progress"],
        "payload": json.loads(row["payload"]),
        "result": json.loads(row["result"]) if row["result"] else None,
        "error": row["error"],
        "created_at": row["created_at"],
        "started_at": row["started_at"],
        "finished_at": row["finished_at"],
    }


@router.get("/jobs")
async def list_jobs(limit: int = Query(default=50, ge=1, le=200), db=Depends(get_db)):
    rows = db.execute(
        "SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?", (limit,)
    ).fetchall()
    return {"jobs": [_job_dict(r) for r in rows]}


@router.get("/jobs/{job_id}")
async def get_job(job_id: str, db=Depends(get_db)):
    row = db.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "job not found")
    return _job_dict(row)


@router.post("/jobs/{job_id}/cancel")
async def cancel_job(job_id: str, db=Depends(get_db)):
    row = db.execute("SELECT status FROM jobs WHERE id=?", (job_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "job not found")
    if row["status"] != "queued":
        raise HTTPException(409, "only queued jobs can be canceled")
    from app.db import update_job

    update_job(db, job_id, status="canceled")
    return {"ok": True}
