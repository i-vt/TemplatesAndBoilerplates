"""XTTS v2 GPT fine-tuning. BLUF: mirrors the official coqui-tts 0.29 recipe
(docs/reference/coqui-recipe-train_gpt_xtts.py) with the dataset paths swapped for ours.

Differences from the recipe, each deliberate:
    - custom formatter via the load_tts_samples(formatter=...) kwarg (our metadata layout
      is not LJSpeech's wavs/ + 3-column format)
    - max_wav_length 330750 (15 s @ 22050 Hz) to match our prep pipeline's segment cap
    - eval_split_size 0.05 and one test sentence built from the first dataset segment
    - grad_accum_steps=1 (single GPU, batch 8 fits in 24 GB VRAM)
    - save_n_checkpoints=5 so checkpoints can be compared on the Compare page
    - dashboard_logger= our progress logger (BaseDashboardLogger interface, trainer 0.5)

A tolerant progress logger writes <run_dir>/progress.json for the worker to read.
Checkpoints land under <run_dir>/checkpoint_<step>/ and load for inference through
Xtts.get_compatible_checkpoint_state_dict (strips the "xtts." GPTTrainer prefix).
"""

import json
import re
from pathlib import Path

CKPT_FILE_RE = re.compile(r"^checkpoint_(\d+)\.pth$")
BEST_FILE_RE = re.compile(r"^best_model(?:_(\d+))?\.pth$")


def dataset_formatter(root_path: str, meta_file: str, **kwargs):
    """Coqui formatter for 'segments/<file>.wav|<text>' metadata lines.

    coqui-tts 0.28+ requires a root_path key on every row (add_extra_keys uses it).
    """
    rows = []
    meta_path = Path(root_path) / meta_file
    with meta_path.open(encoding="utf-8") as fh:
        for line in fh:
            line = line.rstrip("\n")
            if not line or "|" not in line:
                continue  # skip malformed lines instead of crashing the load
            audio_file, text = line.split("|", 1)
            rows.append(
                {
                    "root_path": str(root_path),
                    "audio_file": str(Path(root_path) / audio_file),
                    "text": text,
                    "speaker_name": "speaker5",
                    "language": "ru",
                }
            )
    return rows


class _ProgressLogger:
    """Best-effort dashboard logger for coqui-tts-trainer 0.5; writes progress.json.

    Implements the BaseDashboardLogger interface (see trainer/logging/base_dash_logger.py).
    Everything is a no-op except train_step_stats, which records step + loss dict.
    Never raises: unknown hooks resolve to no-ops via __getattr__ so protocol drift
    in coqui/trainer cannot crash a training run. Progress display is best-effort.
    """

    def __init__(self, path: Path, total_steps: int) -> None:
        self.path = path
        self.total_steps = max(1, total_steps)

    def __getattr__(self, name: str):
        # Only called when normal attribute lookup fails. Covers any hook the
        # coqui/trainer logging protocol adds (or accesses) that we do not know.
        return lambda *args, **kwargs: None

    def _write(self, step: int, stats: dict | None = None) -> None:
        try:
            payload = {
                "step": step,
                "total_steps": self.total_steps,
                "percent": round(min(100.0, step / self.total_steps * 100.0), 2),
            }
            if stats:
                payload["loss"] = stats
            self.path.write_text(json.dumps(payload), encoding="ascii")
        except OSError:
            pass

    # BaseDashboardLogger interface (coqui-tts-trainer 0.5)
    def add_scalar(self, title: str, value: float, step: int) -> None:
        return

    def add_figure(self, title: str, figure, step: int) -> None:
        return

    def add_audio(self, title: str, audio, step: int, sample_rate: int) -> None:
        return

    def add_text(self, title: str, text: str, step: int) -> None:
        return

    def add_artifact(self, file_or_dir, name: str, artifact_type: str,
                     aliases=None) -> None:
        return

    def flush(self) -> None:
        return

    def finish(self) -> None:
        return

    def add_config(self, config) -> None:
        return

    def model_weights(self, model, step: int) -> None:
        return  # skip per-parameter stats; far too noisy for progress.json

    def train_step_stats(self, step: int, stats: dict) -> None:
        clean = {k: round(float(v), 5) for k, v in stats.items()
                 if isinstance(v, (int, float))}
        self._write(step, clean)

    def train_epoch_stats(self, step: int, stats: dict) -> None:
        return

    def eval_stats(self, step: int, stats: dict) -> None:
        return

    # Other known BaseDashboardLogger hooks: all no-ops.
    def train_figures(self, step: int, figures: dict) -> None:
        return

    def eval_figures(self, step: int, figures: dict) -> None:
        return

    def train_audios(self, step: int, audios: dict, sample_rate: int) -> None:
        return

    def eval_audios(self, step: int, audios: dict, sample_rate: int) -> None:
        return

    def test_audios(self, step: int, audios: dict, sample_rate: int) -> None:
        return

    def test_figures(self, step: int, figures: dict) -> None:
        return


