"""Compare endpoint. BLUF: one synthesis job per engine (and per checkpoint), polled by the UI."""

from fastapi import APIRouter, Depends, HTTPException

from app.constants import JobType
from app.db import create_job
from app.deps import get_db
from app.schemas import CompareRequest, Engine

router = APIRouter(tags=["compare"])


@router.post("/compare")
async def compare(body: CompareRequest, db=Depends(get_db)):
    ref = db.execute(
        "SELECT id FROM reference_voices WHERE id=?", (body.reference_id,)
    ).fetchone()
    if ref is None:
        raise HTTPException(404, "reference not found")

    jobs: list[dict] = []

    def submit(engine: Engine, checkpoint_id: str | None, label: str) -> None:
        job_id = create_job(
            db,
            JobType.SYNTHESIZE.value,
            {
                "text": body.text,
                "engine": engine.value,
                "reference_id": body.reference_id,
                "checkpoint_id": checkpoint_id,
                "language": "ru",
            },
        )
        jobs.append({"job_id": job_id, "label": label, "engine": engine.value,
                     "checkpoint_id": checkpoint_id})

    for engine in body.engines:
        if engine == Engine.XTTS_FINETUNED:
            for ckpt_id in body.checkpoint_ids:
                row = db.execute(
                    "SELECT step FROM checkpoints WHERE id=?", (ckpt_id,)
                ).fetchone()
                if row is None:
                    raise HTTPException(404, f"checkpoint {ckpt_id} not found")
                step = row["step"]
                label = "fine-tuned best" if step >= 10**9 else f"fine-tuned step {step}"
                submit(engine, ckpt_id, label)
        else:
            submit(engine, None, engine.value)
    return {"jobs": jobs, "text": body.text, "reference_id": body.reference_id}
