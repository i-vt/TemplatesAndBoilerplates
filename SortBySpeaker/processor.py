"""
Speaker identification and transcription engine.

Pipeline:
  1. Extract 192-dim speaker embeddings using SpeechBrain ECAPA-TDNN
  2. Cluster embeddings with KMeans (k = NUM_SPEAKERS)
  3. Mark outliers (high distance from nearest centroid) as "unknown"
  4. Transcribe each file with OpenAI Whisper

Results are saved incrementally so interrupted runs can resume.
"""

import io
import json
import logging
import os
import subprocess
import time
from pathlib import Path
from typing import Optional

import numpy as np
import torch
import torchaudio
import whisper
from sklearn.cluster import KMeans
from sklearn.preprocessing import normalize

log = logging.getLogger(__name__)

ALLOWED_EXT = {".ogg", ".mp3", ".wav", ".flac", ".m4a", ".aac", ".opus"}

# openai-whisper calls it "turbo"; faster-whisper / HuggingFace call it "large-v3-turbo"
WHISPER_ALIASES = {"large-v3-turbo": "turbo", "large-v3_turbo": "turbo"}


def resolve_whisper_model(name: str) -> str:
    """Validate a whisper model name, mapping common aliases. Raises ValueError."""
    name = WHISPER_ALIASES.get(name, name)
    available = whisper.available_models()
    if name not in available:
        raise ValueError(
            f"Unknown Whisper model '{name}'. Valid models: {', '.join(available)}"
        )
    return name


def _decode_audio(path: str) -> torch.Tensor:
    """Decode audio to a mono 16 kHz float tensor of shape (1, n_samples).

    Falls back to ffmpeg for codecs the default torchaudio backend cannot
    handle — notably Opus-in-OGG, which is what Discord voice messages use
    (torchaudio's bundled sox backend has no Opus support, so every such
    file previously failed embedding extraction and was marked "unknown").
    """
    try:
        signal, sr = torchaudio.load(path)
        if sr != 16000:
            signal = torchaudio.functional.resample(signal, sr, 16000)
        if signal.shape[0] > 1:
            signal = signal.mean(dim=0, keepdim=True)
        return signal
    except Exception as e:
        log.warning(f"torchaudio could not decode {path} ({e}); falling back to ffmpeg")
        proc = subprocess.run(
            ["ffmpeg", "-v", "error", "-i", path,
             "-f", "wav", "-acodec", "pcm_s16le", "-ac", "1", "-ar", "16000", "-"],
            capture_output=True,
        )
        if proc.returncode != 0:
            raise RuntimeError(
                f"ffmpeg could not decode {path}: "
                f"{proc.stderr.decode(errors='replace')[:300]}"
            )
        import soundfile as sf

        data, _ = sf.read(io.BytesIO(proc.stdout), dtype="float32", always_2d=True)
        return torch.from_numpy(data.T.copy())


def _audio_duration(path: str) -> float:
    try:
        info = torchaudio.info(path)
        return info.num_frames / info.sample_rate
    except Exception:
        pass
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration",
             "-of", "default=noprint_wrappers=1:nokey=1", path],
            capture_output=True, text=True,
        )
        return float(out.stdout.strip())
    except Exception:
        return 0.0


def cluster_embeddings(
    embeddings: dict[str, np.ndarray],
    num_speakers: int,
    unknown_percentile: float = 90,
) -> dict[str, int]:
    """
    Cluster speaker embeddings into at most `num_speakers` groups.
    Returns filename → label (0-based, or -1 for unknown).

    Robustness fixes vs. the original:
      - NaN/inf embeddings are dropped instead of poisoning KMeans.
      - If there are fewer usable embeddings than requested clusters, k is
        reduced instead of marking EVERY file "unknown" (the old behaviour
        when len(embeddings) < num_speakers).
      - With a single embedding it is labelled speaker 0, not "unknown".
    """
    filenames = list(embeddings.keys())
    if not filenames:
        return {}

    X = np.stack([embeddings[f] for f in filenames])

    mask = np.isfinite(X).all(axis=1)
    if not mask.all():
        bad = [f for f, m in zip(filenames, mask) if not m]
        log.warning(f"Dropping {len(bad)} non-finite embeddings: {bad[:5]}")
        filenames = [f for f, m in zip(filenames, mask) if m]
        X = X[mask]

    n = len(filenames)
    k = max(1, min(num_speakers, n))
    if k < num_speakers:
        log.warning(
            f"Only {n} usable embeddings — clustering into {k} group(s) instead "
            f"of the requested {num_speakers}. Lower NUM_SPEAKERS or add more files."
        )
    if k == 1:
        return {f: 0 for f in filenames}

    # L2-normalise so cosine distance ≈ euclidean distance
    X = normalize(X)

    kmeans = KMeans(n_clusters=k, random_state=42, n_init=20, max_iter=500)
    labels = kmeans.fit_predict(X)

    # Distance to nearest centroid
    distances = kmeans.transform(X).min(axis=1)
    threshold = np.percentile(distances, unknown_percentile)

    result = {}
    for i, fname in enumerate(filenames):
        result[fname] = -1 if distances[i] > threshold else int(labels[i])

    # Log cluster sizes
    from collections import Counter

    counts = Counter(result.values())
    for label, count in sorted(counts.items()):
        tag = "unknown" if label == -1 else f"speaker_{label + 1}"
        log.info(f"  {tag}: {count} files")

    return result


