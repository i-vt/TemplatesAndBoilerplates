"""System status endpoints. BLUF: health, models, worker heartbeat, disk, log tail."""

import json
import shutil
import time
from collections import deque

from fastapi import APIRouter, Depends, HTTPException, Query

from app import __version__
from app.config import get_settings
from app.db import get_meta
from app.deps import START_TIME, get_db

router = APIRouter(tags=["system"])


@router.get("/system")
async def system_status(db=Depends(get_db)):
    settings = get_settings()
    usage = shutil.disk_usage(settings.data_dir)
    models = {}
    from app.services import models_sync

    try:
        models = models_sync.models_status(settings.models_dir)
    except OSError:
        models = {}
    return {
        "version": __version__,
        "uptime_seconds": round(time.time() - START_TIME, 1),
        "data_dir": str(settings.data_dir),
        "disk": {
            "total_mb": round(usage.total / (1024 * 1024), 1),
            "used_mb": round(usage.used / (1024 * 1024), 1),
            "free_mb": round(usage.free / (1024 * 1024), 1),
        },
        "models": models,
        "worker_last_beat": get_meta(db, "worker:last_beat"),
        "worker_gpu": get_meta(db, "worker:gpu"),
    }


@router.get("/logs")
async def log_tail(
    lines: int = Query(default=100, ge=1, le=1000),
    module: str = Query(default="worker", pattern="^(web|worker)$"),
):
    settings = get_settings()
    path = settings.logs_dir / f"{module}.log"
    if not path.exists():
        return {"module": module, "lines": []}
    # stream and keep only the last N lines - never read a multi-MB log whole
    tail: deque[str] = deque(maxlen=lines)
    with path.open(encoding="utf-8", errors="replace") as fh:
        for line in fh:
            tail.append(line.rstrip("\n"))
    data = list(tail)
    parsed = []
    for line in data:
        try:
            parsed.append(json.loads(line))
        except json.JSONDecodeError:
            parsed.append({"raw": line})
    return {"module": module, "lines": parsed}
