# Voice Clone Lab

Local voice cloning for one user: zero-shot TTS with XTTS v2 and Qwen3-TTS, plus XTTS v2 GPT fine-tuning on your own recordings, with a side-by-side comparison view scored by speaker similarity.

All data stays on the machine. Models, datasets, checkpoints, outputs and logs live under `./data`. Download caches (Hugging Face hub, pip) live under `./data/cache` and persist across container recreation — wipe them only when you need the disk back.

## Flow

```
raw recordings ──> dataset prep (transcribe ru + split) ──> segments + metadata.csv
                                                        │
reference sample ──> zero-shot engines (xtts_zero, qwen_zero) ──> synthesis jobs
segments ──> training run (XTTS v2 GPT) ──> checkpoints ──> xtts_finetuned synthesis
all outputs ──> Compare page (players + ECAPA cosine similarity vs reference)
```

## Quick start (Debian 12/13, root, Docker pre-installed is not required)

```bash
./install.sh            # or: bash install.sh
                        # installs docker + compose plugin + nvidia-container-toolkit if missing,
                        # builds the image, starts web + worker, runs GPU smoke check
```

Then open `http://127.0.0.1:8500`.

First start downloads the model snapshots into `./data/models` (several GB, kept across restarts):

- `coqui/XTTS-v2` (zero-shot + fine-tuning base; non-commercial license)
- `Qwen/Qwen3-TTS-12Hz-1.7B-Base` (zero-shot voice clone; Apache-2.0)
- `speechbrain/spkrec-ecapa-voxceleb` (similarity scoring)

Upgrading from a pre-0.1.1 copy? Delete `./data/models/qwen3_tts` once so the correct Qwen model (`-Base`) is downloaded. Authoritative dependency docs live in `docs/reference/`.

### Daily use

1. **Datasets**: drop your 25 wavs (or any audio) in. A background job transcribes (Russian, faster-whisper large-v3) and splits into 3-15 s segments. Review, exclude or delete bad segments.
2. **Compare**: upload one clean reference sample of the voice (10-30 s).
3. **Synthesize / Compare**: type text, run engines. Fine-tuned checkpoints appear after training.
4. **Training**: pick the dataset, start a run (30 epochs is a good first run for ~30 min of speech). Checkpoints are saved every N steps and can be compared individually.
5. **Jobs / System**: progress, logs, worker heartbeat, model status.

## Operations

```bash
./install.sh                 # persistent setup (root): survives reboots, creates .env
./install.sh --reset --yes   # full reset first (delegates to reset.sh --clean)
./start.sh                   # clean start, NO reboot persistence (kills hanging containers)
./reset.sh                   # fresh containers + prune docker cache
./reset.sh --clean           # also wipe ALL of ./data and start over (asks; --yes skips)
./uninstall.sh               # remove containers + image (keeps ./data)
./uninstall.sh --purge       # also delete ./data
```

All scripts create `.env` from `.env.example` if none exists. Persistence model:
`install.sh` enables docker at boot and sets `VCL_RESTART=unless-stopped` in `.env`;
`start.sh` overrides it to `no` for a session-only start.

Jobs (prep, training, synthesis) each run in a short-lived subprocess so GPU memory is
fully reclaimed between runs. The trade-off is one model load per job (~30-60 s for
XTTS) before work begins.

## Development

```bash
pip install -r requirements-dev.txt   # web stack only; no torch needed for tests
python3 -m pytest tests/ -q           # 44 unit + smoke tests
```

Bare-metal run (no Docker), GPU host:

```bash
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --port 8500          # web
python -m app.worker_main                 # worker (needs the GPU)
```

## Layout

```
app/
  main.py            FastAPI app: middleware (security headers, rate limit, access log), static SPA
  worker_main.py     GPU job worker (claims sqlite queue jobs)
  config.py          pydantic-settings; .env validated at startup, fail fast
  db.py              sqlite schema + job queue (atomic claim)
  routers/           datasets, references, runs, synthesize, compare, jobs, files, system
  services/          prep (whisper+split), training (XTTS GPT), tts_engines, similarity, models_sync
  static/            SPA (vanilla JS), fonts, icons, locales (en/ru)
tests/               unit + API smoke tests
docs/                API.md, SBOM.md, KNOWLEDGE-TRANSFER.md, DESIGN-SYSTEM.md
```

## Notes and licenses

- Only clone your own voice or a voice you have explicit consent to clone.
- XTTS v2 weights: Coqui Public Model License (non-commercial). Qwen3-TTS: Apache-2.0. faster-whisper models: MIT. ECAPA checkpoint: speechbrain non-commercial research license. See docs/SBOM.md.
- Endpoints are unauthenticated by design (single-user localhost). Do not expose the port to a network. See docs/API.md.
