"""Dataset endpoints. BLUF: upload raw audio, prepare (transcribe+split), manage segments."""

import json
import shutil
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import JSONResponse

from app.config import get_settings
from app.db import create_job, get_conn, new_id, utcnow
from app.deps import get_db
from app.schemas import PrepRequest
from app.security import save_upload_streamed, sniff_audio, sniff_head
from app.constants import JobType

router = APIRouter(tags=["datasets"])


def _rewrite_metadata(db, dataset_id: str) -> None:
    settings = get_settings()
    rows = db.execute(
        "SELECT file, text FROM segments WHERE dataset_id=? AND included=1 ORDER BY file",
        (dataset_id,),
    ).fetchall()
    meta = settings.datasets_dir / dataset_id / "metadata.csv"
    meta.parent.mkdir(parents=True, exist_ok=True)
    meta.write_text(
        "\n".join(f"{r['file']}|{r['text']}" for r in rows) + "\n", encoding="utf-8"
    )


@router.post("/datasets")
async def create_dataset(
    name: str = Form(min_length=1, max_length=120),
    files: list[UploadFile] = File(...),
    db=Depends(get_db),
):
    settings = get_settings()
    if not files:
        raise HTTPException(400, "no files uploaded")
    dataset_id = new_id()
    raw_dir = settings.datasets_dir / dataset_id / "raw_uploads"
    raw_dir.mkdir(parents=True, exist_ok=True)
    saved = 0
    try:
        for f in files:
            if not f.filename:
                continue
            dest = raw_dir / Path(f.filename).name
            # same stem uploaded with different extensions would collide after
            # the magic-byte rename (a.wav + a.ogg both sniffing as wav)
            if dest.exists():
                n = 1
                while dest.with_name(f"{dest.stem}_{n}{dest.suffix}").exists():
                    n += 1
                dest = dest.with_name(f"{dest.stem}_{n}{dest.suffix}")
            await save_upload_streamed(
                f, dest, settings.upload_max_mb * 1024 * 1024,
                validate_head=sniff_head,
            )
            real = sniff_audio(dest)
            if real is None:
                dest.unlink(missing_ok=True)
                raise HTTPException(400, f"{f.filename}: unsupported or corrupted audio file")
            if real != dest.suffix.lower():
                dest.rename(dest.with_suffix(real))
            saved += 1
        if saved == 0:
            raise HTTPException(400, "no valid audio files")
    except BaseException:
        # do not leave half-uploaded datasets behind on any failure
        shutil.rmtree(raw_dir.parent, ignore_errors=True)
        raise
    db.execute(
        "INSERT INTO datasets (id, name, status, created_at) VALUES (?,?,?,?)",
        (dataset_id, name, "preparing", utcnow()),
    )
    job_id = create_job(
        db, JobType.DATASET_PREP.value, {"dataset_id": dataset_id}
    )
    return JSONResponse(
        {"dataset_id": dataset_id, "job_id": job_id, "files_saved": saved}, status_code=201
    )


@router.get("/datasets")
async def list_datasets(db=Depends(get_db)):
    rows = db.execute(
        "SELECT * FROM datasets ORDER BY created_at DESC"
    ).fetchall()
    out = []
    for r in rows:
        stats = json.loads(r["stats"]) if r["stats"] else None
        out.append(
            {
                "id": r["id"],
                "name": r["name"],
                "status": r["status"],
                "created_at": r["created_at"],
                "stats": stats,
            }
        )
    return {"datasets": out}


@router.get("/datasets/{dataset_id}/segments")
async def list_segments(dataset_id: str, db=Depends(get_db)):
    rows = db.execute(
        "SELECT * FROM segments WHERE dataset_id=? ORDER BY file",
        (dataset_id,),
    ).fetchall()
    return {
        "segments": [
            {
                "id": r["id"],
                "file": r["file"],
                "url": f"/api/files/dataset/{dataset_id}/{Path(r['file']).name}",
                "text": r["text"],
                "duration": r["duration"],
                "included": bool(r["included"]),
            }
            for r in rows
        ]
    }


@router.patch("/segments/{segment_id}")
async def update_segment(segment_id: str, body: dict, db=Depends(get_db)):
    row = db.execute(
        "SELECT dataset_id FROM segments WHERE id=?", (segment_id,)
    ).fetchone()
    if row is None:
        raise HTTPException(404, "segment not found")
    included = bool(body.get("included", True))
    db.execute(
        "UPDATE segments SET included=? WHERE id=?", (1 if included else 0, segment_id)
    )
    _rewrite_metadata(db, row["dataset_id"])
    return {"ok": True, "included": included}


@router.delete("/segments/{segment_id}")
async def delete_segment(segment_id: str, db=Depends(get_db)):
    row = db.execute(
        "SELECT dataset_id, file FROM segments WHERE id=?", (segment_id,)
    ).fetchone()
    if row is None:
        raise HTTPException(404, "segment not found")
    db.execute("DELETE FROM segments WHERE id=?", (segment_id,))
    settings = get_settings()
    (settings.datasets_dir / row["dataset_id"] / row["file"]).unlink(missing_ok=True)
    _rewrite_metadata(db, row["dataset_id"])
    return {"ok": True}


@router.get("/segments")
async def recent_segments(limit: int = 100, db=Depends(get_db)):
    """Recent included segments across ready datasets (for the reference picker)."""
    limit = min(max(int(limit), 1), 500)
    rows = db.execute(
        "SELECT s.id, s.file, s.text, s.duration, d.name AS dataset_name"
        " FROM segments s JOIN datasets d ON d.id = s.dataset_id"
        " WHERE d.status='ready' AND s.included=1"
        " ORDER BY s.created_at DESC LIMIT ?",
        (limit,),
    ).fetchall()
    return {
        "segments": [
            {
                "id": r["id"],
                "dataset_name": r["dataset_name"],
                "text": r["text"],
                "duration": r["duration"],
            }
            for r in rows
        ]
    }


@router.post("/datasets/{dataset_id}/rebuild")
async def rebuild_dataset(dataset_id: str, body: PrepRequest, db=Depends(get_db)):
    """Prepare again from the stored raw uploads (e.g. after .env segment tweaks)."""
    row = db.execute(
        "SELECT status FROM datasets WHERE id=?", (dataset_id,)
    ).fetchone()
    if row is None:
        raise HTTPException(404, "dataset not found")
    db.execute("UPDATE datasets SET status='preparing' WHERE id=?", (dataset_id,))
    job_id = create_job(db, JobType.DATASET_PREP.value, {"dataset_id": dataset_id})
    return {"job_id": job_id}
