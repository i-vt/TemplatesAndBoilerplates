"""Synthesis endpoints. BLUF: one endpoint per job; results land in outputs history."""

from fastapi import APIRouter, Depends, HTTPException, Query

from app.constants import JobType
from app.db import create_job
from app.deps import get_db
from app.schemas import Engine, SynthesizeRequest

router = APIRouter(tags=["synthesize"])


def _validate_request(db, body: SynthesizeRequest) -> None:
    # every engine conditions on the reference voice (XTTS speaker conditioning,
    # Qwen voice clone) - a fine-tuned checkpoint still needs it
    if not body.reference_id:
        raise HTTPException(400, f"{body.engine} requires a reference voice")
    row = db.execute(
        "SELECT 1 FROM reference_voices WHERE id=?", (body.reference_id,)
    ).fetchone()
    if row is None:
        raise HTTPException(404, "reference not found")
    if body.engine == Engine.XTTS_FINETUNED:
        if not body.checkpoint_id:
            raise HTTPException(400, "xtts_finetuned requires a checkpoint")
        row = db.execute(
            "SELECT 1 FROM checkpoints WHERE id=?", (body.checkpoint_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(404, "checkpoint not found")


@router.post("/synthesize")
async def synthesize(body: SynthesizeRequest, db=Depends(get_db)):
    _validate_request(db, body)
    job_id = create_job(
        db,
        JobType.SYNTHESIZE.value,
        {
            "text": body.text,
            "engine": body.engine.value,
            "reference_id": body.reference_id,
            "checkpoint_id": body.checkpoint_id,
            "language": body.language,
        },
    )
    return {"job_id": job_id}


@router.get("/outputs")
async def list_outputs(limit: int = Query(default=100, ge=1, le=500), db=Depends(get_db)):
    rows = db.execute(
        "SELECT * FROM outputs ORDER BY created_at DESC LIMIT ?", (limit,)
    ).fetchall()
    return {
        "outputs": [
            {
                "id": r["id"],
                "engine": r["engine"],
                "text": r["text"],
                "reference_id": r["reference_id"],
                "checkpoint_id": r["checkpoint_id"],
                "file": f"/api/files/outputs/{r['id']}.wav",
                "similarity": r["similarity"],
                "created_at": r["created_at"],
            }
            for r in rows
        ]
    }
