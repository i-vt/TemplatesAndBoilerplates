"""Structured logging to ./data/logs. BLUF: JSON lines, local+UTC time, rotation with a total cap."""

import json
import logging
import logging.handlers
import sys
from datetime import datetime, timezone
from pathlib import Path


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "ts_utc": datetime.fromtimestamp(record.created, timezone.utc).isoformat(
                timespec="milliseconds"
            ),
            "ts_local": datetime.fromtimestamp(record.created).astimezone().isoformat(
                timespec="milliseconds"
            ),
            "level": record.levelname,
            "module": record.module,
            "message": record.getMessage(),
        }
        if record.exc_info and record.exc_info[0] is not None:
            payload["exception"] = self.formatException(record.exc_info)
        extra = getattr(record, "context", None)
        if isinstance(extra, dict):
            payload["context"] = extra
        return json.dumps(payload, ensure_ascii=False)


def _enforce_total_cap(logs_dir: Path, max_total_mb: int) -> None:
    """Delete oldest rotated files when the total size passes the cap."""
    files = sorted(logs_dir.glob("*.log*"), key=lambda p: p.stat().st_mtime)
    total = sum(p.stat().st_size for p in files)
    limit = max_total_mb * 1024 * 1024
    while total > limit and files:
        oldest = files.pop(0)
        size = oldest.stat().st_size
        try:
            oldest.unlink()
        except OSError:
            continue
        total -= size


def setup_logging(logs_dir: Path, level: str, max_mb_per_file: int, max_total_mb: int,
                  backup_count: int, module: str) -> logging.Logger:
    logs_dir.mkdir(parents=True, exist_ok=True)
    logger = logging.getLogger(module)
    logger.setLevel(level)
    logger.propagate = False
    if logger.handlers:
        return logger

    fmt = JsonFormatter()
    file_handler = logging.handlers.RotatingFileHandler(
        logs_dir / f"{module}.log",
        maxBytes=max_mb_per_file * 1024 * 1024,
        backupCount=backup_count,
        encoding="utf-8",
    )
    file_handler.setFormatter(fmt)
    stream_handler = logging.StreamHandler(sys.stdout)
    stream_handler.setFormatter(fmt)
    logger.addHandler(file_handler)
    logger.addHandler(stream_handler)

    try:
        _enforce_total_cap(logs_dir, max_total_mb)
    except OSError:
        logger.warning("log cap cleanup failed", exc_info=True)
    return logger


def get_logger(name: str) -> logging.Logger:
    return logging.getLogger(name)
