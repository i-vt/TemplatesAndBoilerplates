# syntax=docker/dockerfile:1
FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

# ffmpeg: audio decode/segment. espeak-ng: ru-ru phonemes for XTTS. sox: coqui audio ops.
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg \
      espeak-ng \
      sox \
      libsndfile1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Runtime pip installs (manual fixes inside the container) cache on the data volume.
ENV PIP_CACHE_DIR=/data/cache/pip

COPY requirements.txt ./
# requirements.txt pins torch==2.6.0+cu124 via the PyTorch cu124 index
# (driver 550.x maxes at CUDA 12.4; PyPI's default torch bundles CUDA 13 and breaks,
# and coqui-tts 0.29 refuses torch >= 2.9). Keep the pin there, not here.
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install -r requirements.txt

# torch's +cu124 wheels install CUDA libraries under site-packages/nvidia/*/lib,
# which only torch preloads (by absolute path). Native consumers like ctranslate2
# (faster-whisper) resolve them via the system loader instead - put them on it.
RUN set -e; \
    for d in /usr/local/lib/python3.12/site-packages/nvidia/*/lib; do \
      [ -d "$d" ] || continue; \
      for f in "$d"/*.so*; do \
        [ -e "$f" ] || continue; \
        base="$(basename "$f")"; \
        [ -e "/usr/local/lib/$base" ] || ln -sf "$f" "/usr/local/lib/$base"; \
      done; \
    done; \
    ldconfig

COPY app ./app

EXPOSE 8500

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8500"]
