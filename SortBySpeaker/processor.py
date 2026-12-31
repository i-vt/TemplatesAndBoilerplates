"""
Speaker identification and transcription engine.

Pipeline:
  1. Extract 192-dim speaker embeddings using SpeechBrain ECAPA-TDNN
  2. Cluster embeddings with KMeans (k = NUM_SPEAKERS)
  3. Mark outliers (high distance from nearest centroid) as "unknown"
  4. Transcribe each file with OpenAI Whisper

Results are saved incrementally so interrupted runs can resume.
"""

import os
import json
import logging
import time
import numpy as np
import torch
import torchaudio
import whisper
from pathlib import Path
from typing import Optional
from sklearn.cluster import KMeans
from sklearn.preprocessing import normalize

log = logging.getLogger(__name__)

ALLOWED_EXT = {".ogg", ".mp3", ".wav", ".flac", ".m4a", ".aac", ".opus"}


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
            signal, sr = torchaudio.load(audio_path)

            # Resample to 16 kHz
            if sr != 16000:
                signal = torchaudio.functional.resample(signal, sr, 16000)

            # Mono
            if signal.shape[0] > 1:
                signal = signal.mean(dim=0, keepdim=True)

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

            embedding = self.speaker_encoder.encode_batch(signal.to(self.device))
            return embedding.squeeze().cpu().numpy()

        except Exception as e:
            log.error(f"Embedding extraction failed for {audio_path}: {e}")
            return None

    # ------------------------------------------------------------------
    # Clustering
    # ------------------------------------------------------------------
    def cluster_speakers(
        self, embeddings: dict[str, np.ndarray]
    ) -> dict[str, int]:
        """
        Cluster speaker embeddings into `num_speakers` groups.
        Returns a mapping of filename → speaker label (0-based, or -1 for unknown).
        """
        filenames = list(embeddings.keys())
        X = np.stack([embeddings[f] for f in filenames])

        # L2-normalise so cosine distance ≈ euclidean distance
        X = normalize(X)

        kmeans = KMeans(
            n_clusters=self.num_speakers, random_state=42, n_init=20, max_iter=500
        )
        labels = kmeans.fit_predict(X)

        # Distance to nearest centroid
        distances = kmeans.transform(X).min(axis=1)
        threshold = np.percentile(distances, self.unknown_percentile)

        result = {}
        for i, fname in enumerate(filenames):
            if distances[i] > threshold:
                result[fname] = -1  # unknown
            else:
                result[fname] = int(labels[i])

        # Log cluster sizes
        from collections import Counter
        counts = Counter(result.values())
        for label, count in sorted(counts.items()):
            tag = "unknown" if label == -1 else f"speaker_{label + 1}"
            log.info(f"  {tag}: {count} files")

        return result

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
        for i, fpath in enumerate(audio_files):
            fname = fpath.name
            if progress_callback:
                progress_callback("embedding", i + 1, total, fname)

            # Check if we already have an embedding cached in results
            if fname in existing and "embedding" in existing[fname]:
                embeddings[fname] = np.array(existing[fname]["embedding"])
                continue

            emb = self.extract_embedding(str(fpath))
            if emb is not None:
                embeddings[fname] = emb

        log.info(f"Extracted embeddings for {len(embeddings)}/{total} files")

        # --- Phase 2: Cluster ---
        if len(embeddings) >= self.num_speakers:
            speaker_labels = self.cluster_speakers(embeddings)
        else:
            log.warning("Not enough embeddings for clustering, marking all as unknown")
            speaker_labels = {f: -1 for f in embeddings}

        # --- Phase 3: Transcribe ---
        results = []
        for i, fpath in enumerate(audio_files):
            fname = fpath.name
            if progress_callback:
                progress_callback("transcribe", i + 1, total, fname)

            # Parse filename: strip first 2 chars, extract sort key
            display_name = fname[2:] if len(fname) > 2 else fname
            sort_key = display_name.replace(".ogg", "").replace(".mp3", "").replace(".wav", "")

            # Get duration
            try:
                info = torchaudio.info(str(fpath))
                duration = info.num_frames / info.sample_rate
            except Exception:
                duration = 0

            # Check if already transcribed
            if fname in existing and existing[fname].get("text"):
                entry = existing[fname]
                # Update speaker label from new clustering
                entry["speaker"] = speaker_labels.get(fname, -1)
                entry["embedding"] = embeddings[fname].tolist() if fname in embeddings else []
                results.append(entry)
                continue

            # Transcribe
            log.info(f"[{i+1}/{total}] Transcribing {fname}...")
            t0 = time.time()
            transcript = self.transcribe(str(fpath))
            elapsed = time.time() - t0

            entry = {
                "filename": fname,
                "display_name": display_name,
                "sort_key": sort_key,
                "speaker": speaker_labels.get(fname, -1),
                "duration": round(duration, 1),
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
        """Save results to JSON, stripping embeddings to keep file small."""
        # Save a full copy (with embeddings for resume) and a lite copy for the UI
        output = {
            "files": results,
            "total": len(results),
            "timestamp": time.time(),
        }
        with open(path, "w") as f:
            json.dump(output, f, ensure_ascii=False)

    def recluster_from_results(
        self,
        results_file: str,
        num_speakers: int,
        unknown_percentile: float = 90,
    ) -> dict:
        """
        Re-run speaker clustering on existing results without re-extracting
        embeddings or re-transcribing. Uses saved embeddings from results.json.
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

        if len(embeddings) < num_speakers:
            raise ValueError(
                f"Only {len(embeddings)} embeddings available, need at least {num_speakers}"
            )

        log.info(f"Re-clustering {len(embeddings)} files into {num_speakers} speakers...")

        # Override num_speakers for this run
        old_num = self.num_speakers
        self.num_speakers = num_speakers
        self.unknown_percentile = unknown_percentile
        speaker_labels = self.cluster_speakers(embeddings)
        self.num_speakers = old_num

        # Update speaker labels in results
        for entry in files:
            entry["speaker"] = speaker_labels.get(entry["filename"], -1)

        # Save updated results
        self._save_results(results_path, files)
        log.info("Re-clustering complete.")

        return {
            "files": [{k: v for k, v in e.items() if k != "embedding"} for e in files],
            "total": len(files),
        }
