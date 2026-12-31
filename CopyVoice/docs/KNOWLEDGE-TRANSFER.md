# Knowledge Transfer

BLUF: lessons learned, errors hit, and things to check before changing this project.

## Resolved errors

1. `references` is a reserved SQLite keyword.
   - Error: `sqlite3.OperationalError: near "references": syntax error` from `db.py` `executescript`, which then killed the whole schema.
   - Fix: table renamed to `reference_voices`. Lesson: never use SQL keywords as table names, even if ORMs often quote them.

2. SQLite connections vs FastAPI threads.
   - Error: `sqlite3.ProgrammingError: SQLite objects created in a thread can only be used in that same thread` under TestClient/uvicorn.
   - Cause: starlette middleware re-dispatches requests across event-loop threads.
   - Fix: `check_same_thread=False` on connect plus the existing thread-local cache in `db.py`. Each thread still gets its own connection; WAL mode covers concurrent web/worker access.

3. pydantic-settings field/env name mismatch.
   - `.env` had `APP_PORT` but the field was `port`, so the env value was silently ignored.
   - Fix: field renamed to `app_port`. Lesson: the env var name is the field name, uppercased - verify every .env key maps to a field.

4. Ogg/Opus share the `OggS` magic.
   - Sniffing cannot tell `.ogg` from `.opus`; both map to `.ogg`. Harmless because everything is transcoded to WAV by content anyway.

5. Locale race on first render.
   - Symptom: raw i18n keys (`home.title`) rendered on the first page load.
   - Cause: `route()` ran before the async locale fetch finished.
   - Fix: app boot awaits `i18n.ready` before the first route. Keep this ordering if a bundler or new boot path is introduced.

## Design decisions worth knowing

- Heavy ML imports (torch, TTS, faster_whisper, speechbrain) are lazy inside functions in `app/services/*`. The web process must stay importable and runnable without a GPU. Never move those imports to module level.
- One GPU consumer only: all synthesis/training/prep goes through the sqlite job queue and a single worker. Do not attach the GPU to the web container or add parallel workers without a GPU lock.
- Job cancel works only for `queued` jobs. Killing a running training process is intentionally not implemented; stop the worker container instead (`docker compose stop worker`), which leaves the job marked `running` - requeue it in the DB if needed.
- XTTS fine-tuning trains the GPT sub-model only and loads the rest from the base snapshot (`model.load_checkpoint(config, checkpoint_dir=...)`). Checkpoints land under `data/runs/<run_id>/xtts/checkpoint_<step>/` and are registered in the DB only after the run finishes; a crashed run keeps its on-disk checkpoints but they are not listed.
- The progress file `data/runs/<run_id>/progress.json` is written by a best-effort custom dashboard logger (`_ProgressLogger` in training.py). It must never raise - if the coqui trainer interface changes, degrade gracefully and fall back to `scan_checkpoints` counting.
- Qwen3-TTS custom voice call (`generate_custom_voice(text=..., speaker_wav=..., language="Russian")`) is pinned to qwen-tts 0.1.1 behavior. If the package is upgraded, re-check the signature against the QwenLM/Qwen3-TTS README.
- Similarity scores come from ECAPA-TDNN cosine vs the reference wav. Treat them as a relative signal (compare engines on the same text/reference), not an absolute quality metric; listening remains the primary judge.
- Segment sizes: 3-15 s with 10 s target is tuned for XTTS conditioning. If you change `SEGMENT_*` in .env, re-prepare existing datasets with "Re-prepare".

6. torch from PyPI vs. the host driver (hit on first install, RTX 4090 + driver 550.163.01).
   - Symptom: `install.sh` printed "GPU not reachable from the container" while `nvidia-smi` on the host was fine and faster-whisper prep worked.
   - Cause: the default PyPI torch wheel (2.16.x) bundles CUDA 13, which needs a newer driver than 550.x (CUDA 12.4). faster-whisper/CTranslate2 ships CUDA 12 builds, so prep worked while torch could not init CUDA.
   - Fix: requirements.txt pins `torch==2.6.0+cu124` / `torchaudio==2.6.0+cu124` with `--extra-index-url https://download.pytorch.org/whl/cu124`. The `+cu124` local version exists only on that index, so pip resolves it deterministically even if the Dockerfile step is skipped or stale. Never replace these with plain PyPI torch pins.
   - Lesson: pin torch to the index matching the host driver's maximum CUDA version, verify wheels exist for the image's python (cp312), and check `docker exec vcl-worker python3 -c "import torch; print(torch.__version__, torch.cuda.is_available())"` after every rebuild.

