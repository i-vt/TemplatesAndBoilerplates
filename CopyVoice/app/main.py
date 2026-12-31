"""FastAPI web application. BLUF: static SPA + JSON API, security headers, structured access log."""

import logging
import time
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from app import __version__
from app.config import get_settings
from app.logging_setup import setup_logging
from app.routers import (
    compare,
    datasets,
    files,
    jobs,
    references,
    runs,
    synthesize,
    system,
)
from app.deps import limiter
from app.security import SECURITY_HEADERS

settings = get_settings()
logger = setup_logging(
    settings.logs_dir,
    settings.log_level,
    settings.log_max_mb_per_file,
    settings.log_max_total_mb,
    settings.log_backup_count,
    "web",
)

app = FastAPI(
    title="Voice Clone Lab",
    version=__version__,
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
)


@app.exception_handler(RequestValidationError)
async def validation_handler(_req: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(status_code=422, content={"error": "validation failed", "detail": exc.errors()})


@app.exception_handler(StarletteHTTPException)
async def http_error_handler(_req: Request, exc: StarletteHTTPException) -> JSONResponse:
    # Normalize every HTTPException to the {"error": ...} contract the UI expects.
    return JSONResponse(status_code=exc.status_code, content={"error": str(exc.detail)})


@app.exception_handler(Exception)
async def unhandled_handler(_req: Request, exc: Exception) -> JSONResponse:
    logger.exception("unhandled error: %s", exc)
    return JSONResponse(status_code=500, content={"error": "internal server error"})


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    for key, value in SECURITY_HEADERS.items():
        response.headers[key] = value
    return response


@app.middleware("http")
async def rate_limit(request: Request, call_next):
    if request.url.path.startswith("/api/"):
        client = request.client.host if request.client else "unknown"
        if not limiter.allow(client):
            return JSONResponse(status_code=429, content={"error": "rate limit exceeded"})
    return await call_next(request)


@app.middleware("http")
async def access_log(request: Request, call_next):
    start = time.time()
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        logger.info(
            "request %s %s -> %s (%.0f ms)",
            request.method, request.url.path, response.status_code,
            (time.time() - start) * 1000,
        )
    return response


@app.get("/healthz", response_class=PlainTextResponse)
async def healthz() -> str:
    return "ok"


for router in (system.router, datasets.router, references.router, jobs.router,
               runs.router, synthesize.router, compare.router, files.router):
    app.include_router(router, prefix="/api")

_static_dir = Path(__file__).parent / "static"
app.mount("/", StaticFiles(directory=_static_dir, html=True), name="static")
