"""~/GRABBR/AE-Inbox/: marker files + inbox.json (newest first) for a future AE CEP panel.

Schema: docs/ae-inbox.md. The manifest is rewritten atomically and only after the files
it lists are fully written, so a folder watcher never sees a half-written entry.
"""

from __future__ import annotations

import json
import shutil
import threading
import time
import uuid
from pathlib import Path
from typing import Any

import paths
from jsonfile import write_json_atomic

MANIFEST = "inbox.json"
SCHEMA_VERSION = 1
MAX_ENTRIES = 200
_lock = threading.Lock()


def _unique(folder: Path, name: str) -> Path:
    target = folder / name
    # keep double extensions together: "a (clip 0m10.00s-0m20.00s).markers.jsx" -> stem + ".markers.jsx"
    cut = name.rfind(".markers.")
    if cut < 0:
        cut = name.rfind(".")
    stem, ext = (name[:cut], name[cut:]) if cut > 0 else (name, "")
    n = 2
    while target.exists():
        target = folder / f"{stem} ({n}){ext}"
        n += 1
    return target


def load_manifest(inbox: Path) -> dict[str, Any]:
    try:
        data = json.loads((inbox / MANIFEST).read_text("utf-8"))
    except (OSError, ValueError):
        data = None
    if not isinstance(data, dict) or not isinstance(data.get("items"), list):
        data = {"version": SCHEMA_VERSION, "items": []}
    return data


def add_entry(files: list[str], *, kind: str, title: str, url: str | None, media: list[str], bpm: float | None, key: str | None, range_: dict[str, float] | None) -> dict[str, Any]:
    """Copy `files` into the inbox and put an entry at the top of inbox.json."""
    inbox = paths.ae_inbox()
    inbox.mkdir(parents=True, exist_ok=True)
    with _lock:
        copied: dict[str, str] = {}
        for src in files:
            target = _unique(inbox, Path(src).name)
            shutil.copy2(src, target)
            copied[Path(src).name] = target.name
        entry = {
            "id": uuid.uuid4().hex[:12],
            "createdAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            "kind": kind,
            "title": title,
            "url": url,
            "range": range_,
            "bpm": bpm,
            "key": key,
            "jsx": next((v for k, v in copied.items() if k.endswith(".jsx")), None),
            "json": next((v for k, v in copied.items() if k.endswith(".json")), None),
            "media": media,
        }
        manifest = load_manifest(inbox)
        manifest["version"] = SCHEMA_VERSION
        manifest["updatedAt"] = entry["createdAt"]
        manifest["items"] = [entry, *manifest["items"]][:MAX_ENTRIES]
        write_json_atomic(inbox / MANIFEST, manifest)
    return entry
