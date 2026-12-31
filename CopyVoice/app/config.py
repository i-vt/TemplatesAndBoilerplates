"""Application configuration. BLUF: all settings come from .env; invalid values fail fast."""

from functools import lru_cache
from pathlib import Path

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.constants import APP_NAME


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = APP_NAME
    app_version: str = "0.1.0"

    data_dir: Path = Field(default=Path("./data"))
    host: str = Field(default="0.0.0.0")
    app_port: int = Field(default=8500)
    log_level: str = Field(default="INFO")
    log_max_mb_per_file: int = Field(default=10)
    log_max_total_mb: int = Field(default=100)
    log_backup_count: int = Field(default=5)

    rate_limit_requests: int = Field(default=5000)
    rate_limit_window_seconds: int = Field(default=60)

    upload_max_mb: int = Field(default=512)

    whisper_model: str = Field(default="large-v3")
    whisper_device: str = Field(default="cuda")
    whisper_compute_type: str = Field(default="float16")
    segment_min_seconds: float = Field(default=3.0)
    segment_max_seconds: float = Field(default=15.0)
    segment_target_seconds: float = Field(default=10.0)

    train_epochs: int = Field(default=30)
    train_batch_size: int = Field(default=8)
    train_eval_batch_size: int = Field(default=4)
    train_lr: float = Field(default=5e-6)
    train_save_step: int = Field(default=500)

    xtts_model_repo: str = Field(default="coqui/XTTS-v2")
    qwen_tts_repo: str = Field(default="Qwen/Qwen3-TTS-12Hz-1.7B-Base")
    ecapa_repo: str = Field(default="speechbrain/spkrec-ecapa-voxceleb")

    worker_poll_seconds: float = Field(default=2.0)
    worker_stale_minutes: int = Field(default=30)

    @field_validator("log_level")
    @classmethod
    def _check_log_level(cls, v: str) -> str:
        allowed = {"DEBUG", "INFO", "WARNING", "ERROR"}
        if v.upper() not in allowed:
            raise ValueError(f"log_level must be one of {sorted(allowed)}, got {v!r}")
        return v.upper()

    @field_validator("app_port")
    @classmethod
    def _check_port(cls, v: int) -> int:
        if not (1 <= v <= 65535):
            raise ValueError(f"app_port must be 1-65535, got {v}")
        return v

    @property
    def logs_dir(self) -> Path:
        return self.data_dir / "logs"

    @property
    def models_dir(self) -> Path:
        return self.data_dir / "models"

    @property
    def datasets_dir(self) -> Path:
        return self.data_dir / "datasets"

    @property
    def references_dir(self) -> Path:
        return self.data_dir / "references"

    @property
    def runs_dir(self) -> Path:
        return self.data_dir / "runs"

    @property
    def outputs_dir(self) -> Path:
        return self.data_dir / "outputs"

    @property
    def db_path(self) -> Path:
        return self.data_dir / "app.db"

    def ensure_dirs(self) -> None:
        for p in (
            self.data_dir,
            self.logs_dir,
            self.models_dir,
            self.datasets_dir,
            self.references_dir,
            self.runs_dir,
            self.outputs_dir,
            self.data_dir / "tmp",
        ):
            p.mkdir(parents=True, exist_ok=True)


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    try:
        s.ensure_dirs()
    except OSError as exc:
        raise RuntimeError(f"DATA_DIR not writable: {exc}") from exc
    return s
