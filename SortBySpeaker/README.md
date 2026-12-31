# Speaker Sorter

Automatically sort audio files by speaker using ML-based voice embeddings, then transcribe each file with OpenAI Whisper. Browse results in a web UI sorted chronologically.

## What's fixed / new in v1.1

**Fixes**

- **Everything marked "unknown"** — two root causes fixed:
  - Opus-in-OGG files (e.g. Discord voice messages) could not be decoded by torchaudio's bundled backend, so *every* embedding extraction silently failed and the old code then marked all files unknown. Decoding now falls back to ffmpeg automatically.
  - If usable embeddings were fewer than `NUM_SPEAKERS` (e.g. 4 files but `NUM_SPEAKERS=6`), the old code marked everything unknown. The cluster count is now reduced automatically (and logged) instead.
- **"Loaded forever"** — the multi-GB ML models were downloaded during server startup, so the page didn't respond at all until that finished. Models now load lazily when you press **Process Files**, with visible status ("Loading ML models…"). The UI comes up instantly.
- **Invalid Whisper model names** (e.g. `large-v3-turbo` — openai-whisper calls it `turbo`) are aliased automatically and validated with a clear error.
- Chronological sort now compares IDs numerically (`20` before `100`), not lexicographically.
- NaN/inf embeddings are dropped instead of poisoning the clustering.

**New features**

- **Delete a file** — ✕ button on each entry, or click an entry to select it and press **Backspace** (or Delete). Then **Enter** confirms, **Esc** cancels. Deletion removes the file from the audio folder *and* its entry from the results.
- **Download one speaker** — a ⬇ button on each speaker filter chip (and next to "All"), plus a header **⬇ Download** button that follows the currently selected filter. Downloads a zip of just that speaker's files, sorted chronologically.

## How it works

1. **Speaker Embeddings** — Each audio file is processed through SpeechBrain's ECAPA-TDNN model to extract a 192-dimensional voice embedding vector
2. **Clustering** — KMeans groups the embeddings into *k* speakers (default 3, auto-capped to the number of usable embeddings). Files whose embedding is far from any centroid are marked "Unknown"
3. **Transcription** — OpenAI Whisper transcribes every file
4. **Web UI** — Browse results filtered by speaker, search transcripts, play audio inline

## Quick Start

```bash
# 1. Put your audio files in ./audio/
mkdir -p audio
cp /path/to/your/*.ogg audio/

# 2. Start the container (requires NVIDIA GPU + Docker with nvidia-container-toolkit)
docker compose up --build

# 3. Open the UI
open http://localhost:8000

# 4. Click "Process Files" to start (first run downloads the ML models — watch the progress bar)
```

> **Note:** the audio mount must be read-write (`./audio:/data/audio`, *not* `:ro`) for the delete feature to remove files from disk. If it's read-only, deletion still removes the entry from results and tells you the file remains on disk.

## Configuration (environment variables in docker-compose.yml)

| Variable | Default | Description |
|---|---|---|
| `WHISPER_MODEL` | `base` | Whisper model size: `tiny`, `base`, `small`, `medium`, `large`, `turbo` (a.k.a. `large-v3-turbo`) |
| `NUM_SPEAKERS` | `3` | Expected number of distinct speakers (auto-capped if there aren't enough files) |
| `UNKNOWN_PERCENTILE` | `90` | Files above this percentile distance from nearest centroid → "unknown" |
| `AUDIO_DIR` | `/data/audio` | Where the OGG files live inside the container |
| `RESULTS_FILE` | `/data/results/results.json` | Results file (embeddings stored for resume/re-clustering) |

## Whisper Model Sizes

| Model | Parameters | VRAM | Speed | Quality |
|---|---|---|---|---|
| tiny | 39M | ~1 GB | fastest | basic |
| base | 74M | ~1 GB | fast | good |
| small | 244M | ~2 GB | moderate | better |
| medium | 769M | ~5 GB | slow | great |
| large | 1550M | ~10 GB | slowest | best |
| turbo | 809M | ~6 GB | fast | near-large |

## UI keyboard shortcuts

| Key | Action |
|---|---|
| Click an entry | Select it |
| `Backspace` / `Delete` | Arm deletion of the selected entry |
| `Enter` | Confirm deletion (when armed) |
| `Esc` | Cancel deletion / deselect |

## File naming convention

The system strips the first 2 characters of each filename (e.g. `2_5239938385488930984.ogg` → `5239938385488930984.ogg`) and sorts by the remaining numeric ID chronologically.

## Resume support

Results are saved to `./results/results.json` after every 10 files. If you stop and restart, already-processed files will be skipped. Delete `results.json` to force a full reprocessing.

## API Endpoints

- `GET /` — Web UI
- `GET /api/results` — JSON results
- `POST /api/process` — Start processing
- `GET /api/status` — Processing progress (includes `models_loaded`)
- `GET /api/audio/{filename}` — Stream audio file
- `POST /api/relabel?filename=X&speaker=N` — Manually reassign speaker
- `POST /api/recluster?num_speakers=N` — Re-cluster without re-processing (CPU-only)
- `DELETE /api/files/{filename}` — Delete an audio file + its result entry
- `GET /api/download?speaker=N` — Zip download of one speaker's files (omit `speaker` for all)

## Running without GPU

Remove the `deploy.resources` section from `docker-compose.yml`. Processing will use CPU (much slower for large files).
