"""Environment for the ML tools (demucs, beat_this): models live in ~/.grabbr/models and
are downloaded once by install.sh. At runtime the hubs are offline, so the only network
traffic GRABBR makes is still yt-dlp's."""

from __future__ import annotations

import importlib.util
import os
from pathlib import Path

import paths

DEMUCS_MODEL = "htdemucs"
DEMUCS_REPO_DIR = "models--adefossez--HTDemucs"
BEAT_THIS_CHECKPOINT = "final0"


def hf_home() -> Path:
    return paths.models_dir() / "hf"


def torch_home() -> Path:
    return paths.models_dir() / "torch"


def env(*, offline: bool = True) -> dict[str, str]:
    """Variables for this process and ML subprocesses."""
    out = {
        "HF_HOME": str(hf_home()),
        "TORCH_HOME": str(torch_home()),
        "HF_HUB_DISABLE_TELEMETRY": "1",
        "HF_HUB_DISABLE_PROGRESS_BARS": "1",
        "PYTORCH_ENABLE_MPS_FALLBACK": "1",  # ops MPS lacks run on the CPU instead of failing
        "TOKENIZERS_PARALLELISM": "false",
    }
    if offline:
        out["HF_HUB_OFFLINE"] = "1"
    return out


def configure() -> None:
    os.environ.update(env())


def importable(module: str) -> bool:
    return importlib.util.find_spec(module) is not None


def demucs_model_ready() -> bool:
    snap = hf_home() / "hub" / DEMUCS_REPO_DIR / "snapshots"
    return snap.is_dir() and any(p.is_file() for p in snap.rglob("*"))


def beat_this_ready() -> bool:
    return (torch_home() / "hub" / "checkpoints" / f"beat_this-{BEAT_THIS_CHECKPOINT}.ckpt").is_file()


def capabilities() -> dict[str, bool]:
    return {
        "stems": importable("demucs") and demucs_model_ready(),
        "downbeats": importable("beat_this") and beat_this_ready(),
        "scenes": importable("scenedetect") and importable("cv2"),
    }
