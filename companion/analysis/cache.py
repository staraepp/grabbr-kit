"""Per-video analysis results (BPM, key, beats…) cached next to the audio preview."""

from __future__ import annotations

import json
import logging
from typing import Any

from media.preview import cache_for
from security import SupportedUrl

log = logging.getLogger(__name__)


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


def analyze(url: SupportedUrl) -> dict[str, Any]:
    """BPM/key/beats for a video, from cache or by analysing the preview audio (once per video)."""
    from analysis.bpmkey import ANALYSIS_VERSION, analyse_file
    from media.preview import ensure_preview_audio, lock_for

    with lock_for(f"analysis-{url.platform}-{url.video_id}"):
        cached = load(url)
        if cached and cached.get("v") == ANALYSIS_VERSION:
            return cached
        result = analyse_file(ensure_preview_audio(url))
        save(url, result)
    try:
        import library

        library.update_analysis(url.video_id, url.platform, result.get("bpm"), result.get("key"))
    except Exception:  # noqa: BLE001 - a library hiccup mustn't lose the analysis
        log.exception("library back-fill failed")
    return result