def recluster_results(
    results_file: str,
    num_speakers: int,
    unknown_percentile: float = 90,
) -> dict:
    """
    Re-run speaker clustering on saved results without re-extracting
    embeddings or re-transcribing. Uses saved embeddings from results.json.
    CPU-only — does not require the ML models to be loaded.
    """
    results_path = Path(results_file)
    if not results_path.exists():
        raise FileNotFoundError("No results file found")

    with open(results_path) as f:
        data = json.load(f)

    files = data.get("files", [])
    if not files:
        raise ValueError("No files in results")

    # Collect embeddings from saved results
    embeddings = {}
    for entry in files:
        emb = entry.get("embedding")
        if emb and len(emb) > 0:
            embeddings[entry["filename"]] = np.array(emb)

    if not embeddings:
        raise ValueError("No embeddings stored in results — process files again")

    log.info(f"Re-clustering {len(embeddings)} files into {num_speakers} speakers...")

    speaker_labels = cluster_embeddings(embeddings, num_speakers, unknown_percentile)

    # Update speaker labels in results
    for entry in files:
        entry["speaker"] = speaker_labels.get(entry["filename"], -1)

    output = {"files": files, "total": len(files), "timestamp": time.time()}
    with open(results_path, "w") as f:
        json.dump(output, f, ensure_ascii=False)
    log.info("Re-clustering complete.")

    return {
        "files": [{k: v for k, v in e.items() if k != "embedding"} for e in files],
        "total": len(files),
    }


