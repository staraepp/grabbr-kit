"""Low-bitrate audio preview per video: drives the waveform and (Phase 3) analysis.

Cached in ~/.grabbr/cache/<platform>-<id>/ so it's fetched once per video.
"""

from __future__ import annotations

import json
import logging
import subprocess
import threading
from pathlib import Path
from typing import Any

import numpy as np
import yt_dlp

import paths
from media.formats import base_options
from media.tools import tool_paths
from security import SupportedUrl
from ytlog import YtLogger

log = logging.getLogger(__name__)

PEAK_BUCKETS = 1600
DECODE_RATE = 4000  # Hz; plenty for a waveform overview
_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


def cache_for(url: SupportedUrl) -> Path:
    d = paths.cache_dir() / f"{url.platform}-{url.video_id}"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _lock_for(key: str) -> threading.Lock:
    with _locks_guard:
        return _locks.setdefault(key, threading.Lock())


def existing_preview(url: SupportedUrl) -> Path | None:
    for p in sorted(cache_for(url).glob("preview.*")):
        if p.suffix not in (".part", ".ytdl", ".json") and p.stat().st_size > 0:
            return p
    return None


def ensure_preview_audio(url: SupportedUrl) -> Path:
    """Download the smallest audio stream once (TikTok has no audio-only: smallest combined file)."""
    with _lock_for(f"{url.platform}-{url.video_id}"):
        found = existing_preview(url)
        if found:
            return found
        tools = tool_paths()
        opts = base_options(ffmpeg=tools.ffmpeg, deno=tools.deno)
        opts.update({
            "format": "worstaudio[abr>=40]/worstaudio/bestaudio/worst",
            "paths": {"home": str(cache_for(url)), "temp": str(cache_for(url))},
            "outtmpl": {"default": "preview.%(ext)s"},
            "logger": YtLogger("preview"),
        })
        with yt_dlp.YoutubeDL(opts) as ydl:
            ydl.extract_info(url.canonical, download=True)
        found = existing_preview(url)
        if not found:
            raise RuntimeError("Couldn't fetch an audio preview for the waveform.")
        return found


def decode_mono(path: Path, rate: int = DECODE_RATE) -> np.ndarray:
    ffmpeg = tool_paths().ffmpeg or "ffmpeg"
    proc = subprocess.run(
        [ffmpeg, "-v", "error", "-i", str(path), "-vn", "-ac", "1", "-ar", str(rate), "-f", "s16le", "pipe:1"],
        capture_output=True, timeout=600, check=True,
    )
    return np.frombuffer(proc.stdout, dtype="<i2")


def compute_peaks(samples: np.ndarray, buckets: int = PEAK_BUCKETS) -> list[int]:
    """Max |amplitude| per bucket, scaled to 0..255 against the 99.5th percentile (so one spike doesn't flatten it)."""
    if samples.size == 0:
        return [0] * buckets
    mag = np.abs(samples.astype(np.int32))
    edges = np.linspace(0, mag.size, buckets + 1).astype(np.int64)
    peaks = np.array([mag[a:b].max() if b > a else 0 for a, b in zip(edges[:-1], edges[1:], strict=True)], dtype=np.float64)
    ref = float(np.percentile(peaks, 99.5)) or 1.0
    return np.clip(peaks / ref * 255.0, 0, 255).round().astype(int).tolist()


def waveform(url: SupportedUrl) -> dict[str, Any]:
    cache = cache_for(url) / "peaks.json"
    if cache.is_file():
        try:
            return json.loads(cache.read_text("utf-8"))
        except ValueError:
            pass
    audio = ensure_preview_audio(url)
    samples = decode_mono(audio)
    result = {"duration": samples.size / DECODE_RATE, "peaks": compute_peaks(samples)}
    cache.write_text(json.dumps(result), "utf-8")
    return result
