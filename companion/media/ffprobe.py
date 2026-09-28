"""ffprobe helpers."""

from __future__ import annotations

import json
import subprocess
from fractions import Fraction
from typing import Any

from media.tools import tool_paths


def probe_file(path: str) -> dict[str, Any]:
    ffprobe = tool_paths().ffprobe or "ffprobe"
    out = subprocess.run(
        [ffprobe, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path],
        capture_output=True, text=True, timeout=60, check=True,
    ).stdout
    return json.loads(out)


def duration(path: str) -> float | None:
    fmt = probe_file(path).get("format", {})
    try:
        return float(fmt["duration"])
    except (KeyError, TypeError, ValueError):
        return None


def video_stream(meta: dict[str, Any]) -> dict[str, Any] | None:
    return next((s for s in meta.get("streams", []) if s.get("codec_type") == "video"), None)


def audio_stream(meta: dict[str, Any]) -> dict[str, Any] | None:
    return next((s for s in meta.get("streams", []) if s.get("codec_type") == "audio"), None)


def fps_of(stream: dict[str, Any] | None) -> float | None:
    if not stream:
        return None
    for key in ("r_frame_rate", "avg_frame_rate"):
        try:
            value = float(Fraction(stream.get(key, "0/0")))
        except (ValueError, ZeroDivisionError):
            continue
        if value > 0:
            return value
    return None
