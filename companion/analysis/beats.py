"""Beats + downbeats with beat_this (CPJKU), falling back to librosa beats with every 4th
beat as a guessed downbeat when the model isn't installed."""

from __future__ import annotations

import logging
import subprocess
import threading
from pathlib import Path
from typing import Any

import numpy as np

import mlenv
from media.tools import tool_paths

log = logging.getLogger(__name__)

RATE = 22_050
_model: Any = None
_model_lock = threading.Lock()


def decode(path: Path, start: float = 0.0, end: float | None = None, rate: int = RATE) -> np.ndarray:
    """Mono float32 at `rate`, optionally just [start, end) of the file."""
    ffmpeg = tool_paths().ffmpeg or "ffmpeg"
    cmd = [ffmpeg, "-v", "error", "-nostdin"]
    if start > 0:
        cmd += ["-ss", f"{start:.3f}"]
    cmd += ["-i", str(path)]
    if end is not None:
        cmd += ["-t", f"{max(0.0, end - start):.3f}"]
    cmd += ["-vn", "-ac", "1", "-ar", str(rate), "-f", "f32le", "pipe:1"]
    out = subprocess.run(cmd, capture_output=True, timeout=1800, check=True).stdout
    return np.frombuffer(out, dtype="<f4").astype(np.float32)


def _beat_this() -> Any:
    global _model
    with _model_lock:
        if _model is None:
            from beat_this.inference import Audio2Beats

            # CPU: ~1 s per 30 s of audio on an M2 Pro, and no MPS warm-up.
            _model = Audio2Beats(checkpoint_path=mlenv.BEAT_THIS_CHECKPOINT, device="cpu", dbn=False)
        return _model


def merge_close(times: list[float], min_gap: float) -> list[float]:
    """Collapse runs of detections closer than `min_gap` into their mean (beat_this without its
    DBN sometimes reports one beat twice, ~80 ms apart)."""
    out: list[list[float]] = []
    for t in sorted(times):
        if out and t - out[-1][-1] < min_gap:
            out[-1].append(t)
        else:
            out.append([t])
    return [round(sum(g) / len(g), 3) for g in out]


def clean(beats: list[float], downbeats: list[float]) -> tuple[list[float], list[float]]:
    if len(beats) < 3:
        return beats, downbeats
    gaps = sorted(b - a for a, b in zip(beats, beats[1:], strict=False))
    # the median of the *larger half* of the gaps is the beat period even when half the gaps are duplicates
    period = gaps[len(gaps) * 3 // 4]
    min_gap = 0.35 * period
    return merge_close(beats, min_gap), merge_close(downbeats, min_gap)


def track(signal: np.ndarray, sr: int = RATE) -> dict[str, Any]:
    """{beats, downbeats, estimated} in seconds from the start of `signal`."""
    if signal.size < sr:
        return {"beats": [], "downbeats": [], "estimated": False}
    if mlenv.importable("beat_this") and mlenv.beat_this_ready():
        try:
            model = _beat_this()
            with _model_lock:  # the model isn't documented as thread-safe
                beats, downbeats = model(signal, sr)
            clean_beats, clean_downs = clean([float(b) for b in beats], [float(d) for d in downbeats])
            return {"beats": clean_beats, "downbeats": clean_downs, "estimated": False}
        except Exception:  # noqa: BLE001 - fall back rather than fail the whole job
            log.exception("beat_this failed; using librosa beats")
    import librosa

    _, frames = librosa.beat.beat_track(y=signal, sr=sr)
    beats = [round(float(b), 3) for b in librosa.frames_to_time(frames, sr=sr)]
    return {"beats": beats, "downbeats": beats[::4], "estimated": True}
