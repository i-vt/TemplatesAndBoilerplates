"""
FastAPI backend for the Speaker Sorter.

Endpoints:
  GET  /                  → Web UI
  GET  /api/results       → Current results JSON
  POST /api/process       → Start processing (runs in background)
  GET  /api/status        → Processing status
  GET  /api/audio/{name}  → Stream an audio file
  POST /api/relabel       → Manually reassign a file's speaker
"""

import os
import json
import asyncio
import logging
from pathlib import Path
from contextlib import asynccontextmanager
from typing import Optional

from fastapi import FastAPI, HTTPException, BackgroundTasks
from fastapi.responses import JSONResponse, FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

from processor import SpeakerProcessor

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------
WHISPER_MODEL = os.getenv("WHISPER_MODEL", "base")
NUM_SPEAKERS = int(os.getenv("NUM_SPEAKERS", "3"))
UNKNOWN_PERCENTILE = float(os.getenv("UNKNOWN_PERCENTILE", "90"))
AUDIO_DIR = Path(os.getenv("AUDIO_DIR", "/data/audio"))
RESULTS_FILE = Path(os.getenv("RESULTS_FILE", "/data/results/results.json"))

# ---------------------------------------------------------------------------
# Global state
# ---------------------------------------------------------------------------
processor: Optional[SpeakerProcessor] = None
processing_status = {
    "running": False,
    "phase": "",
    "current": 0,
    "total": 0,
    "current_file": "",
    "error": None,
}


def _progress(phase: str, current: int, total: int, filename: str):
    processing_status.update(
        phase=phase, current=current, total=total, current_file=filename
    )


@asynccontextmanager
async def lifespan(app: FastAPI):
    global processor
    log.info("Loading ML models...")
    processor = SpeakerProcessor(
        whisper_model=WHISPER_MODEL,
        num_speakers=NUM_SPEAKERS,
        unknown_percentile=UNKNOWN_PERCENTILE,
    )
    log.info("Ready.")
    yield


app = FastAPI(title="Speaker Sorter", version="1.0.0", lifespan=lifespan)

# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@app.get("/", response_class=HTMLResponse)
async def index():
    html_path = Path(__file__).parent / "templates" / "index.html"
    return HTMLResponse(html_path.read_text(encoding="utf-8"))


@app.get("/api/results")
async def get_results():
    if not RESULTS_FILE.exists():
        return {"files": [], "total": 0}
    with open(RESULTS_FILE) as f:
        data = json.load(f)
    # Strip embeddings from API response (large, not needed by UI)
    for entry in data.get("files", []):
        entry.pop("embedding", None)
    return data


@app.get("/api/status")
async def get_status():
    return processing_status


@app.post("/api/process")
async def start_processing(background_tasks: BackgroundTasks):
    if processing_status["running"]:
        raise HTTPException(400, "Processing already in progress")
    background_tasks.add_task(_run_processing)
    return {"message": "Processing started"}


def _run_processing():
    processing_status.update(running=True, error=None, phase="starting", current=0, total=0)
    try:
        processor.process_directory(
            str(AUDIO_DIR), str(RESULTS_FILE), progress_callback=_progress
        )
        processing_status["phase"] = "done"
    except Exception as e:
        log.exception("Processing failed")
        processing_status["error"] = str(e)
        processing_status["phase"] = "error"
    finally:
        processing_status["running"] = False


@app.get("/api/audio/{filename:path}")
async def serve_audio(filename: str):
    fpath = AUDIO_DIR / filename
    if not fpath.exists() or not fpath.is_file():
        raise HTTPException(404, "File not found")
    # Determine content type
    ext = fpath.suffix.lower()
    media_types = {
        ".ogg": "audio/ogg",
        ".mp3": "audio/mpeg",
        ".wav": "audio/wav",
        ".flac": "audio/flac",
        ".m4a": "audio/mp4",
        ".aac": "audio/aac",
        ".opus": "audio/opus",
    }
    return FileResponse(fpath, media_type=media_types.get(ext, "application/octet-stream"))


@app.post("/api/relabel")
async def relabel(filename: str, speaker: int):
    """Manually reassign a file to a different speaker (-1 = unknown, 0/1/2 = speakers)."""
    if not RESULTS_FILE.exists():
        raise HTTPException(404, "No results yet")
    with open(RESULTS_FILE) as f:
        data = json.load(f)
    found = False
    for entry in data.get("files", []):
        if entry["filename"] == filename:
            entry["speaker"] = speaker
            found = True
            break
    if not found:
        raise HTTPException(404, f"File {filename} not in results")
    with open(RESULTS_FILE, "w") as f:
        json.dump(data, f, ensure_ascii=False)
    return {"ok": True}


@app.post("/api/recluster")
async def recluster(num_speakers: int = 3, unknown_percentile: float = 90):
    """Re-run speaker clustering with a different number of speakers."""
    if processing_status["running"]:
        raise HTTPException(400, "Processing already in progress")
    if num_speakers < 2 or num_speakers > 20:
        raise HTTPException(400, "num_speakers must be between 2 and 20")
    try:
        result = processor.recluster_from_results(
            str(RESULTS_FILE),
            num_speakers=num_speakers,
            unknown_percentile=unknown_percentile,
        )
        return result
    except FileNotFoundError:
        raise HTTPException(404, "No results file found — process files first")
    except ValueError as e:
        raise HTTPException(400, str(e))
