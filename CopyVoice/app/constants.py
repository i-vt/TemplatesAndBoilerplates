"""Shared constants. BLUF: one place for paths, job types, statuses."""

from enum import Enum

APP_NAME = "voice-clone-lab"


class JobType(str, Enum):
    DATASET_PREP = "dataset_prep"
    TRAIN = "train"
    SYNTHESIZE = "synthesize"


class JobStatus(str, Enum):
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELED = "canceled"


TERMINAL_STATUSES = {JobStatus.SUCCEEDED, JobStatus.FAILED, JobStatus.CANCELED}

AUDIO_EXTENSIONS = {".wav", ".ogg", ".mp3", ".flac", ".m4a", ".opus"}

MODEL_KEYS = ("xtts_v2", "qwen3_tts", "ecapa")