7. FastAPI HTTPException bodies bypass the UI error contract.
   - `raise HTTPException(400, "...")` returns `{"detail": "..."}`, but the frontend reads `body.error`, so users saw a bare "Server error (400)".
   - Fix: a `StarletteHTTPException` handler in `app/main.py` normalizes every HTTP error to `{"error": ...}`. Keep all API errors on that shape.

8. faster-whisper vs. PyAV version drift (hit in production: 25/25 files failed prep).
   - Symptom: every file failed in `model.transcribe` with `TypeError: open() got an unexpected keyword argument 'metadata_errors'`; datasets ended up "Ready" with 0 segments.
   - Cause: faster-whisper 1.2.1 calls `av.open(..., metadata_errors="ignore")`. The loose `av>=11` spec resolved to av 19.1.0, where that parameter was removed.
   - Fix: pin `av==14.2.0` (newest release that still accepts `metadata_errors` and ships cp312 manylinux wheels; 14.4.0 has no wheel for this platform). Verified end-to-end with a real transcribe call.
   - Lesson: for packages with loose dependency specs (faster-whisper, speechbrain), pin the transitive AV/audio libs explicitly and re-verify after any upgrade. Also: a prep run where every file fails now marks the dataset `failed` (see `dataset_status` in prep.py) instead of "ready" with zero segments, and per-file warnings are shown on the dataset page.

9. coqui-tts 0.29 + torch >= 2.9 (hit in production: training job crashed at import).
   - Symptom: `ImportError: From Pytorch 2.9, the torchcodec library is required for audio IO ... pip install coqui-tts[codec]` from `TTS/__init__.py`.
   - Cause: the image had torch 2.16 (PyPI default bundles CUDA 13) because the host build never applied the cu124 pin; coqui-tts hard-fails the import on torch >= 2.9.
   - Fix: the torch pin now lives in requirements.txt itself (`+cu124` local versions via `--extra-index-url`), so no Dockerfile step is needed for correctness. `check_torch_version` in `app/services/tts_engines.py` turns the opaque ImportError into an actionable message at training/synthesis time.
   - Lesson: partial file application on the host produced an image with the av fix but PyPI torch - twice. Prefer one source of truth that survives partial updates, and tell users to verify with the docker exec one-liner.

10. HF downloads did not persist across container recreation.
    - faster-whisper downloads the whisper model via huggingface_hub into the container home, not into ./data/models (only the three pinned models go there).
    - Fix: compose sets `HF_HOME=/data/cache/hf` for both services, so whisper and any other hub downloads persist on the data volume; wipe `./data/cache` only when needed. Build-time pip caching uses a BuildKit cache mount (`--mount=type=cache,target=/root/.cache/pip`) and runtime pip installs use `PIP_CACHE_DIR=/data/cache/pip`.

