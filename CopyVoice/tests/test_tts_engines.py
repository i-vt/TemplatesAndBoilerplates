"""Engine guard tests. BLUF: torch >= 2.9 must produce an actionable error (no torch import needed)."""

from app.services.tts_engines import check_torch_version


def test_torch_29_rejected():
    msg = check_torch_version("2.16.0")
    assert msg is not None
    assert "cu124" in msg


def test_torch_26_accepted():
    assert check_torch_version("2.6.0+cu124") is None
    assert check_torch_version("2.6.0") is None


def test_torch_28_accepted():
    assert check_torch_version("2.8.1") is None


def test_malformed_version_ignored():
    assert check_torch_version("unknown") is None
