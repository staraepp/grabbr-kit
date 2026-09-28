"""BPM, beats and musical key with librosa (Krumhansl-Schmuckler key profiles).

Runs on the low-bitrate preview audio (media/preview.py), decoded by ffmpeg so any
container works. Long videos are only analysed for their first MAX_SECONDS.
"""

from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any

import numpy as np

from media.tools import tool_paths

RATE = 22_050
MAX_SECONDS = 20 * 60
KEY_WINDOW = 240  # seconds around the middle used for key detection (HPSS is memory hungry)
ANALYSIS_VERSION = 1

# Krumhansl-Kessler profiles; index 0 = tonic, ascending semitones.
MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]


def decode(path: Path, rate: int = RATE, max_seconds: float = MAX_SECONDS) -> np.ndarray:
    ffmpeg = tool_paths().ffmpeg or "ffmpeg"
    proc = subprocess.run(
        [ffmpeg, "-v", "error", "-nostdin", "-i", str(path), "-t", str(max_seconds), "-vn", "-ac", "1", "-ar", str(rate), "-f", "f32le", "pipe:1"],
        capture_output=True, timeout=900, check=True,
    )
    return np.frombuffer(proc.stdout, dtype="<f4").astype(np.float32)


def rank_keys(chroma: np.ndarray) -> list[tuple[float, str]]:
    """Pearson r of the mean chroma against all 24 rotated profiles, best first."""
    scores: list[tuple[float, str]] = []
    for profile, name in ((MAJOR, "major"), (MINOR, "minor")):
        for k in range(12):
            r = float(np.corrcoef(chroma, np.roll(profile, k))[0, 1])
            scores.append((r if np.isfinite(r) else -1.0, f"{NOTES[k]} {name}"))
    return sorted(scores, reverse=True)


def bpm_from_beats(beats: np.ndarray) -> float | None:
    """Tempo from the tracked beats rather than librosa's tempogram bin (which is quantized:
    120 BPM reads as 117.45). Mean of the intervals near the median, so a dropped beat
    doesn't drag it and frame rounding (21/22 hops) averages out."""
    if beats.size < 8:
        return None
    iv = np.diff(beats)
    med = float(np.median(iv))
    if med <= 0:
        return None
    near = iv[np.abs(iv - med) <= 0.1 * med]
    return 60.0 / float(near.mean()) if near.size else None


def analyse_samples(y: np.ndarray, sr: int = RATE) -> dict[str, Any]:
    import librosa

    if y.size < sr * 2 or float(np.max(np.abs(y), initial=0.0)) < 1e-4:
        return {"bpm": None, "key": None, "altKey": None, "confidence": None, "beats": [], "downbeats": [], "seconds": y.size / sr}

    tempo, frames = librosa.beat.beat_track(y=y, sr=sr)
    beats = librosa.frames_to_time(frames, sr=sr)
    bpm = bpm_from_beats(beats) or float(np.atleast_1d(tempo)[0])

    # key on a window around the middle
    win = KEY_WINDOW * sr
    mid = y.size // 2
    seg = y if y.size <= win else y[max(0, mid - win // 2): mid + win // 2]
    chroma = librosa.feature.chroma_cqt(y=librosa.effects.harmonic(seg), sr=sr).mean(axis=1)
    ranked = rank_keys(chroma)

    return {
        "bpm": round(bpm, 1) if bpm > 0 else None,
        "key": ranked[0][1],
        "altKey": ranked[1][1],
        "confidence": round(ranked[0][0], 3),
        "beats": [round(float(b), 3) for b in beats],
        "downbeats": [],  # Phase 4: beat_this
        "seconds": round(y.size / sr, 2),
    }


def analyse_file(path: Path) -> dict[str, Any]:
    result = analyse_samples(decode(path))
    result["v"] = ANALYSIS_VERSION
    return result
