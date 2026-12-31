"""Shared FastAPI dependencies. BLUF: settings, db connection, limiter."""

import time

from fastapi import Request

from app.config import get_settings
from app.db import get_conn
from app.security import RateLimiter

_settings = get_settings()
limiter = RateLimiter(
    _settings.rate_limit_requests, _settings.rate_limit_window_seconds
)
START_TIME = time.time()


def get_db(request: Request):
    return get_conn(_settings.db_path)
