"""Reference voice endpoints. BLUF: upload a clean sample used for zero-shot cloning."""

import shutil
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app.config import get_settings
from app.db import new_id, utcnow
from app.deps import get_db
from app.security import save_upload_streamed, sniff_audio, sniff_head
from app.services.audio import probe_duration, transcode_wav

router = APIRouter(tags=["references"])


class FromSegmentRequest(BaseModel):
    segment_id: str = Field(min_length=1, max_length=64)


@router.post("/references")
async def create_reference(
    name: str = Form(min_length=1, max_length=120),
    file: UploadFile = File(...),
    db=Depends(get_db),
):
    settings = get_settings()
    ref_id = new_id()
    tmp = settings.data_dir / "tmp" / f"{ref_id}.bin"
    try:
        await save_upload_streamed(
            file, tmp, settings.upload_max_mb * 1024 * 1024,
            validate_head=sniff_head,
        )
        real = sniff_audio(tmp)
        if real is None:
            raise HTTPException(400, "unsupported or corrupted audio file")
        src = tmp.with_suffix(real)
        tmp.rename(src)
        out = settings.references_dir / f"{ref_id}.wav"
        try:
            transcode_wav(src, out)
            duration = probe_duration(out)
        finally:
            src.unlink(missing_ok=True)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    db.execute(
        "INSERT INTO reference_voices (id, name, file, duration, created_at) VALUES (?,?,?,?,?)",
        (ref_id, name, str(out), duration, utcnow()),
    )
    return {"id": ref_id, "name": name, "duration": duration,
            "url": f"/api/files/references/{ref_id}.wav"}


@router.post("/references/from_segment")
async def reference_from_segment(body: FromSegmentRequest, db=Depends(get_db)):
    """Use a prepared dataset segment as a reference voice.

    BLUF: segments are already clean 24 kHz clips, and prep already transcribed
    them - the segment text doubles as the Qwen voice-clone ref_text for free.
    """
    settings = get_settings()
    row = db.execute(
        "SELECT dataset_id, file, text FROM segments WHERE id=?", (body.segment_id,)
    ).fetchone()
    if row is None:
        raise HTTPException(404, "segment not found")
    src = settings.datasets_dir / row["dataset_id"] / row["file"]
    if not src.is_file():
        raise HTTPException(400, f"segment audio missing on disk: {src.name}")
    ref_id = new_id()
    out = settings.references_dir / f"{ref_id}.wav"
    shutil.copy2(src, out)
    duration = probe_duration(out)
    db.execute(
        "INSERT INTO reference_voices (id, name, file, duration, ref_text, created_at)"
        " VALUES (?,?,?,?,?,?)",
        (ref_id, src.stem, str(out), duration, row["text"][:5000], utcnow()),
    )
    return {"id": ref_id, "name": src.stem, "duration": duration,
            "url": f"/api/files/references/{ref_id}.wav", "ref_text": row["text"][:5000]}


@router.get("/references")
async def list_references(db=Depends(get_db)):
    rows = db.execute("SELECT * FROM reference_voices ORDER BY created_at DESC").fetchall()
    return {
        "references": [
            {
                "id": r["id"],
                "name": r["name"],
                "duration": r["duration"],
                "url": f"/api/files/references/{r['id']}.wav",
                "ref_text": r["ref_text"],
                "created_at": r["created_at"],
            }
            for r in rows
        ]
    }


@router.patch("/references/{ref_id}")
async def update_reference(ref_id: str, body: dict, db=Depends(get_db)):
    """Set or correct the reference transcript (used by Qwen voice clone)."""
    row = db.execute("SELECT id FROM reference_voices WHERE id=?", (ref_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "reference not found")
    ref_text = str(body.get("ref_text", ""))[:5000]
    db.execute("UPDATE reference_voices SET ref_text=? WHERE id=?", (ref_text, ref_id))
    return {"ok": True, "ref_text": ref_text}


@router.delete("/references/{ref_id}")
async def delete_reference(ref_id: str, db=Depends(get_db)):
    row = db.execute("SELECT file FROM reference_voices WHERE id=?", (ref_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "reference not found")
    db.execute("DELETE FROM reference_voices WHERE id=?", (ref_id,))
    Path(row["file"]).unlink(missing_ok=True)
    return {"ok": True}
