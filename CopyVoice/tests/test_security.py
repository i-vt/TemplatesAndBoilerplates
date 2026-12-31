"""Security helper tests. BLUF: magic-byte sniffing, filename safety, rate limiting."""

from pathlib import Path

from app.security import RateLimiter, safe_name, sniff_audio


def _tmp_with(tmp_path: Path, name: str, head: bytes) -> Path:
    p = tmp_path / name
    p.write_bytes(head + b"\x00" * 128)
    return p


def test_sniff_wav(tmp_path):
    assert sniff_audio(_tmp_with(tmp_path, "a.wav", b"RIFF")) == ".wav"


def test_sniff_ogg_container(tmp_path):
    # OggS is the shared magic for ogg and opus containers; both decode as .ogg
    assert sniff_audio(_tmp_with(tmp_path, "a.ogg", b"OggS")) == ".ogg"
    assert sniff_audio(_tmp_with(tmp_path, "a.opus", b"OggS")) == ".ogg"


def test_sniff_flac(tmp_path):
    assert sniff_audio(_tmp_with(tmp_path, "a.flac", b"fLaC")) == ".flac"


def test_sniff_mp3(tmp_path):
    assert sniff_audio(_tmp_with(tmp_path, "a.mp3", b"ID3\x04")) == ".mp3"
    assert sniff_audio(_tmp_with(tmp_path, "b.mp3", b"\xff\xfb\x90")) == ".mp3"


def test_sniff_m4a_requires_ftyp(tmp_path):
    good = tmp_path / "a.m4a"
    good.write_bytes(b"\x00\x00\x00\x20ftypisom" + b"\x00" * 64)
    assert sniff_audio(good) == ".m4a"
    bad = tmp_path / "b.m4a"
    bad.write_bytes(b"\x00\x00\x00\x20freex" + b"\x00" * 64)
    assert sniff_audio(bad) is None


def test_sniff_unknown(tmp_path):
    assert sniff_audio(_tmp_with(tmp_path, "a.wav", b"PK\x03\x04")) is None


def test_safe_name_strips_path():
    assert safe_name("../../etc/passwd") == "passwd"
    assert safe_name("..\\..\\evil.wav") == "evil.wav"
    assert safe_name("my file (1).wav") == "my file _1_.wav"


def test_rate_limiter_window():
    limiter = RateLimiter(max_requests=2, window_seconds=60)
    assert limiter.allow("ip1")
    assert limiter.allow("ip1")
    assert not limiter.allow("ip1")
    assert limiter.allow("ip2")
