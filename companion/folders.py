"""Output folders the user picked with the native picker.

This list is both the "recent folders" chips and the allowlist for `dest`:
a download may only write into a folder that the macOS picker returned at
some point. The extension can never hand us an arbitrary path.
"""

from __future__ import annotations

import json
import os
import threading
from pathlib import Path

import paths
from jsonfile import write_json_atomic

MAX_REMEMBERED = 20
RECENTS_SHOWN = 5

_lock = threading.Lock()


class DestNotAllowed(ValueError):
    pass


def normalize_folder(raw: str) -> str:
    """osascript returns '/Users/me/Movies/' (trailing slash); store '/Users/me/Movies'."""
    p = os.path.realpath(os.path.expanduser(raw.strip()))
    return os.path.normcase(os.path.normpath(p))


def _load() -> list[str]:
    try:
        data = json.loads(paths.folders_file().read_text("utf-8"))
    except (OSError, ValueError):
        return []
    if not isinstance(data, list):
        return []
    return [f for f in data if isinstance(f, str)]


def remember(folder: str) -> list[str]:
    folder = normalize_folder(folder)
    with _lock:
        items = [f for f in _load() if f != folder]
        items.insert(0, folder)
        items = items[:MAX_REMEMBERED]
        write_json_atomic(paths.folders_file(), items)
    return items


def recents() -> list[str]:
    with _lock:
        items = _load()
    return [f for f in items if Path(f).is_dir()][:RECENTS_SHOWN]


def require_allowed_dest(raw: object) -> str:
    if not isinstance(raw, str) or not raw:
        raise DestNotAllowed("Pick a save folder first.")
    folder = normalize_folder(raw)
    with _lock:
        allowed = set(_load())
    if folder not in allowed:
        raise DestNotAllowed("That folder wasn't chosen with the folder picker. Choose it again.")
    if not Path(folder).is_dir():
        raise DestNotAllowed(f"The folder {folder} no longer exists. Choose another one.")
    return folder
