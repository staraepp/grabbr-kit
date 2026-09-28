"""Filesystem locations. GRABBR_HOME can be overridden for tests."""

from __future__ import annotations

import os
from pathlib import Path


def home() -> Path:
    return Path(os.environ.get("GRABBR_HOME", "~/.grabbr")).expanduser()


def logs_dir() -> Path:
    return home() / "logs"


def tmp_dir() -> Path:
    return home() / "tmp"


def jobs_file() -> Path:
    return home() / "jobs.json"


def settings_file() -> Path:
    return home() / "settings.json"


def folders_file() -> Path:
    return home() / "folders.json"


def cache_dir() -> Path:
    return home() / "cache"


def thumbs_dir() -> Path:
    return home() / "thumbs"


def library_db() -> Path:
    return home() / "library.db"


def models_dir() -> Path:
    """Model weights (demucs via the HF cache, beat_this via the torch hub cache). Filled by install.sh."""
    return home() / "models"


def ae_inbox() -> Path:
    """Marker scripts for a future After Effects panel. User-visible, so it lives outside ~/.grabbr."""
    return Path(os.environ.get("GRABBR_AE_INBOX", "~/GRABBR/AE-Inbox")).expanduser()


def ensure_dirs() -> None:
    for d in (home(), logs_dir(), tmp_dir(), cache_dir(), thumbs_dir()):
        d.mkdir(parents=True, exist_ok=True)
