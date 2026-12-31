"""Segmentation logic tests. BLUF: build_utterances is pure and covers merge/split rules."""

from app.services.prep import PrepStats, build_utterances, dataset_status


def words(start: float, count: int, step: float = 0.4, dur: float = 0.3):
    """count words, each `dur` long, spaced by `step`, starting at `start`."""
    out = []
    t = start
    for i in range(count):
        out.append((f"w{i}", t, t + dur))
        t += step
    return out


def test_empty():
    assert build_utterances([], 3, 15, 10) == []


def test_merge_until_target():
    ws = words(0, 30, step=0.4, dur=0.3)  # ~12 s total
    utts = build_utterances(ws, min_s=3, max_s=15, target_s=10)
    assert len(utts) >= 1
    for u in utts:
        assert u.end - u.start <= 15
        assert u.text


def test_pause_after_target_splits():
    ws = words(0, 25, step=0.4, dur=0.3)  # ~10 s
    # long pause, then more words
    ws += words(10.5, 10, step=0.4, dur=0.3)
    utts = build_utterances(ws, min_s=3, max_s=15, target_s=10)
    assert len(utts) == 2
    assert utts[0].end <= 10.0
    assert utts[1].start >= 10.5


def test_max_length_hard_split():
    ws = words(0, 80, step=0.4, dur=0.3)  # ~32 s, no pauses
    utts = build_utterances(ws, min_s=3, max_s=15, target_s=10)
    assert len(utts) >= 2
    for u in utts:
        assert u.end - u.start <= 15.0 + 0.31  # word granularity


def test_short_tail_merges_into_previous():
    ws = words(0, 20, step=0.4, dur=0.3)   # ~8 s
    ws += words(8.5, 2, step=0.3, dur=0.2)  # short fragment
    utts = build_utterances(ws, min_s=3, max_s=15, target_s=10)
    assert len(utts) == 1
    assert utts[0].end > 8.6


def test_short_fragment_dropped_when_merge_impossible():
    ws = words(0, 3, step=0.3, dur=0.2)  # 1 s, too short
    utts = build_utterances(ws, min_s=3, max_s=15, target_s=10)
    assert utts == []


def test_dataset_status_failed_when_no_segments():
    stats = PrepStats(files_total=25, files_failed=25, segments=0)
    assert dataset_status(stats) == "failed"


def test_dataset_status_ready_with_some_failures():
    stats = PrepStats(files_total=25, files_failed=3, segments=180)
    assert dataset_status(stats) == "ready"
