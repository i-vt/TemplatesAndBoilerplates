"""Speaker similarity. BLUF: ECAPA-TDNN embeddings, cosine distance vs. a reference wav.

Version note: speechbrain is pinned to 1.0.3 because 1.1.x requires torch >= 2.7.1
and torch is pinned to 2.6.0+cu124 (driver 550.x). speechbrain 1.0.3 passes kwargs to
huggingface_hub that were removed years ago (use_auth_token), so the hub call is
shimmed below and short-circuited to local files, which models_sync always provides.
"""

import math
from pathlib import Path

_encoder = None
_device = "cpu"


def _patch_hub_for_speechbrain() -> None:
    """Make huggingface_hub tolerant of speechbrain 1.0.3's removed kwargs.

    BLUF: drop use_auth_token; if repo_id points at a local directory, serve the
    file from disk instead of the network.
    """
    import huggingface_hub

    if getattr(huggingface_hub.hf_hub_download, "_vcl_compat", False):
        return
    original = huggingface_hub.hf_hub_download

    def wrapper(repo_id=None, filename=None, *args, **kwargs):
        kwargs.pop("use_auth_token", None)
        if filename and repo_id:
            candidate = Path(str(repo_id)) / filename
            if candidate.is_file():
                return str(candidate)
        return original(repo_id=repo_id, filename=filename, *args, **kwargs)

    wrapper._vcl_compat = True  # type: ignore[attr-defined]
    huggingface_hub.hf_hub_download = wrapper


def _load_encoder(models_dir: Path):
    global _encoder, _device
    if _encoder is None:
        import torch  # lazy

        _patch_hub_for_speechbrain()
        try:
            from speechbrain.inference import EncoderClassifier  # speechbrain >= 1.0
        except ImportError:
            from speechbrain.pretrained import EncoderClassifier  # speechbrain 0.5.x

        encoder = EncoderClassifier.from_hparams(
            source=str(models_dir / "ecapa"),
            savedir=str(models_dir / "ecapa"),
        )
        _device = "cuda" if torch.cuda.is_available() else "cpu"
        _encoder = encoder.to(_device)
    return _encoder


def _embedding(model, path: Path):
    import torch  # lazy
    import torchaudio  # lazy

    wav, sr = torchaudio.load(str(path))
    if wav.dim() == 2:
        wav = wav.mean(dim=0, keepdim=True)
    if sr != 16000:
        wav = torchaudio.functional.resample(wav, sr, 16000)
    wav = wav.to(_device)
    with torch.no_grad():
        emb = model.encode_batch(wav)
    return emb.squeeze()


def cosine_similarity(path_a: Path, path_b: Path, models_dir: Path) -> float:
    """Return cosine similarity in [-1, 1]. Higher means more similar speakers."""
    model = _load_encoder(models_dir)
    a = _embedding(model, path_a)
    b = _embedding(model, path_b)
    dot = float((a * b).sum())
    denom = math.sqrt(float((a * a).sum())) * math.sqrt(float((b * b).sum()))
    if denom == 0:
        raise RuntimeError("empty embedding")
    return dot / denom
