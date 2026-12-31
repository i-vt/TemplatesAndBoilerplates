"""Dataset preparation: transcribe with faster-whisper, split into utterances.

BLUF: pure segmentation logic lives in build_utterances() so it is unit-testable
without any ML import. The ML entry point run_prep() imports faster-whisper lazily.
"""

import json
from dataclasses import dataclass, field
from pathlib import Path

from app.config import Settings
from app.services.audio import AudioError, cut_segment, probe_duration, transcode_wav

WORD_GAP_SECONDS = 0.30


@dataclass
class Utterance:
    text: str
    start: float
    end: float


@dataclass
class PrepStats:
    files_total: int = 0
    files_failed: int = 0
    duration_in: float = 0.0
    segments: int = 0
    duration_out: float = 0.0
    dropped_short: int = 0
    warnings: list[str] = field(default_factory=list)


@dataclass
class SegmentRow:
    file: str
    text: str
    duration: float


def dataset_status(stats: PrepStats) -> str:
    """Map prep outcome to a dataset status. BLUF: no segments at all means failure."""
    if stats.segments == 0:
        return "failed"
    return "ready"


def build_utterances(
    words: list[tuple[str, float, float]],
    min_s: float,
    max_s: float,
    target_s: float,
) -> list[Utterance]:
    """Group word-level timestamps into utterances of min_s..max_s.

    Greedy merge: keep adding words until the target length is reached and the
    next word starts after a pause, or until max_s is hit. Utterances shorter
    than min_s are merged into the previous one when possible.
    """
    if not words:
        return []
    merged: list[Utterance] = []
    cur_words: list[tuple[str, float, float]] = [words[0]]

    def flush() -> None:
        text = " ".join(w for w, _, _ in cur_words).strip()
        if text:
            merged.append(Utterance(text=text, start=cur_words[0][1], end=cur_words[-1][2]))

    for word, start, end in words[1:]:
        prev_end = cur_words[-1][2]
        cur_dur = end - cur_words[0][1]
        pause = start - prev_end
        if cur_dur >= max_s or (cur_dur >= target_s and pause >= WORD_GAP_SECONDS):
            flush()
            cur_words = [(word, start, end)]
        else:
            cur_words.append((word, start, end))
    flush()

    # Merge fragments below min_s into neighbours.
    result: list[Utterance] = []
    for utt in merged:
        dur = utt.end - utt.start
        if dur < min_s and result:
            prev = result[-1]
            if (utt.end - prev.start) <= max_s:
                result[-1] = Utterance(
                    text=f"{prev.text} {utt.text}".strip(),
                    start=prev.start,
                    end=utt.end,
                )
                continue
        result.append(utt)
    if result:
        first = result[0]
        if first.end - first.start < min_s and len(result) > 1:
            nxt = result[1]
            if (nxt.end - first.start) <= max_s:
                result[0] = Utterance(
                    text=f"{first.text} {nxt.text}".strip(),
                    start=first.start,
                    end=nxt.end,
                )
                result.pop(1)
    return [u for u in result if u.end - u.start >= min_s * 0.5]


def _load_model(settings: Settings):
    from faster_whisper import WhisperModel  # lazy: heavy ML import

    return WhisperModel(
        settings.whisper_model,
        device=settings.whisper_device,
        compute_type=settings.whisper_compute_type,
    )


def transcribe_file(wav_path: Path, settings: Settings, logger=None) -> str:
    """Transcribe one wav (Russian). Shared by prep and Qwen ref-text generation."""
    model = _load_model(settings)
    segments, _ = model.transcribe(
        str(wav_path), language="ru", vad_filter=True, word_timestamps=False
    )
    return " ".join(seg.text.strip() for seg in segments if seg.text.strip()).strip()


def run_prep(
    raw_dir: Path,
    work_dir: Path,
    settings: Settings,
    logger,
    progress_cb=None,
) -> tuple[PrepStats, list[SegmentRow]]:
    """Transcribe every audio file in raw_dir, split into segments, write metadata.

    Layout produced under work_dir:
        raw/          copied + transcoded inputs (24 kHz mono wav)
        segments/     one wav per utterance
        metadata.csv  "segments/<file>.wav|<text>" lines
        prep.json     stats
    Returns (stats, segment rows) where rows carry file/text/duration.
    """
    stats = PrepStats()
    rows: list[SegmentRow] = []
    raw_out = work_dir / "raw"
    seg_dir = work_dir / "segments"
    seg_dir.mkdir(parents=True, exist_ok=True)
    raw_out.mkdir(parents=True, exist_ok=True)

    model = _load_model(settings)
    audio_files = sorted(
        p for p in raw_dir.iterdir()
        if p.is_file() and p.suffix.lower() in {".wav", ".ogg", ".mp3", ".flac", ".m4a", ".opus"}
    )
    stats.files_total = len(audio_files)
    metadata_rows: list[str] = []

    for idx, src in enumerate(audio_files, start=1):
        try:
            try:
                stats.duration_in += probe_duration(src)
            except AudioError:
                pass
            wav_path = raw_out / f"{src.stem}.wav"
            if not wav_path.exists():
                transcode_wav(src, wav_path)
            segments, info = model.transcribe(
                str(wav_path),
                language="ru",
                vad_filter=True,
                word_timestamps=True,
            )
            words: list[tuple[str, float, float]] = []
            for seg in segments:
                if not seg.words:
                    continue
                for w in seg.words:
                    if w.word.strip():
                        words.append((w.word.strip(), float(w.start), float(w.end)))
            utterances = build_utterances(
                words,
                settings.segment_min_seconds,
                settings.segment_max_seconds,
                settings.segment_target_seconds,
            )
            for n, utt in enumerate(utterances, start=1):
                name = f"{src.stem}_{n:03d}.wav"
                out = seg_dir / name
                try:
                    cut_segment(wav_path, out, utt.start, utt.end)
                    dur = probe_duration(out)
                except AudioError as exc:
                    stats.warnings.append(f"{name}: cut failed ({exc.__class__.__name__})")
                    continue
                stats.segments += 1
                stats.duration_out += dur
                metadata_rows.append(f"segments/{name}|{utt.text}")
                rows.append(SegmentRow(file=f"segments/{name}", text=utt.text, duration=dur))
        except Exception as exc:  # keep preparing the rest of the dataset
            stats.files_failed += 1
            stats.warnings.append(f"{src.name}: {exc.__class__.__name__}: {exc}")
            logger.exception("prep failed for %s", src.name)
        if progress_cb:
            progress_cb(idx / max(1, len(audio_files)) * 100.0)

    (work_dir / "metadata.csv").write_text(
        "\n".join(metadata_rows) + "\n", encoding="utf-8"
    )
    (work_dir / "prep.json").write_text(
        json.dumps(
            {
                "files_total": stats.files_total,
                "files_failed": stats.files_failed,
                "duration_in": round(stats.duration_in, 2),
                "segments": stats.segments,
                "duration_out": round(stats.duration_out, 2),
                "warnings": stats.warnings[:50],
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    return stats, rows
