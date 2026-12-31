# SBOM

BLUF: every dependency with version, when added/verified, why it is needed, and where it is used.

Dates are UTC.

## Python runtime dependencies (requirements.txt)

| Name | Version | Added | Last verified | Reason | Scope |
|---|---|---|---|---|---|
| fastapi | 0.170.8 | 2026-12-31 | 2026-12-31 | Web framework, OpenAPI generation | app/main.py, app/routers/* |
| uvicorn[standard] | >=0.30 | 2026-12-31 | 2026-12-31 | ASGI server for the web service | Dockerfile CMD, install.sh health check |
| python-multipart | >=0.0.9 | 2026-12-31 | 2026-12-31 | Multipart upload parsing | upload endpoints (datasets, references) |
| pydantic | >=2.7 | 2026-12-31 | 2026-12-31 | Request/validation models | app/schemas.py, app/config.py |
| pydantic-settings | >=2.3 | 2026-12-31 | 2026-12-31 | .env loading with fail-fast validation | app/config.py |
| coqui-tts | 0.29.0 | 2026-12-31 | 2026-12-31 | XTTS v2 inference and GPT fine-tuning (maintained Coqui fork; license: Coqui Public Model License, non-commercial) | app/services/tts_engines.py, app/services/training.py |
| qwen-tts | 0.1.1 | 2026-12-31 | 2026-12-31 | Qwen3-TTS zero-shot custom voice (Apache-2.0 weights) | app/services/tts_engines.py |
| faster-whisper | 1.2.1 | 2026-12-31 | 2026-12-31 | Russian transcription + word timestamps + VAD for dataset prep | app/services/prep.py |
| av (PyAV) | 14.2.0 | 2026-12-31 | 2026-12-31 | Audio decode for faster-whisper; pinned because av 15+ removed the `metadata_errors` argument fw 1.2.1 uses | app/services/prep.py (transitive) |
| speechbrain | 1.0.3 | 2026-12-31 | 2026-12-31 | ECAPA-TDNN speaker encoder for similarity scoring. Pinned: 1.1.x needs torch>=2.7.1 but torch is pinned to 2.6.0+cu124; the 1.0.3 hub kwargs incompatibility is shimmed in similarity.py | app/services/similarity.py |
| huggingface_hub | 0.36.2 | 2026-12-31 | 2026-12-31 | Model snapshot downloads into ./data/models | app/services/models_sync.py |
| transformers | 4.57.3 | 2026-12-31 | 2026-12-31 | Required by qwen-tts | (transitive, pinned for reproducibility) |
| torch | 2.6.0+cu124 | 2026-12-31 | 2026-12-31 | Tensor runtime for all ML engines; cu124 build to match driver 550.x (CUDA 12.4) | engines, training, similarity |
| torchaudio | 2.6.0+cu124 | 2026-12-31 | 2026-12-31 | Audio loading/resampling for similarity scoring | app/services/similarity.py, tts_engines.py |

## Dev dependencies (requirements-dev.txt)

| Name | Version | Added | Last verified | Reason | Scope |
|---|---|---|---|---|---|
| pytest | >=8.0 | 2026-12-31 | 2026-12-31 | Unit + smoke tests | tests/ |
| httpx | >=0.27 | 2026-12-31 | 2026-12-31 | TestClient transport | tests/test_api_smoke.py |

## Model weights (downloaded to ./data/models at runtime, not shipped)

| Model | Source | License | Reason |
|---|---|---|---|
| XTTS v2 | coqui/XTTS-v2 | Coqui Public Model License (non-commercial) | Zero-shot Russian voice + fine-tuning base |
| Qwen3-TTS 12Hz 1.7B-Base | Qwen/Qwen3-TTS-12Hz-1.7B-Base | Apache-2.0 | Zero-shot voice clone via `generate_voice_clone(text, language, ref_audio, ref_text)` |
| ECAPA-TDNN | speechbrain/spkrec-ecapa-voxceleb | Non-commercial research | Speaker similarity for A/B scoring |
| faster-whisper large-v3 | Systran/faster-whisper-large-v3 | MIT | Russian ASR for dataset prep |

## System packages (Docker image)

| Package | Reason |
|---|---|
| ffmpeg | Audio decode, segment cutting, loudness normalization (app/services/audio.py) |
| espeak-ng | ru-ru phonemes for the XTTS phonemizer |
| sox | Coqui-tts audio utility dependency |
| libsndfile1 | soundfile backend |

## Frontend assets

| Asset | Source | License | Reason |
|---|---|---|---|
| Inter woff2 (4 weights, latin+cyrillic) | fontsource mirror of google/fonts | SIL OFL 1.1 | UI font |
| JetBrains Mono woff2 (3 weights, latin+cyrillic) | fontsource mirror of google/fonts | SIL OFL 1.1 | Mono labels, IDs, timestamps |
| icons.svg | Hand-drawn stroke icons in this repo (24px grid, 2px stroke) | project file | UI icon set |
| assets/noise.png | Generated locally (PIL random grayscale) | project file | Dark-theme film grain overlay |
| App icons (favicon.svg, icon-*.png) | Generated locally (waveform mark) | project file | PWA/manifest icons |
