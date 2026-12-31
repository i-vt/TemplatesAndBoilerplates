"""Pytest setup. BLUF: isolated DATA_DIR before any app import; project root on sys.path."""

import io
import os
import sys
import tempfile
import wave
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT))

TEST_DATA = tempfile.mkdtemp(prefix="vcl-test-")
os.environ["DATA_DIR"] = TEST_DATA
os.environ.setdefault("WHISPER_DEVICE", "cpu")


def make_wav_bytes(seconds: float = 0.5, rate: int = 24000) -> bytes:
    """A valid silent WAV for upload tests (transcodable by ffmpeg)."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"\x00\x00" * int(rate * seconds))
    return buf.getvalue()
