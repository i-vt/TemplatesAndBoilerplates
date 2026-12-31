"""Security helpers. BLUF: content sniffing for uploads, filename safety, rate limit, headers."""

import time
from collections import defaultdict, deque
from pathlib import Path

MAGIC = {
    ".wav": [(b"RIFF", 0)],
    ".ogg": [(b"OggS", 0)],  # ogg and opus share the OggS container magic
    ".mp3": [(b"ID3", 0), (b"\xff\xfb", 0), (b"\xff\xf3", 0), (b"\xff\xfa", 0)],
    ".flac": [(b"fLaC", 0)],
    ".m4a": [(b"\x00\x00\x00", 0)],  # refined by ftyp check below
}


def sniff_head(head: bytes) -> str | None:
    """Return the real extension from the first bytes, or None if not audio."""
    for ext, signatures in MAGIC.items():
        for sig, offset in signatures:
            if head[offset : offset + len(sig)] == sig:
                if ext == ".m4a":
                    return ".m4a" if b"ftyp" in head[4:12] else None
                return ext
    return None


def sniff_audio(path: Path) -> str | None:
    """Return the real extension from magic bytes, or None if not recognized."""
    return sniff_head(path.open("rb").read(64))


def safe_name(name: str) -> str:
    """Keep a filename basename, strip path parts and unsafe characters."""
    base = Path(name.replace("\\", "/")).name
    keep = []
    for ch in base:
        if ch.isalnum() or ch in ("-", "_", ".", " "):
            keep.append(ch)
        else:
            keep.append("_")
    cleaned = "".join(keep).strip(" .")
    return cleaned or "file"


async def save_upload_streamed(file, dest: Path, max_bytes: int,
                               validate_head=None) -> int:
    """Stream an UploadFile to disk, enforcing a byte cap.

    BLUF: never load a whole upload into RAM. When validate_head is given, the first
    chunk is checked before the rest is written - junk files are rejected after
    ~1 MB, not after the full upload. Failures delete the partial file.
    """
    from fastapi import HTTPException

    written = 0
    try:
        with dest.open("wb") as fh:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                if written == 0 and validate_head is not None:
                    if validate_head(chunk[:64]) is None:
                        raise HTTPException(
                            400, f"{file.filename}: unsupported or corrupted audio file"
                        )
                written += len(chunk)
                if written > max_bytes:
                    raise HTTPException(413, f"{file.filename}: file too large")
                fh.write(chunk)
    except BaseException:
        dest.unlink(missing_ok=True)
        raise
    return written


class RateLimiter:
    """Fixed-window in-memory limiter. Fine for a single-process localhost app."""

    def __init__(self, max_requests: int, window_seconds: int) -> None:
        self.max_requests = max_requests
        self.window = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        dq = self._hits[key]
        while dq and now - dq[0] > self.window:
            dq.popleft()
        if len(dq) >= self.max_requests:
            return False
        dq.append(now)
        return True


SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": (
        "default-src 'self'; "
        "img-src 'self' data:; "
        "media-src 'self'; "
        "connect-src 'self'; "
        "style-src 'self'; "
        "script-src 'self'; "
        "object-src 'none'; "
        "base-uri 'self'; "
        "frame-ancestors 'none'"
    ),
}