def count_steps(samples: int, batch_size: int, epochs: int) -> int:
    if samples <= 0 or batch_size <= 0:
        return 0
    return -(-samples // batch_size) * epochs


def _first_test_sentence(dataset_dir: Path) -> dict | None:
    """Build one XTTS test sentence from the first dataset segment."""
    meta = dataset_dir / "metadata.csv"
    try:
        line = next(l for l in meta.read_text(encoding="utf-8").splitlines() if l.strip())
    except (OSError, StopIteration):
        return None
    audio_file, text = line.split("|", 1)
    wav = dataset_dir / audio_file
    if not wav.is_file():
        return None
    return {
        "text": text[:200],
        "speaker_wav": [str(wav)],
        "language": "ru",
    }


def train_xtts(
    dataset_dir: Path,
    run_dir: Path,
    base_model_dir: Path,
    params: dict,
    models_dir: Path,
    logger,
) -> dict:
    """Fine-tune the XTTS v2 GPT with the official GPTTrainer. Returns a summary."""
    from app.services.tts_engines import ensure_torch_compat

    ensure_torch_compat()

    from trainer import Trainer, TrainerArgs  # lazy

    from TTS.config.shared_configs import BaseDatasetConfig  # lazy
    from TTS.tts.configs.xtts_config import XttsAudioConfig  # lazy
    from TTS.tts.datasets import load_tts_samples  # lazy
    from TTS.tts.layers.xtts.trainer.gpt_trainer import (  # lazy
        GPTArgs,
        GPTTrainer,
        GPTTrainerConfig,
    )

    epochs = int(params["epochs"])
    batch_size = int(params["batch_size"])
    eval_batch_size = int(params["eval_batch_size"])
    lr = float(params["lr"])
    save_step = int(params["save_step"])
    run_name = "xtts"
    run_dir.mkdir(parents=True, exist_ok=True)

    for required in ("model.pth", "config.json", "vocab.json", "dvae.pth", "mel_stats.pth"):
        if not (base_model_dir / required).is_file():
            raise FileNotFoundError(f"base model file missing: {base_model_dir / required}")
    if not (dataset_dir / "metadata.csv").is_file():
        raise FileNotFoundError(f"metadata.csv not found in {dataset_dir}")

    dataset_config = BaseDatasetConfig(
        formatter="ljspeech",  # unused: our formatter callable is passed to load_tts_samples
        dataset_name="xtts_finetune",
        path=str(dataset_dir),
        meta_file_train="metadata.csv",
        language="ru",
    )
    audio_config = XttsAudioConfig(
        sample_rate=22050, dvae_sample_rate=22050, output_sample_rate=24000
    )
    model_args = GPTArgs(
        max_conditioning_length=132300,  # 6 s
        min_conditioning_length=66150,  # 3 s
        debug_loading_failures=False,
        max_wav_length=330750,  # 15 s @ 22050 Hz, matches the prep segment cap
        max_text_length=200,
        mel_norm_file=str(base_model_dir / "mel_stats.pth"),
        dvae_checkpoint=str(base_model_dir / "dvae.pth"),
        xtts_checkpoint=str(base_model_dir / "model.pth"),
        tokenizer_file=str(base_model_dir / "vocab.json"),
        gpt_num_audio_tokens=1026,
        gpt_start_audio_token=1024,
        gpt_stop_audio_token=1025,
        gpt_use_masking_gt_prompt_approach=True,
        gpt_use_perceiver_resampler=True,
    )
    test_sentences = []
    first = _first_test_sentence(dataset_dir)
    if first:
        test_sentences.append(first)

    config = GPTTrainerConfig(
        output_path=str(run_dir),
        model_args=model_args,
        run_name=run_name,
        project_name="voice-clone-lab",
        run_description="XTTS v2 GPT fine-tune",
        datasets=[dataset_config],
        audio=audio_config,
        batch_size=batch_size,
        batch_group_size=48,
        eval_batch_size=eval_batch_size,
        num_loader_workers=2,
        eval_split_max_size=256,
        eval_split_size=0.05,
        epochs=epochs,  # TrainerConfig default is 1000 - always pass this
        print_step=50,
        plot_step=25,  # progress.json freshness (train_step_stats cadence)
        save_step=save_step,
        save_n_checkpoints=5,
        save_checkpoints=True,
        print_eval=False,
        optimizer="AdamW",
        optimizer_wd_only_on_weights=True,
        optimizer_params={"betas": [0.9, 0.96], "eps": 1e-8, "weight_decay": 1e-2},
        lr=lr,
        lr_scheduler="MultiStepLR",
        # Milestones never fire at fine-tune scale: effectively constant lr.
        lr_scheduler_params={"milestones": [50000 * 18, 150000 * 18, 300000 * 18],
                             "gamma": 0.5, "last_epoch": -1},
        test_sentences=test_sentences,
    )

    # Exactly as the recipe: samples come from the config, not a bare dataset list.
    train_samples, eval_samples = load_tts_samples(
        config,
        eval_split=True,
        eval_split_max_size=config.eval_split_max_size,
        eval_split_size=config.eval_split_size,
        formatter=dataset_formatter,
    )
    if len(train_samples) < 10:
        raise RuntimeError(
            f"dataset too small after split: {len(train_samples)} training samples"
        )
    total_steps = count_steps(len(train_samples), batch_size, epochs)
    logger.info(
        "training start: %d train samples, %d eval samples, ~%d steps",
        len(train_samples), len(eval_samples), total_steps,
    )

    progress_logger = _ProgressLogger(run_dir / "progress.json", total_steps)
    progress_logger._write(0)

    model = GPTTrainer(config)

    trainer = Trainer(
        TrainerArgs(
            restore_path=None,  # weights load via model_args.xtts_checkpoint
            skip_train_epoch=False,
            start_with_eval=False,
            grad_accum_steps=1,
        ),
        config,
        output_path=str(run_dir),
        model=model,
        train_samples=train_samples,
        eval_samples=eval_samples,
        dashboard_logger=progress_logger,
    )
    trainer.fit()

    # coqui-tts-trainer 0.5 saves single .pth files (state incl. config) under a
    # dated experiment folder; inference needs a config.json beside the checkpoint.
    checkpoints = scan_checkpoints(run_dir)
    for ckpt in checkpoints:
        cfg_path = Path(ckpt["path"]).parent / "config.json"
        if not cfg_path.exists():
            try:
                config.save_json(str(cfg_path))
                logger.info("wrote %s", cfg_path)
            except (OSError, TypeError, ValueError) as exc:
                # a missing config.json only affects this one checkpoint's inference
                logger.warning("could not write %s: %s", cfg_path, exc)
    logger.info("training done: %d checkpoints", len(checkpoints))
    return {"checkpoints": len(checkpoints), "train_samples": len(train_samples)}


def scan_checkpoints(run_dir: Path) -> list[dict]:
    """List trainer-0.5 checkpoint files under a run dir.

    Files: <run_dir>/<run_name>-<date>-<hash>/checkpoint_<step>.pth and
    best_model_<step>.pth. The dated folder name is created by the trainer, so scan
    recursively. Paths returned are the .pth files; a config.json lives beside each.
    """
    found = []
    if not run_dir.is_dir():
        return found
    for path in run_dir.rglob("*.pth"):
        m = CKPT_FILE_RE.match(path.name)
        if m:
            found.append({"step": int(m.group(1)), "path": str(path), "has_model": True})
            continue
        b = BEST_FILE_RE.match(path.name)
        if b:
            step = int(b.group(1)) if b.group(1) else 10**9
            found.append({"step": step, "path": str(path), "has_model": True})
    found.sort(key=lambda c: c["step"])
    return found
