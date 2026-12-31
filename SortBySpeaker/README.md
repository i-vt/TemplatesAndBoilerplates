# Speaker Sorter

Automatically sort audio files by speaker using ML-based voice embeddings, then transcribe each file with OpenAI Whisper. Browse results in a web UI sorted chronologically.

## How it works

1. **Speaker Embeddings** — Each audio file is processed through SpeechBrain's ECAPA-TDNN model to extract a 192-dimensional voice embedding vector
2. **Clustering** — KMeans groups the embeddings into *k* speakers (default 3). Files whose embedding is far from any centroid are marked "Unknown"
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

# 4. Click "Process Files" to start
```

## Configuration (environment variables in docker-compose.yml)

| Variable | Default | Description |
|---|---|---|
| `WHISPER_MODEL` | `base` | Whisper model size: `tiny`, `base`, `small`, `medium`, `large` |
| `NUM_SPEAKERS` | `3` | Expected number of distinct speakers |
| `UNKNOWN_PERCENTILE` | `90` | Files above this percentile distance from nearest centroid → "unknown" |
| `MAX_FILE_SIZE_MB` | `500` | Max upload size |

## Whisper Model Sizes

| Model | Parameters | VRAM | Speed | Quality |
|---|---|---|---|---|
| tiny | 39M | ~1 GB | fastest | basic |
| base | 74M | ~1 GB | fast | good |
| small | 244M | ~2 GB | moderate | better |
| medium | 769M | ~5 GB | slow | great |
| large | 1550M | ~10 GB | slowest | best |

## File naming convention

The system strips the first 2 characters of each filename (e.g. `2_5239938385488930984.ogg` → `5239938385488930984.ogg`) and sorts by the remaining numeric ID chronologically.

## Resume support

Results are saved to `./results/results.json` after every 10 files. If you stop and restart, already-processed files will be skipped. Delete `results.json` to force a full reprocessing.

## API Endpoints

- `GET /` — Web UI
- `GET /api/results` — JSON results
- `POST /api/process` — Start processing
- `GET /api/status` — Processing progress
- `GET /api/audio/{filename}` — Stream audio file
- `POST /api/relabel?filename=X&speaker=N` — Manually reassign speaker

## Running without GPU

Remove the `deploy.resources` section from `docker-compose.yml`. Processing will use CPU (much slower for large files).
