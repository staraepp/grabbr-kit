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


def folders_file() -> Path:
    return home() / "folders.json"


def cache_dir() -> Path:
    return home() / "cache"


def thumbs_dir() -> Path:
    return home() / "thumbs"


def library_db() -> Path:
    return home() / "library.db"


def ensure_dirs() -> None:
    for d in (home(), logs_dir(), tmp_dir(), cache_dir(), thumbs_dir()):
        d.mkdir(parents=True, exist_ok=True)
