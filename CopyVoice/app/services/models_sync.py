"""Model management. BLUF: snapshots are downloaded once into ./data/models and marked complete."""

from pathlib import Path

MODEL_DIRS = {
    "xtts_v2": "xtts_v2",
    "qwen3_tts": "qwen3_tts",
    "ecapa": "ecapa",
}

REPO_BY_KEY = {
    "xtts_v2": "XTTS_REPO",
    "qwen3_tts": "QWEN_REPO",
    "ecapa": "ECAPA_REPO",
}

COMPLETE_MARKER = ".complete"


def model_dir(models_dir: Path, key: str) -> Path:
    return models_dir / MODEL_DIRS[key]


def is_complete(models_dir: Path, key: str) -> bool:
    d = model_dir(models_dir, key)
    return d.is_dir() and (d / COMPLETE_MARKER).exists()


def download_model(models_dir: Path, key: str, repo: str, logger) -> None:
    """Download a model snapshot from Hugging Face into ./data/models."""
    from huggingface_hub import snapshot_download  # lazy

    dest = model_dir(models_dir, key)
    dest.mkdir(parents=True, exist_ok=True)
    logger.info("downloading model %s from %s", key, repo)
    snapshot_download(repo_id=repo, local_dir=str(dest))
    (dest / COMPLETE_MARKER).write_text("ok", encoding="ascii")
    logger.info("model %s ready at %s", key, dest)


def ensure_models(models_dir: Path, settings, keys: tuple[str, ...], logger) -> list[str]:
    """Download any missing model. Returns the list of keys that were downloaded."""
    repos = {
        "xtts_v2": settings.xtts_model_repo,
        "qwen3_tts": settings.qwen_tts_repo,
        "ecapa": settings.ecapa_repo,
    }
    downloaded = []
    for key in keys:
        if is_complete(models_dir, key):
            continue
        download_model(models_dir, key, repos[key], logger)
        downloaded.append(key)
    return downloaded


def models_status(models_dir: Path) -> dict:
    def dir_size(path: Path) -> int:
        if not path.is_dir():
            return 0
        return sum(p.stat().st_size for p in path.rglob("*") if p.is_file())

    status = {}
    for key, dirname in MODEL_DIRS.items():
        d = models_dir / dirname
        status[key] = {
            "downloaded": is_complete(models_dir, key),
            "size_mb": round(dir_size(d) / (1024 * 1024), 1),
        }
    return status
