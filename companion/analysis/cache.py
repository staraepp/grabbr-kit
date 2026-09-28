"""Per-video analysis results (BPM, key, beats…) cached next to the audio preview."""

from __future__ import annotations

import json
from typing import Any

from media.preview import cache_for
from security import SupportedUrl


def load(url: SupportedUrl) -> dict[str, Any] | None:
    path = cache_for(url) / "analysis.json"
    try:
        data = json.loads(path.read_text("utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def save(url: SupportedUrl, data: dict[str, Any]) -> None:
    (cache_for(url) / "analysis.json").write_text(json.dumps(data), "utf-8")


def cached_bpm_key(url: SupportedUrl) -> dict[str, Any]:
    data = load(url) or {}
    return {"bpm": data.get("bpm"), "musical_key": data.get("key")}
