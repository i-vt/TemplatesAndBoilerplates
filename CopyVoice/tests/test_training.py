"""Training helper tests. BLUF: dataset formatter, step math, checkpoint scan."""

from pathlib import Path

from app.services.training import (
    count_steps,
    dataset_formatter,
    scan_checkpoints,
)


def test_formatter_parses_metadata(tmp_path: Path):
    (tmp_path / "metadata.csv").write_text(
        "segments/a.wav|привет мир\nsegments/b.wav|вторая фраза\n", encoding="utf-8"
    )
    rows = dataset_formatter(str(tmp_path), "metadata.csv")
    assert len(rows) == 2
    assert rows[0]["audio_file"].endswith("segments/a.wav")
    assert rows[0]["text"] == "привет мир"
    assert rows[0]["language"] == "ru"
    assert rows[0]["root_path"] == str(tmp_path)  # required by coqui-tts 0.28+


def test_formatter_skips_empty_lines(tmp_path: Path):
    (tmp_path / "metadata.csv").write_text(
        "\nsegments/a.wav|текст\n\n", encoding="utf-8"
    )
    rows = dataset_formatter(str(tmp_path), "metadata.csv")
    assert len(rows) == 1


def test_count_steps():
    assert count_steps(200, 8, 30) == 25 * 30
    assert count_steps(0, 8, 30) == 0
    assert count_steps(10, 64, 1) == 1


def test_scan_checkpoints(tmp_path: Path):
    """trainer 0.5 layout: dated experiment folder with single .pth files."""
    run = tmp_path / "run"
    exp = run / "xtts-December-31-2026_06-00AM-deadbeef"
    exp.mkdir(parents=True)
    (exp / "checkpoint_500.pth").write_bytes(b"x")
    (exp / "checkpoint_250.pth").write_bytes(b"x")
    (exp / "best_model_500.pth").write_bytes(b"x")
    (exp / "best_model.pth").write_bytes(b"x")
    (exp / "config.json").write_text("{}")
    (exp / "notes.txt").write_text("not a checkpoint")
    found = scan_checkpoints(run)
    steps = [c["step"] for c in found]
    assert steps == [250, 500, 500, 10**9]  # numbered best keeps its step; bare best sorts last
    assert all(c["has_model"] for c in found)
    assert all(c["path"].endswith(".pth") for c in found)
    assert scan_checkpoints(tmp_path / "missing") == []
