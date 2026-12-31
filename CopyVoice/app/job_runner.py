"""Runs one claimed job in a fresh process.

BLUF: one subprocess per job means the OS reclaims every byte of GPU memory and the
whole CUDA context when the job ends - whatever happened inside. After a CUDA OOM the
process-wide context can be silently corrupted, so reusing one long-lived process for
all jobs is not safe. Job startup costs one model load (~30-60 s for XTTS); the queue
is sequential anyway.

Usage: python -m app.job_runner <job_id>
Exit code 0 = succeeded, 1 = failed, 2 = usage error.
"""

import json
import os
import sys
import traceback

from app.config import get_settings
from app.db import get_conn, get_job, update_job
from app.logging_setup import setup_logging


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: python -m app.job_runner <job_id>", file=sys.stderr)
        return 2
    job_id = sys.argv[1]
    settings = get_settings()
    logger = setup_logging(
        settings.logs_dir,
        settings.log_level,
        settings.log_max_mb_per_file,
        settings.log_max_total_mb,
        settings.log_backup_count,
        "worker",
    )
    conn = get_conn(settings.db_path)
    row = get_job(conn, job_id)
    if row is None or row["status"] != "running":
        logger.error("job %s not in 'running' state; child aborting", job_id)
        return 1
    job_type = row["type"]
    payload = json.loads(row["payload"])
    logger.info("job %s (%s) starting in child pid %d", job_id, job_type, os.getpid())
    try:
        from app.worker_main import HANDLERS, _mark_payload_failed

        result = HANDLERS[job_type](conn, row, payload, settings, logger)
        update_job(conn, job_id, status="succeeded", progress=100.0, result=result)
        logger.info("job %s succeeded", job_id)
        return 0
    except Exception as exc:  # noqa: BLE001 - report everything, fail the job
        logger.error("job %s failed:\n%s", job_id, traceback.format_exc())
        update_job(conn, job_id, status="failed",
                   error=f"{exc.__class__.__name__}: {exc}"[:2000])
        _mark_payload_failed(conn, job_type, payload)
        return 1
    finally:
        # Best effort inside the child too: release the allocator cache before exit.
        try:
            import gc

            gc.collect()
            import torch

            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        except Exception:  # noqa: BLE001 - never block process exit
            pass


if __name__ == "__main__":
    sys.exit(main())
