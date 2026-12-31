"""Audio file helpers. BLUF: ffmpeg/ffprobe subprocess calls with timeouts."""

import subprocess
from pathlib import Path


class AudioError(RuntimeError):
    pass


def run(cmd: list[str], timeout: int = 300) -> None:
    proc = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=timeout,
        check=False,
    )
    if proc.returncode != 0:
        raise AudioError(
            f"command failed ({proc.returncode}): {' '.join(cmd)}\n"
            f"{proc.stderr.decode('utf-8', errors='replace')[-2000:]}"
        )


def probe_duration(path: Path) -> float:
    proc = subprocess.run(
        [
            "ffprobe", "-v", "error", "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1", str(path),
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=60,
        check=False,
    )
    if proc.returncode != 0:
        raise AudioError(f"ffprobe failed for {path.name}")
    try:
        return max(0.0, float(proc.stdout.decode().strip()))
    except ValueError as exc:
        raise AudioError(f"ffprobe returned no duration for {path.name}") from exc


def transcode_wav(src: Path, dst: Path, sample_rate: int = 24000) -> None:
    """Decode any supported input to mono WAV at the given rate, loudness normalized."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    run(
        [
            "ffmpeg", "-y", "-v", "error", "-i", str(src),
            "-ac", "1", "-ar", str(sample_rate),
            "-af", "loudnorm=I=-18:TP=-1.5:LRA=11",
            str(dst),
        ],
        timeout=600,
    )


def cut_segment(src: Path, dst: Path, start: float, end: float,
                sample_rate: int = 24000) -> None:
    """Cut [start, end) seconds from src, normalize loudness, save mono WAV."""
    duration = max(0.1, end - start)
    dst.parent.mkdir(parents=True, exist_ok=True)
    run(
        [
            "ffmpeg", "-y", "-v", "error", "-ss", f"{start:.3f}", "-t", f"{duration:.3f}",
            "-i", str(src),
            "-ac", "1", "-ar", str(sample_rate),
            "-af", "loudnorm=I=-18:TP=-1.5:LRA=11",
            str(dst),
        ],
        timeout=120,
    )
