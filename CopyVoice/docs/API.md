# API Reference

BLUF: JSON REST API under `/api`, OpenAPI schema at `/api/openapi.json`, Swagger UI at `/api/docs`. Single-user localhost deployment: endpoints are NOT authenticated; do not expose the port beyond the loopback interface. A light in-memory rate limit still applies (defaults: 120 requests / 60 s per client IP, configurable via `RATE_LIMIT_REQUESTS`, `RATE_LIMIT_WINDOW_SECONDS`).

Conventions:

- Errors: `{"error": "<message>"}` with a 4xx/5xx status. Validation errors: `{"error": "validation failed", "detail": [...]}`.
- All long-running work (dataset prep, training, synthesis) follows the job pattern: POST returns `job_id`, poll `GET /api/jobs/{id}` until `status` is `succeeded` or `failed`.
- Times are UTC ISO-8601. Audio files are served at the `file`/`url` paths given in responses.

## System

### GET /api/system
Status: version, uptime, disk usage of the data dir, model download state, worker heartbeat, GPU name.
```bash
curl -s localhost:8500/api/system
```
```json
{
  "version": "0.1.0",
  "uptime_seconds": 352.1,
  "data_dir": "/data",
  "disk": {"total_mb": 263174.1, "used_mb": 29184.4, "free_mb": 220402.2},
  "models": {"xtts_v2": {"downloaded": true, "size_mb": 1867.2},
             "qwen3_tts": {"downloaded": false, "size_mb": 0},
             "ecapa": {"downloaded": true, "size_mb": 88.1}},
  "worker_last_beat": "2026-12-31T08:55:10+00:00",
  "worker_gpu": "NVIDIA GeForce RTX 4090"
}
```

### GET /api/logs?module=worker&lines=100
Structured JSON log tail (`web` or `worker`).

## Datasets

### POST /api/datasets
Multipart form: `name` (string) + `files` (multiple audio uploads: wav/ogg/mp3/flac/m4a/opus; type verified by magic bytes; per-file limit `UPLOAD_MAX_MB`).
Creates the dataset, stores raw files under `data/datasets/<id>/raw_uploads/`, enqueues a prep job.
```bash
curl -s -F "name=speaker5" -F "files=@call1.ogg" -F "files=@call2.wav" localhost:8500/api/datasets
```
```json
{"dataset_id": "a1b2c3d4e5f6", "job_id": "b2c3d4e5f6a7", "files_saved": 2}
```

### GET /api/datasets
List with prep stats (segments, durations, per-file warnings).

### POST /api/datasets/{id}/rebuild
Re-run preparation from the stored raw uploads (e.g. after changing `SEGMENT_*` in .env). Body: `{"name": "<dataset name>"}`.

### GET /api/datasets/{id}/segments
Segments with audio URL, transcript, duration, included flag.
```json
{"segments": [{"id": "...", "file": "segments/call1_003.wav",
  "url": "/api/files/dataset/a1b2c3d4e5f6/call1_003.wav",
  "text": "здравствуйте да слушаю вас", "duration": 6.42, "included": true}]}
```

### PATCH /api/segments/{id}
`{"included": false}` excludes a segment from training; metadata.csv is rewritten. Undone by `{"included": true}`.

### DELETE /api/segments/{id}
Deletes the segment file and row (hard delete; used for bad audio).

## References (zero-shot voices)

### POST /api/references
Multipart: `name` + one `file`. Transcoded to 24 kHz mono WAV under `data/references/`.
```bash
curl -s -F "name=speaker5-clean" -F "file=@ref.wav" localhost:8500/api/references
```
```json
{"id": "c3d4e5f6a7b8", "name": "speaker5-clean", "duration": 14.2, "url": "/api/files/references/c3d4e5f6a7b8.wav"}
```

### GET /api/references
### DELETE /api/references/{id}

## Training runs

### POST /api/runs
```json
{"name": "speaker5-run1", "dataset_id": "a1b2c3d4e5f6",
 "epochs": 30, "batch_size": 8, "eval_batch_size": 4, "lr": 5e-6, "save_step": 500}
```
409 if the dataset is not ready, has fewer than 10 included segments, or another run is in progress (one GPU, sequential queue).
```json
{"run_id": "d4e5f6a7b8c9", "job_id": "e5f6a7b8c9d0", "included_segments": 213}
```

### GET /api/runs
Runs with checkpoints (`id`, `step`) for synthesis and comparison.

### GET /api/runs/{id}/progress
Trainer progress: `progress_file` (`step`, `total_steps`, `percent`, optional `loss`), job status.

## Synthesis

### POST /api/synthesize
```json
{"text": "Здравствуйте, это тест.", "engine": "xtts_zero",
 "reference_id": "c3d4e5f6a7b8", "checkpoint_id": null, "language": "ru"}
```
Engines: `xtts_zero` and `qwen_zero` require `reference_id`; `xtts_finetuned` requires `checkpoint_id`. Queues a job.
For `qwen_zero`, the reference transcript (`ref_text`) is required by the model: the worker transcribes the reference with faster-whisper on first use and caches it on the reference row; correct it via `PATCH /api/references/{id}` (`{"ref_text": "..."}`).
Result (job `result` field): `{"output_id", "file": "/api/files/outputs/<id>.wav", "similarity": 0.61}` — `similarity` is the ECAPA cosine score vs the reference (null when unscored, e.g. no reference).

### GET /api/outputs?limit=100
Synthesis history with players' URLs and scores.

## Compare

### POST /api/compare
Runs the same text through several engines in one call. `engines` must have >= 1 entry; when it includes `xtts_finetuned`, `checkpoint_ids` selects the checkpoints (one job per checkpoint).
```json
{"text": "...", "reference_id": "c3d4e5f6a7b8",
 "engines": ["xtts_zero", "qwen_zero", "xtts_finetuned"],
 "checkpoint_ids": ["f6a7b8c9d0e1"]}
```
```json
{"jobs": [{"job_id": "...", "label": "xtts_zero", "engine": "xtts_zero", "checkpoint_id": null},
          {"job_id": "...", "label": "fine-tuned step 500", "engine": "xtts_finetuned", "checkpoint_id": "f6a7b8c9d0e1"}]}
```

## Jobs

### GET /api/jobs?limit=50
### GET /api/jobs/{id}
```json
{"id": "...", "type": "synthesize", "status": "running", "progress": 40.0,
 "payload": {"text": "...", "engine": "xtts_zero", ...},
 "result": null, "error": null,
 "created_at": "...", "started_at": "...", "finished_at": null}
```
`status`: `queued | running | succeeded | failed | canceled`.

### POST /api/jobs/{id}/cancel
Queued jobs only (409 otherwise).

## Files

### GET /api/files/outputs/{name}
### GET /api/files/references/{name}
### GET /api/files/dataset/{dataset_id}/{name}
Audio streaming. Paths are constrained to the data directory; traversal attempts get 403/404.
