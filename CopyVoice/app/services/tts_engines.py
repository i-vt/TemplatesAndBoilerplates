"""TTS engine wrappers. BLUF: heavy ML imports stay lazy so the web process stays light.

Engines:
    xtts_zero      XTTS v2 zero-shot clone from a reference wav
    qwen_zero      Qwen3-TTS -Base voice clone from a reference wav + transcript
    xtts_finetuned a checkpoint produced by a training run
"""

from pathlib import Path

def check_torch_version(version: str) -> str | None:
    """Return an error string when torch is incompatible, else None. Pure; testable."""
    base = version.split("+")[0]
    parts = base.split(".")
    try:
        major, minor = int(parts[0]), int(parts[1])
    except (IndexError, ValueError):
        return None
    if (major, minor) >= (2, 9):
        return (
            f"torch {version} is installed, but coqui-tts 0.29 requires the torchcodec "
            "library with torch >= 2.9, and torchcodec has no cu124 build for driver "
            "550.x. Rebuild the image so the Dockerfile installs torch 2.6.0 from the "
            "cu124 wheel index: docker compose build --no-cache"
        )
    return None


def ensure_torch_compat() -> None:
    import torch  # lazy

    problem = check_torch_version(torch.__version__)
    if problem:
        raise RuntimeError(problem)


_QWEN_LANGUAGE = {
    "ru": "Russian",
    "en": "English",
    "zh": "Chinese",
    "ja": "Japanese",
    "ko": "Korean",
    "fr": "French",
    "de": "German",
    "es": "Spanish",
    "pt": "Portuguese",
    "it": "Italian",
    "th": "Thai",
    "ar": "Arabic",
    "pl": "Polish",
    "tr": "Turkish",
    "vi": "Vietnamese",
    "id": "Indonesian",
}

_cache: dict = {}


def _xtts(models_dir: Path, checkpoint: Path | None = None):
    key = ("xtts", str(checkpoint) if checkpoint else "base")
    if key not in _cache:
        ensure_torch_compat()
        from TTS.api import TTS  # lazy: torch

        # coqui-tts 0.28+: path-based loading needs explicit model_path/config_path
        # kwargs; a positional string is treated as a registry model name.
        # checkpoint is a trainer-0.5 .pth FILE; config.json lives in the same dir.
        if checkpoint is not None:
            model_path = Path(checkpoint)
            config_path = model_path.parent / "config.json"
            if not model_path.is_file():
                raise FileNotFoundError(f"checkpoint file not found: {model_path}")
            if not config_path.is_file():
                raise FileNotFoundError(
                    f"config.json missing beside checkpoint: {config_path}"
                )
            _cache[key] = TTS(
                model_path=str(model_path),
                config_path=str(config_path),
                gpu=True,
            )
        else:
            base = models_dir / "xtts_v2"
            if not (base / "config.json").is_file():
                raise FileNotFoundError(f"base model not found under {base}")
            _cache[key] = TTS(
                model_path=str(base),
                config_path=str(base / "config.json"),
                gpu=True,
            )
    return _cache[key]


def _qwen(models_dir: Path):
    if "qwen" not in _cache:
        import torch  # lazy
        from qwen_tts import Qwen3TTSModel  # lazy: torch

        # Voice clone requires the -Base model (see docs/reference/qwen3-tts-README.md).
        _cache["qwen"] = Qwen3TTSModel.from_pretrained(
            str(models_dir / "qwen3_tts"),
            device_map="cuda:0",
            dtype=torch.bfloat16,
        )
    return _cache["qwen"]


def unload_engines() -> None:
    """Free GPU memory: drop engine refs, gc, and release the CUDA allocator cache."""
    _cache.clear()
    try:
        import gc

        gc.collect()
        import torch

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:
        pass


def synthesize(
    engine: str,
    text: str,
    out_path: Path,
    *,
    reference_wav: Path | None,
    ref_text: str | None,
    checkpoint: Path | None,
    language: str,
    models_dir: Path,
) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if reference_wav is not None and not Path(reference_wav).is_file():
        raise FileNotFoundError(f"reference wav not found: {reference_wav}")
    if engine == "xtts_zero":
        tts = _xtts(models_dir)
        tts.tts_to_file(
            text=text,
            file_path=str(out_path),
            speaker_wav=str(reference_wav),
            language=language,
        )
        return
    if engine == "xtts_finetuned":
        if checkpoint is None:
            raise ValueError("xtts_finetuned requires a checkpoint")
        # XTTS conditions every synthesis on a speaker wav - even after a
        # fine-tune (the recipe's own test sentences pass one). Use the reference.
        if reference_wav is None:
            raise ValueError(
                "xtts_finetuned needs a reference voice for conditioning"
            )
        tts = _xtts(models_dir, checkpoint=checkpoint)
        tts.tts_to_file(
            text=text,
            file_path=str(out_path),
            speaker_wav=str(reference_wav),
            language=language,
        )
        return
    if engine == "qwen_zero":
        if reference_wav is None:
            raise ValueError("qwen_zero requires a reference")
        if not ref_text:
            raise ValueError("qwen_zero requires a reference transcript (ref_text)")
        model = _qwen(models_dir)
        lang = _QWEN_LANGUAGE.get(language, _QWEN_LANGUAGE["ru"])
        wavs, sr = model.generate_voice_clone(
            text=text,
            language=lang,
            ref_audio=str(reference_wav),
            ref_text=ref_text,
        )
        _write_wavs(wavs, sr, out_path)
        return
    raise ValueError(f"unknown engine: {engine}")


def _write_wavs(wavs, sr: int, out_path: Path) -> None:
    import torch  # lazy
    from torchaudio import save as ta_save

    if len(wavs) == 0:
        raise RuntimeError("engine returned no audio")
    audio = wavs[0] if isinstance(wavs, (list, tuple)) else wavs
    audio = torch.as_tensor(audio)  # Qwen returns numpy arrays per its README
    audio = audio.detach().cpu().float()
    if audio.dim() == 1:
        audio = audio.unsqueeze(0)
    ta_save(str(out_path), audio, sr)
