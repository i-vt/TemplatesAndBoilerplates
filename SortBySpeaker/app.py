"""
FastAPI backend for the Speaker Sorter.

Endpoints:
  GET    /                    → Web UI
  GET    /api/results         → Current results JSON
  POST   /api/process         → Start processing (runs in background)
  GET    /api/status          → Processing status
  GET    /api/audio/{name}    → Stream an audio file
  POST   /api/relabel         → Manually reassign a file's speaker
  POST   /api/recluster       → Re-run clustering with a different speaker count
  DELETE /api/files/{name}    → Delete an audio file + its result entry
  GET    /api/download        → Zip download (?speaker=N for one speaker, omit for all)
"""

import os
import json
import logging
import threading
import tempfile
import zipfile
from pathlib import Path
from contextlib import asynccontextmanager
from typing import Optional

from fastapi import FastAPI, HTTPException, BackgroundTasks
from fastapi.responses import FileResponse, HTMLResponse
from starlette.background import BackgroundTask

from processor import SpeakerProcessor, recluster_results, resolve_whisper_model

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
_processor_lock = threading.Lock()

processing_status = {
    "running": False,
    "phase": "",
    "current": 0,
    "total": 0,
    "current_file": "",
    "error": None,
    "models_loaded": False,
}


def get_processor() -> SpeakerProcessor:
    """
    Lazily load the ML models on first use.

    The first call downloads the models (several GB) — that previously
    happened inside server startup, which is why the page "loaded forever".
    Now the UI is served immediately and the models load when you press
    "Process Files", with visible progress.
    """
    global processor
    if processor is None:
        with _processor_lock:
            if processor is None:
                model = resolve_whisper_model(WHISPER_MODEL)
                log.info(
                    f"Loading ML models (whisper={model}, speakers={NUM_SPEAKERS}, "
                    f"device=gpu-if-available)..."
                )
                processor = SpeakerProcessor(
                    whisper_model=model,
                    num_speakers=NUM_SPEAKERS,
                    unknown_percentile=UNKNOWN_PERCENTILE,
                )
                processing_status["models_loaded"] = True
                log.info("Models ready.")
    return processor


def _progress(phase: str, current: int, total: int, filename: str):
    processing_status.update(
        phase=phase, current=current, total=total, current_file=filename
    )


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Models load lazily on the first /api/process — the UI comes up instantly.
    log.info("Speaker Sorter ready — open http://localhost:8000 (models load on first run).")
    yield


app = FastAPI(title="Speaker Sorter", version="1.1.0", lifespan=lifespan)

# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@app.get("/", response_class=HTMLResponse)
async def index():
    html_path = Path(__file__).parent / "templates" / "index.html"
    html = html_path.read_text(encoding="utf-8")
    return HTMLResponse(html.replace("__NUM_SPEAKERS__", str(NUM_SPEAKERS)))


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
    processing_status.update(
        running=True, error=None, phase="loading models", current=0, total=0
    )
    try:
        proc = get_processor()
        processing_status["phase"] = "starting"
        proc.process_directory(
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
    """Re-run speaker clustering with a different number of speakers (CPU-only)."""
    if processing_status["running"]:
        raise HTTPException(400, "Processing already in progress")
    if num_speakers < 1 or num_speakers > 20:
        raise HTTPException(400, "num_speakers must be between 1 and 20")
    try:
        return recluster_results(
            str(RESULTS_FILE),
            num_speakers=num_speakers,
            unknown_percentile=unknown_percentile,
        )
    except FileNotFoundError:
        raise HTTPException(404, "No results file found — process files first")
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.delete("/api/files/{filename}")
async def delete_file(filename: str):
    """
    Delete one audio file: removes it from the audio folder (if writable)
    and drops its entry from results.json.
    """
    if not filename or Path(filename).name != filename:
        raise HTTPException(400, "Invalid filename")
    file_deleted = False
    note = None
    fpath = AUDIO_DIR / filename
    try:
        if fpath.exists():
            fpath.unlink()
            file_deleted = True
    except OSError as e:
        note = (
            "Entry removed from results, but the file could not be deleted on disk "
            f"(is the audio folder mounted read-only?): {e}"
        )
    if RESULTS_FILE.exists():
        with open(RESULTS_FILE) as f:
            data = json.load(f)
        files = data.get("files", [])
        kept = [e for e in files if e["filename"] != filename]
        if len(kept) != len(files):
            data["files"] = kept
            data["total"] = len(kept)
            with open(RESULTS_FILE, "w") as f:
                json.dump(data, f, ensure_ascii=False)
    return {"ok": True, "file_deleted": file_deleted, "note": note}


def _numeric_key(k):
    s = str(k)
    if s.isdigit():
        return (0, int(s))
    try:
        return (0, float(s))
    except ValueError:
        return (1, s)


def _silent_unlink(path: str):
    try:
        os.unlink(path)
    except OSError:
        pass


@app.get("/api/download")
async def download_zip(speaker: Optional[int] = None):
    """
    Download audio as a zip. Pass ?speaker=N to get only that speaker's files
    (N = -1 for the "unknown" bucket); omit the parameter for all files.
    """
    if not RESULTS_FILE.exists():
        raise HTTPException(404, "No results yet")
    with open(RESULTS_FILE) as f:
        data = json.load(f)
    files = data.get("files", [])
    if speaker is not None:
        files = [e for e in files if e.get("speaker") == speaker]
    if not files:
        raise HTTPException(404, "No files match this speaker")
    files = sorted(files, key=lambda e: _numeric_key(e.get("sort_key", "")))

    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".zip")
    try:
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zf:
            for entry in files:
                p = AUDIO_DIR / entry["filename"]
                if p.exists():
                    zf.write(p, arcname=entry["filename"])
        tmp.close()
    except Exception:
        tmp.close()
        _silent_unlink(tmp.name)
        raise

    label = "all" if speaker is None else ("unknown" if speaker < 0 else f"speaker_{speaker + 1}")
    return FileResponse(
        tmp.name,
        media_type="application/zip",
        filename=f"speaker_sorter_{label}_{len(files)}files.zip",
        background=BackgroundTask(_silent_unlink, tmp.name),
    )
