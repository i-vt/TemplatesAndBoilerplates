# Reference docs

BLUF: authoritative documentation for every dependency and model this project uses, pulled 2026-12-31 (UTC). When behavior is in question, these sources win over memory.

| File | What it is | Source |
|---|---|---|
| `coqui-recipe-train_gpt_xtts.py` | THE reference implementation for XTTS v2 fine-tuning on coqui-tts 0.29. `app/services/training.py` mirrors it. | github.com/idiap/coqui-ai-TTS @ v0.29.0, `recipes/ljspeech/xtts_v2/train_gpt_xtts.py` |
| `coqui-docs-xtts.md` | XTTS model docs (inference + training notes, license) | idiap/coqui-ai-TTS @ v0.29.0 docs |
| `coqui-docs-overview.md` | coqui-tts beginner overview (config/trainer concepts) | idiap/coqui-ai-TTS @ v0.29.0 docs |
| `qwen3-tts-README.md` | Qwen3-TTS package docs: **voice clone = `Qwen3-TTS-12Hz-1.7B-Base` + `generate_voice_clone(text, language, ref_audio, ref_text)`**; CustomVoice models use preset speakers via `generate_custom_voice`. | github.com/QwenLM/Qwen3-TTS |
| `model-card-coqui-XTTS-v2.md` | XTTS v2 model card (languages incl. Russian, license: Coqui Public Model License) | huggingface.co/coqui/XTTS-v2 |
| `model-card-Qwen3-TTS-1.7B.md` | placeholder - the -Base card ships in the README table; file reserved | huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-Base |
| `faster-whisper-README.md` | faster-whisper usage (transcribe API, VAD, word timestamps) | github.com/SYSTRAN/faster-whisper |
| `speechbrain-1.0.3-README.md` | speechbrain overview (inference module, ECAPA recipes) | github.com/speechbrain/speechbrain @ v1.0.3 |

## Verified-by-execution facts (sandbox, pinned versions)

- `faster-whisper 1.2.1 + av 14.2.0`: transcribe with VAD + word timestamps works; av 15+ removes `metadata_errors`.
- `load_tts_samples(config, eval_split=..., eval_split_max_size=..., eval_split_size=..., formatter=callable)` on coqui-tts 0.29: works; rows require `root_path`; ljspeech formatter itself expects `wavs/` + 3-column metadata (not our layout).
- `GPTTrainer(config) / get_criterion() -> None / get_data_loader / get_optimizer / get_scheduler`: construct fine on CPU; model is the training entry point in 0.29 (plain `Xtts` raises "dedicated trainer").
- `Xtts.get_compatible_checkpoint_state_dict`: strips the GPTTrainer `xtts.` prefix and drops dvae/training-only keys; trainer-0.5 `checkpoint_<step>.pth` files load via `TTS(model_path=<file>, config_path=<dir>/config.json)`.
- `speechbrain 1.0.3 + torch 2.6.0 + hub 0.36.2`: ECAPA loads from the local snapshot with the shim in `app/services/similarity.py`; self-cosine 1.0.
- `TTS(model_path=..., config_path=..., gpu=...)` is the 0.28+ path-based loading form; positional strings are registry names.