class SpeakerProcessor:
    def __init__(
        self,
        whisper_model: str = "base",
        num_speakers: int = 3,
        unknown_percentile: float = 90,
        device: Optional[str] = None,
    ):
        self.device = device or ("cuda" if torch.cuda.is_available() else "cpu")
        self.num_speakers = num_speakers
        self.unknown_percentile = unknown_percentile
        whisper_model = resolve_whisper_model(whisper_model)

        log.info(f"Loading speaker encoder (ECAPA-TDNN) on {self.device}...")
        from speechbrain.inference.speaker import EncoderClassifier

        self.speaker_encoder = EncoderClassifier.from_hparams(
            source="speechbrain/spkrec-ecapa-voxceleb",
            run_opts={"device": self.device},
        )

        log.info(f"Loading Whisper model '{whisper_model}' on {self.device}...")
        # Load on CPU first, then move to GPU — direct CUDA load can hang on some setups
        self.whisper_model = whisper.load_model(whisper_model, device="cpu")
        if self.device == "cuda":
            self.whisper_model = self.whisper_model.to("cuda")
        log.info("Models loaded.")

    # ------------------------------------------------------------------
    # Speaker embedding
    # ------------------------------------------------------------------
    def extract_embedding(self, audio_path: str) -> Optional[np.ndarray]:
        """Extract a speaker embedding vector from an audio file."""
        try:
            signal = _decode_audio(audio_path)

            # Skip very short clips (< 0.5s) — embeddings are unreliable
            if signal.shape[1] < 8000:
                log.warning(f"Skipping {audio_path}: too short ({signal.shape[1]} samples)")
                return None

            # For very long files, take a representative 30-second middle chunk
            max_samples = 16000 * 30
            if signal.shape[1] > max_samples:
                mid = signal.shape[1] // 2
                half = max_samples // 2
                signal = signal[:, mid - half : mid + half]

            emb = self.speaker_encoder.encode_batch(signal.to(self.device))
            vec = emb.squeeze().cpu().numpy()
            if not np.isfinite(vec).all():
                log.warning(f"Non-finite embedding for {audio_path}")
                return None
            return vec

        except Exception as e:
            log.error(f"Embedding extraction failed for {audio_path}: {e}")
            return None

    # ------------------------------------------------------------------
    # Clustering
    # ------------------------------------------------------------------
    def cluster_speakers(self, embeddings: dict[str, np.ndarray]) -> dict[str, int]:
        """Cluster speaker embeddings; see cluster_embeddings() for semantics."""
        return cluster_embeddings(embeddings, self.num_speakers, self.unknown_percentile)

    # ------------------------------------------------------------------
    # Transcription
    # ------------------------------------------------------------------
    def transcribe(self, audio_path: str) -> dict:
        """Transcribe an audio file with Whisper."""
        try:
            result = self.whisper_model.transcribe(audio_path)
            segments = [
                {
                    "id": seg["id"],
                    "start": round(seg["start"], 2),
                    "end": round(seg["end"], 2),
                    "text": seg["text"].strip(),
                }
                for seg in result.get("segments", [])
            ]
            return {
                "text": result["text"].strip(),
                "language": result.get("language", "unknown"),
                "segments": segments,
            }
        except Exception as e:
            log.error(f"Transcription failed for {audio_path}: {e}")
            return {"text": f"[transcription error: {e}]", "language": "unknown", "segments": []}

    # ------------------------------------------------------------------
    # Full pipeline
    # ------------------------------------------------------------------
    def process_directory(
        self,
        audio_dir: str,
        results_file: str,
        progress_callback=None,
    ) -> dict:
        """
        Process all audio files in a directory:
          1. Extract embeddings
          2. Cluster speakers
          3. Transcribe each file
          4. Save results

        Resumes from existing results_file if present.
        """
        audio_dir = Path(audio_dir)
        results_path = Path(results_file)
        results_path.parent.mkdir(parents=True, exist_ok=True)

        # Discover audio files
        audio_files = sorted(
            [f for f in audio_dir.iterdir() if f.suffix.lower() in ALLOWED_EXT],
            key=lambda f: f.name,
        )
        total = len(audio_files)
        log.info(f"Found {total} audio files in {audio_dir}")

        # Load existing results (for resume)
        existing = {}
        if results_path.exists():
            try:
                with open(results_path) as f:
                    data = json.load(f)
                    existing = {r["filename"]: r for r in data.get("files", [])}
                    log.info(f"Loaded {len(existing)} existing results")
            except Exception:
                existing = {}

        # --- Phase 1: Extract embeddings ---
        embeddings = {}
        failed = 0
        for i, fpath in enumerate(audio_files):
            fname = fpath.name
            if progress_callback:
                progress_callback("embedding", i + 1, total, fname)

            # Check if we already have an embedding cached in results
            if fname in existing and "embedding" in existing[fname]:
                cached = np.array(existing[fname]["embedding"])
                if cached.size > 0 and np.isfinite(cached).all():
                    embeddings[fname] = cached
                    continue

            emb = self.extract_embedding(str(fpath))
            if emb is not None:
                embeddings[fname] = emb
            else:
                failed += 1

        log.info(f"Extracted embeddings for {len(embeddings)}/{total} files")
        if failed:
            log.warning(
                f"{failed} file(s) yielded no embedding and will be marked 'unknown'. "
                "Common cause: audio codec not decodable — Opus-in-OGG voice messages "
                "require ffmpeg (now handled automatically via fallback)."
            )

        # --- Phase 2: Cluster (auto-caps k; no more "everything unknown") ---
        speaker_labels = self.cluster_speakers(embeddings)
        if not embeddings:
            log.error(
                "No usable embeddings at all — every file will be marked 'unknown'. "
                "Check the audio files are valid and decodable."
            )

        # --- Phase 3: Transcribe ---
        results = []
        for i, fpath in enumerate(audio_files):
            fname = fpath.name
            if progress_callback:
                progress_callback("transcribe", i + 1, total, fname)

            # Parse filename: strip first 2 chars, extract sort key
            display_name = fname[2:] if len(fname) > 2 else fname
            sort_key = os.path.splitext(display_name)[0]

            # Get duration
            duration = round(_audio_duration(str(fpath)), 1)

            # Check if already transcribed
            if fname in existing and existing[fname].get("text"):
                entry = existing[fname]
                # Update speaker label from new clustering
                entry["speaker"] = speaker_labels.get(fname, -1)
                entry["embedding"] = embeddings[fname].tolist() if fname in embeddings else []
                entry["sort_key"] = sort_key
                if duration:
                    entry["duration"] = duration
                results.append(entry)
                continue

            # Transcribe
            log.info(f"[{i + 1}/{total}] Transcribing {fname}...")
            t0 = time.time()
            transcript = self.transcribe(str(fpath))
            elapsed = time.time() - t0

            entry = {
                "filename": fname,
                "display_name": display_name,
                "sort_key": sort_key,
                "speaker": speaker_labels.get(fname, -1),
                "duration": duration,
                "text": transcript["text"],
                "language": transcript["language"],
                "segments": transcript["segments"],
                "embedding": embeddings[fname].tolist() if fname in embeddings else [],
                "processing_time": round(elapsed, 1),
            }
            results.append(entry)

            # Save incrementally every 10 files
            if (i + 1) % 10 == 0:
                self._save_results(results_path, results)

        # Final save
        self._save_results(results_path, results)
        log.info(f"Processing complete: {len(results)} files")
        return {"files": results, "total": len(results)}

    def _save_results(self, path: Path, results: list) -> None:
        """Persist results (embeddings included, so interrupted runs can resume)."""
        output = {
            "files": results,
            "total": len(results),
            "timestamp": time.time(),
        }
        with open(path, "w") as f:
            json.dump(output, f, ensure_ascii=False)
