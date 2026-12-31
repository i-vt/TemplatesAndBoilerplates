"""API smoke tests. BLUF: TestClient against the real app with an isolated DATA_DIR.

GPU jobs are only queued here (no worker runs during tests).
"""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from tests.conftest import make_wav_bytes


@pytest.fixture(scope="module")
def client():
    return TestClient(app, raise_server_exceptions=False)


def test_healthz(client):
    res = client.get("/healthz")
    assert res.status_code == 200
    assert res.text == "ok"


def test_openapi_available(client):
    res = client.get("/api/openapi.json")
    assert res.status_code == 200
    paths = res.json()["paths"]
    assert "/api/synthesize" in paths
    assert "/api/datasets" in paths


def test_system_status(client):
    res = client.get("/api/system")
    assert res.status_code == 200
    body = res.json()
    assert "models" in body
    assert body["models"]["xtts_v2"]["downloaded"] is False


def test_dataset_upload_creates_prep_job(client):
    wav = make_wav_bytes()
    res = client.post(
        "/api/datasets",
        data={"name": "smoke"},
        files=[("files", ("a.wav", wav, "audio/wav")),
               ("files", ("b.wav", wav, "audio/wav"))],
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["files_saved"] == 2
    job = client.get("/api/jobs/" + body["job_id"]).json()
    assert job["type"] == "dataset_prep"
    assert job["status"] == "queued"


def test_dataset_upload_rejects_non_audio(client):
    res = client.post(
        "/api/datasets",
        data={"name": "bad"},
        files=[("files", ("x.wav", b"not audio at all", "audio/wav"))],
    )
    assert res.status_code == 400


def test_reference_upload_and_listing(client):
    wav = make_wav_bytes()
    res = client.post(
        "/api/references",
        data={"name": "speaker5"},
        files=[("file", ("ref.wav", wav, "audio/wav"))],
    )
    assert res.status_code == 200, res.text
    ref_id = res.json()["id"]
    res = client.get("/api/references")
    ids = [r["id"] for r in res.json()["references"]]
    assert ref_id in ids


def test_reference_upload_rejects_garbage(client):
    res = client.post(
        "/api/references",
        data={"name": "bad"},
        files=[("file", ("r.wav", b"garbage content here", "audio/wav"))],
    )
    assert res.status_code == 400


def test_reference_from_dataset_segment(client):
    """A training segment becomes a reference voice with its transcript attached."""
    import wave as wavemod

    from app.config import get_settings
    from app.db import get_conn, new_id, utcnow

    settings = get_settings()
    ds_id = new_id()
    ds_dir = settings.datasets_dir / ds_id / "segments"
    ds_dir.mkdir(parents=True, exist_ok=True)
    seg_file = ds_dir / "seg_001.wav"
    with wavemod.open(str(seg_file), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(24000)
        w.writeframes(b"\x00\x00" * 24000)
    conn = get_conn(settings.db_path)
    conn.execute(
        "INSERT INTO datasets (id, name, status, created_at) VALUES (?,?,?,?)",
        (ds_id, "src", "ready", utcnow()),
    )
    seg_id = new_id()
    conn.execute(
        "INSERT INTO segments (id, dataset_id, file, text, duration, included,"
        " created_at) VALUES (?,?,?,?,?,1,?)",
        (seg_id, ds_id, "segments/seg_001.wav", "привет мир", 1.0, utcnow()),
    )
    res = client.post("/api/references/from_segment", json={"segment_id": seg_id})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["ref_text"] == "привет мир"
    refs = client.get("/api/references").json()["references"]
    assert any(r["id"] == body["id"] and r["ref_text"] == "привет мир" for r in refs)
    # cleanup so other tests see an empty reference list
    conn.execute("DELETE FROM reference_voices WHERE id=?", (body["id"],))
    conn.execute("DELETE FROM segments WHERE dataset_id=?", (ds_id,))
    conn.execute("DELETE FROM datasets WHERE id=?", (ds_id,))


def test_synthesize_requires_reference_for_zero_shot(client):
    res = client.post("/api/synthesize", json={
        "text": "привет", "engine": "xtts_zero", "language": "ru",
    })
    assert res.status_code == 400


def test_synthesize_queues_job(client):
    wav = make_wav_bytes()
    ref = client.post(
        "/api/references",
        data={"name": "spk"},
        files=[("file", ("r.wav", wav, "audio/wav"))],
    ).json()
    res = client.post("/api/synthesize", json={
        "text": "привет мир", "engine": "xtts_zero",
        "reference_id": ref["id"], "language": "ru",
    })
    assert res.status_code == 200
    job = client.get("/api/jobs/" + res.json()["job_id"]).json()
    assert job["status"] in ("queued", "running")
    assert job["payload"]["engine"] == "xtts_zero"


def test_train_rejects_unready_dataset(client):
    datasets = client.get("/api/datasets").json()["datasets"]
    ds_id = datasets[0]["id"]
    res = client.post("/api/runs", json={
        "name": "r1", "dataset_id": ds_id, "epochs": 2,
    })
    assert res.status_code == 409


def test_compare_validates_engines(client):
    res = client.post("/api/compare", json={
        "text": "привет", "reference_id": "nope",
        "engines": ["xtts_zero", "qwen_zero"],
    })
    assert res.status_code == 404


def test_file_traversal_blocked(client):
    res = client.get("/api/files/outputs/..%2f..%2f.env")
    assert res.status_code in (403, 404)
    assert res.status_code != 200


def test_security_headers_present(client):
    res = client.get("/healthz")
    assert res.headers["x-content-type-options"] == "nosniff"
    assert "frame-ancestors" in res.headers["content-security-policy"]


def test_static_index_served(client):
    res = client.get("/")
    assert res.status_code == 200
    assert "Voice Clone Lab" in res.text


def test_validation_error_format(client):
    res = client.post("/api/synthesize", json={"text": "", "engine": "nope"})
    assert res.status_code == 422
    assert res.json()["error"] == "validation failed"


def test_unknown_api_path_returns_error_body(client):
    res = client.get("/api/definitely-not-a-route")
    assert res.status_code == 404
    assert res.json()["error"]


def test_run_rejects_ready_dataset_with_too_few_segments(client):
    """400 branch: dataset is ready but has < 10 included segments."""
    wav = make_wav_bytes()
    ds_id = client.post(
        "/api/datasets",
        data={"name": "tiny"},
        files=[("files", ("a.wav", wav, "audio/wav"))],
    ).json()["dataset_id"]

    from app.config import get_settings
    from app.db import get_conn, new_id, utcnow

    conn = get_conn(get_settings().db_path)
    conn.execute("UPDATE datasets SET status='ready' WHERE id=?", (ds_id,))
    for i in range(3):
        conn.execute(
            "INSERT INTO segments (id, dataset_id, file, text, duration, included,"
            " created_at) VALUES (?,?,?,?,?,1,?)",
            (new_id(), ds_id, f"segments/s{i}.wav", "текст", 5.0, utcnow()),
        )
    res = client.post("/api/runs", json={"name": "r1", "dataset_id": ds_id, "epochs": 2})
    assert res.status_code == 400
    assert "included segments" in res.json()["error"]
