"""File serving. BLUF: serve audio from ./data with strict path validation (no traversal)."""

from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse

from app.config import get_settings
from app.deps import get_db

router = APIRouter(tags=["files"])

CONTENT_TYPES = {
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".mp3": "audio/mpeg",
}


def _safe(path: Path) -> Path:
    """Resolve and require the path to stay under the data dir."""
    settings = get_settings()
    resolved = path.resolve()
    root = settings.data_dir.resolve()
    if root not in resolved.parents and resolved != root:
        raise HTTPException(403, "forbidden path")
    if not resolved.is_file():
        raise HTTPException(404, "file not found")
    return resolved


@router.get("/files/outputs/{name}")
async def output_file(name: str):
    settings = get_settings()
    safe_name = Path(name).name
    path = _safe(settings.outputs_dir / safe_name)
    return FileResponse(path, media_type=CONTENT_TYPES.get(path.suffix, "application/octet-stream"))


@router.get("/files/references/{name}")
async def reference_file(name: str):
    settings = get_settings()
    safe_name = Path(name).name
    path = _safe(settings.references_dir / safe_name)
    return FileResponse(path, media_type=CONTENT_TYPES.get(path.suffix, "application/octet-stream"))


@router.get("/files/dataset/{dataset_id}/{name}")
async def segment_file(dataset_id: str, name: str, db=Depends(get_db)):
    settings = get_settings()
    safe_name = Path(name).name
    safe_ds = Path(dataset_id).name
    path = _safe(settings.datasets_dir / safe_ds / "segments" / safe_name)
    return FileResponse(path, media_type="audio/wav")