11. speechbrain version triangle (hit at build: ResolutionImpossible).
    - `speechbrain 1.1.2` requires `torch>=2.7.1`; torch is locked at `2.6.0+cu124` (the last cu124 wheel build; the host driver 550.x cannot run cu126/cu13 wheels); `speechbrain 1.0.3` works with torch 2.6 but passes removed huggingface_hub kwargs (`use_auth_token`).
    - Fix: pin `speechbrain==1.0.3` and shim `hf_hub_download` in `app/services/similarity.py` (drop `use_auth_token`, short-circuit local dirs, raise ValueError for missing local files so speechbrain's custom.py fallback keeps working). One small file (`label_encoder.txt`) is still fetched by repo id once and then lives in `$HF_HOME` (= ./data/cache/hf), which is persistent.
    - Verified end-to-end on the pinned stack: encoder loads, embeddings encode, cosine self-similarity 1.0.
    - Lesson: before pinning an ML stack, dry-run the FULL combined resolution (the pieces were validated separately, which hid this triangle), and prefer a small compat shim over upgrading past a driver-bound pin.

12. coqui-tts 0.28+ training API break (hit in production: TypeError at `load_tts_samples`).
    - Three API changes landed together: (a) `load_tts_samples()` takes the full model config (which must have a `datasets` field), not a `BaseDatasetConfig`; custom formatters go via the `formatter=` kwarg; every row needs `root_path`. (b) `save_all_checkpoints` is gone - trainer 0.5 uses `save_n_checkpoints`. (c) `Trainer` takes `dashboard_logger` as its own keyword arg (not via `TrainerArgs`), and the logger interface is now `BaseDashboardLogger` with abstract `add_scalar/add_figure/add_audio/add_text/add_artifact/flush/finish` plus `train_step_stats(step, stats)`; `model_weights()` must be overridden to no-op or it iterates every parameter per log step.
    - Also: `TTS(path)` no longer loads a checkpoint from a positional string - use `TTS(model_path=..., config_path=..., gpu=...)`.
    - All call sites were re-verified against the actual coqui-tts 0.29.0 / coqui-tts-trainer 0.5.0 wheels (full `load_tts_samples` chain exercised in an isolated venv, see git history of `app/services/training.py`).
    - Lesson: when a package's release notes say "API change", diff the actual installed source of every function you call - the recipe I ported from targeted the pre-0.28 API.

13. XTTS fine-tuning requires GPTTrainer, and Qwen cloning requires the -Base model.
    - `Xtts.train_step` raises "XTTS has a dedicated trainer" on coqui-tts 0.29; training must construct `TTS.tts.layers.xtts.trainer.gpt_trainer.GPTTrainer` + `GPTTrainerConfig` exactly as the shipped recipe (`docs/reference/coqui-recipe-train_gpt_xtts.py`). `app/services/training.py` mirrors that recipe line for line where possible.
    - Recipe essentials that are easy to miss: `GPTArgs` training overrides (gpt_num_audio_tokens=1026, start/stop tokens 1024/1025, masking + perceiver flags), explicit `XttsAudioConfig(22050/22050/24000)`, optimizer AdamW betas [0.9, 0.96] wd 1e-2, and `load_tts_samples(config, ..., eval_split_max_size=config.eval_split_max_size, eval_split_size=config.eval_split_size)`.
    - Trainer 0.5 writes single files `<run_dir>/<run_name>-<date>-<hash>/checkpoint_<step>.pth` with the config embedded; inference needs `config.json` beside the file (we dump it post-fit) and loads through `TTS(model_path=<file>, config_path=...)` -> Xtts prefix-stripping.
    - Qwen3-TTS: `Qwen/Qwen3-TTS-12Hz-1.7B` is NOT the clone model. Voice clone = `-1.7B-Base` + `generate_voice_clone(text, language, ref_audio, ref_text)` (README: docs/reference/qwen3-tts-README.md). `ref_text` (transcript of the reference) materially improves quality; the worker transcribes it once with faster-whisper and caches it on the reference row (PATCH /api/references/{id} to correct it).
    - If `qwen_zero` was downloaded before this change, delete `./data/models/qwen3_tts` once so the -Base model replaces it.

14. Post-OOM VRAM retention: the worker held 22.8 GB after a crashed run.
    - Two mechanisms retain memory: exception tracebacks keep tensor frame locals alive, and PyTorch's caching allocator never returns reserved blocks without `torch.cuda.empty_cache()`. Symptom: `nvidia-smi` shows the worker at 22+ GB with nothing running, and even `torch.zeros(1).cuda()` in a new process fails because the CUDA context needs ~600 MB.
    - Fix: every job now runs in a fresh subprocess (`app.job_runner`); the OS reclaims everything on exit, and a CUDA OOM can never poison the next job (post-OOM contexts can be silently corrupted). Cost: one model load per job (~30-60 s XTTS). The parent only claims jobs, spawns children, and repairs rows when a child vanishes.
    - Lesson: for sequential GPU job queues, process-per-job is the correct default; in-process caching is an optimization to earn back deliberately, not a starting point.

15. `AttributeError: '_ProgressLogger' object has no attribute 'train...'` after a rebuild almost always means the host is running a STALE `app/services/training.py` (partial folder replacement). The r7 logger predates trainer-0.5 hooks (`train_step_stats`, `flush`, `finish`); trainer 0.5 calls them unconditionally. The current logger implements the full `BaseDashboardLogger` surface plus a `__getattr__` no-op catch-all, so protocol drift can never crash a run. Before rebuilding, verify with `grep -c "def train_step_stats" app/services/training.py` (must be >= 1).

16. `Library libcublas.so.12 is not found` from faster-whisper after the cu124 torch pin.
    - ctranslate2 bundles no CUDA libraries; it resolves them via the system loader. torch's +cu124 wheels install them under `site-packages/nvidia/*/lib` but only preload them for torch itself. Fix: the Dockerfile symlinks every `nvidia/*/lib/*.so*` into `/usr/local/lib` and runs `ldconfig`, so ctranslate2/onnxruntime/anything find them.
    - Companion bug in the same deploy: the parent's post-child status check used `get_job` without importing it, so after a child SUCCEEDED the parent overwrote the job with "spawn failed". Both fixed in revision 13; the parent only downgrades a job that is still `running` after the child exits.

16. `GPTTrainerConfig` defaults `epochs` to **1000** - always pass it explicitly.
    A run without it trains toward 1000 epochs; at ~100 steps/epoch that never terminates on its own. `checkpoint_<step>` files still land every `save_step`, so an interrupted run's results are recoverable: stop the worker (the startup reaper fails the stale job), then `python -m app.register_checkpoints <run_id>` to make the on-disk checkpoints selectable in the UI. At ~100 steps/epoch, `checkpoint_3000` is a 30-epoch model.

17. Revision 17: full defensive pass (audit round 3).
    - The checkpoint inference bug (`checkpoint_2000.pth/config.json`) came from joining a filename with `config.json`; fixed and now guarded by explicit `is_file` checks that raise clear errors.
    - Uploads stream to disk with a byte cap (previously the whole body was read into RAM before the size check); failed multi-file uploads clean up their partial directory.
    - `dataset_formatter` skips malformed metadata lines; post-fit `config.json` dump failures degrade to a warning; `/api/outputs` limit is validated (SQLite treats `LIMIT -1` as unlimited).
    - Removed the unused `html` key from the DOM builder (dormant XSS footgun); dropzones now accept Ctrl+V paste per the project README's upload spec.
    - Keyboard shortcuts (Ctrl+C/V/…) in inputs are browser-native; this app has no global key interceptor - verified by inventory of every keydown listener. If they fail, it's an extension (Vimium et al.) or the environment.

## Operational notes

- Model downloads need several GB and happen on first worker start. `HF_HUB` caching is not used; snapshots go straight to `./data/models/<key>` with a `.complete` marker. Delete a marker+dir to force re-download.
- 24 GB VRAM fits XTTS zero-shot + Qwen3-TTS (bf16) + training (batch 8) comfortably, one job at a time. `unload_engines()` clears the engine cache after every job; if VRAM ever fragments, call it between jobs (already done in the worker loop).
- Training time on RTX 4090: roughly 10-25 minutes for 30 epochs on ~200 segments. Overfitting shows as rising eval loss; pick checkpoints by similarity + listening on the Compare page, not by epoch count.
- Logs: JSON lines with `ts_utc` and `ts_local` under `./data/logs`; rotation caps per-file and total size from `.env`. The System page tails them via `/api/logs`.
- install.sh adds Docker's and NVIDIA's apt repos per their official docs. On air-gapped machines, pre-install docker + nvidia-container-toolkit and the script will skip those steps.
