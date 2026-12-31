"""Config validation tests. BLUF: bad .env values fail fast with a clear error."""

import pytest
from pydantic import ValidationError

from app.config import Settings, get_settings


def test_defaults_ok():
    s = Settings(_env_file=None)
    assert s.app_port == 8500
    assert s.log_level == "INFO"


def test_invalid_log_level_rejected(monkeypatch):
    monkeypatch.setenv("LOG_LEVEL", "CHATTY")
    with pytest.raises(ValidationError):
        Settings(_env_file=None)


def test_invalid_port_rejected(monkeypatch):
    monkeypatch.setenv("APP_PORT", "70000")
    with pytest.raises(ValidationError):
        Settings(_env_file=None)


def test_env_overrides(monkeypatch):
    monkeypatch.setenv("APP_PORT", "9000")
    monkeypatch.setenv("SEGMENT_TARGET_SECONDS", "12")
    s = Settings(_env_file=None)
    assert s.app_port == 9000
    assert s.segment_target_seconds == 12.0


def test_derived_paths():
    s = Settings(_env_file=None)
    assert str(s.models_dir).endswith("models")
    assert str(s.db_path).endswith("app.db")


def test_cached_settings():
    get_settings.cache_clear()
    s1 = get_settings()
    s2 = get_settings()
    assert s1 is s2
