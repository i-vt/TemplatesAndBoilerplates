"""Request schemas. BLUF: pydantic models validate every API payload."""

from enum import Enum

from pydantic import BaseModel, Field, field_validator


class Engine(str, Enum):
    XTTS_ZERO = "xtts_zero"
    QWEN_ZERO = "qwen_zero"
    XTTS_FINETUNED = "xtts_finetuned"


class PrepRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class TrainRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    dataset_id: str = Field(min_length=1)
    epochs: int = Field(default=30, ge=1, le=500)
    batch_size: int = Field(default=4, ge=1, le=64)
    eval_batch_size: int = Field(default=4, ge=1, le=32)
    lr: float = Field(default=5e-6, gt=0, le=1)
    save_step: int = Field(default=500, ge=50, le=10000)


class SynthesizeRequest(BaseModel):
    text: str = Field(min_length=1, max_length=5000)
    engine: Engine
    reference_id: str | None = None
    checkpoint_id: str | None = None
    language: str = Field(default="ru")

    @field_validator("text")
    @classmethod
    def _no_control_chars(cls, v: str) -> str:
        if any(ord(c) < 32 and c not in "\n\t" for c in v):
            raise ValueError("text contains control characters")
        return v.strip()


class CompareRequest(BaseModel):
    text: str = Field(min_length=1, max_length=5000)
    reference_id: str = Field(min_length=1)
    engines: list[Engine] = Field(min_length=2, max_length=8)
    checkpoint_ids: list[str] = Field(default_factory=list)
