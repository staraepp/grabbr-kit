"""Audio tool settings and the ffmpeg filter strings they turn into (pure functions).

Chain order (blueprint): trim silence -> speed -> reverb -> fades -> loudnorm 2-pass -> 48 kHz.
The runner lives in media/audiochain.py.
"""

from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass, replace
from typing import Any

SPEED_MIN, SPEED_MAX = 0.5, 1.5
FADE_MAX = 10.0
TARGET_LUFS = -14.0
TARGET_TP = -1.0
TARGET_LRA = 11.0  # wide enough that loud music normally gets linear (not dynamic) gain
OUTPUT_RATE = 48_000
SILENCE_DB = -50
SILENCE_KEEP = 0.05  # seconds of silence left before the first / after the last sound


class InvalidAudioFx(ValueError):
    pass


@dataclass(frozen=True)
class AudioFx:
    normalize: bool = True
    trim_silence: bool = True
    fade_in: float = 0.0
    fade_out: float = 0.0
    speed: float = 1.0
    reverb: float = 0.0  # 0..1
    pitch_lock: bool = False

    @property
    def active(self) -> bool:
        return (
            self.normalize or self.trim_silence or self.fade_in > 0 or self.fade_out > 0
            or self.speed != 1.0 or self.reverb > 0
        )

    @property
    def retimes(self) -> bool:
        return self.speed != 1.0

    def for_clip(self) -> AudioFx:
        """Clip audio has to stay in sync with the clip video: loudness only, no trim/speed/fx."""
        return AudioFx(normalize=self.normalize, trim_silence=False)

    def neutral(self) -> AudioFx:
        return replace(self, normalize=False, trim_silence=False, fade_in=0.0, fade_out=0.0, speed=1.0, reverb=0.0)

    def label(self) -> str:
        """Short description for the queue/library, e.g. '0.85× · reverb 35%'."""
        parts: list[str] = []
        if self.speed != 1.0:
            parts.append(f"{self.speed:g}×" + (" pitch-locked" if self.pitch_lock else ""))
        if self.reverb > 0:
            parts.append(f"reverb {round(self.reverb * 100)}%")
        if self.normalize:
            parts.append("−14 LUFS")
        return " · ".join(parts)

    def suffix(self) -> str:
        """Filename suffix so a slowed/reverb version never overwrites the plain one."""
        parts: list[str] = []
        if self.speed != 1.0:
            word = "slowed" if self.speed < 1 else "sped up"
            parts.append(f"{word} {self.speed:g}x")
        if self.reverb > 0:
            parts.append(f"reverb {round(self.reverb * 100)}%")
        return f"({' + '.join(parts)})" if parts else ""


def _number(obj: dict[str, Any], key: str, default: float, lo: float, hi: float) -> float:
    value = obj.get(key, default)
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise InvalidAudioFx(f"Invalid {key}: {value!r}")
    if not lo <= value <= hi:
        raise InvalidAudioFx(f"{key} must be between {lo:g} and {hi:g}")
    return float(value)


def parse_audio_fx(audio: dict[str, Any]) -> AudioFx:
    """Validate the `audio` object of a download request. Missing fields = defaults."""
    return AudioFx(
        normalize=bool(audio.get("normalize", True)),
        trim_silence=bool(audio.get("trimSilence", True)),
        fade_in=round(_number(audio, "fadeIn", 0.0, 0.0, FADE_MAX), 3),
        fade_out=round(_number(audio, "fadeOut", 0.0, 0.0, FADE_MAX), 3),
        speed=round(_number(audio, "speed", 1.0, SPEED_MIN, SPEED_MAX), 3),
        reverb=round(_number(audio, "reverb", 0.0, 0.0, 1.0), 3),
        pitch_lock=bool(audio.get("pitchLock", False)),
    )


# --- silence -----------------------------------------------------------------

def silencedetect_filter() -> str:
    return f"silencedetect=n={SILENCE_DB}dB:d=0.05"


_SIL_START = re.compile(r"silence_start:\s*(-?[\d.]+)")
_SIL_END = re.compile(r"silence_end:\s*(-?[\d.]+)")


def parse_silence(stderr: str, duration: float, keep: float = SILENCE_KEEP) -> tuple[float, float]:
    """Leading/trailing trim points from silencedetect output. Mid-song pauses are left alone.

    ffmpeg prints a start/end pair per silent run; a run still open at EOF gets its end
    printed at the stream duration (ffmpeg 8), or no end at all (older builds).
    """
    runs: list[tuple[float, float | None]] = []
    for line in stderr.splitlines():
        if m := _SIL_START.search(line):
            runs.append((max(0.0, float(m.group(1))), None))
        elif (m := _SIL_END.search(line)) and runs and runs[-1][1] is None:
            runs[-1] = (runs[-1][0], float(m.group(1)))
    start, end = 0.0, duration
    if runs and runs[0][0] <= 0.01 and runs[0][1] is not None:
        start = max(0.0, runs[0][1] - keep)
    if runs:
        last_start, last_end = runs[-1]
        if (last_end is None or last_end >= duration - 0.01) and last_start > 0.01:
            end = min(duration, last_start + keep)
    if end - start < 0.1:  # all silence (or nearly): don't produce an empty file
        return 0.0, duration
    return round(start, 4), round(end, 4)


# --- speed -------------------------------------------------------------------

def speed_filter(speed: float, pitch_lock: bool, rate: int) -> str | None:
    """atempo keeps pitch; asetrate+aresample is the classic 'slowed' pitch drop."""
    if speed == 1.0:
        return None
    if pitch_lock:
        return f"atempo={speed:g}"  # 0.5..100 on current ffmpeg; our range is 0.5..1.5
    return f"asetrate={round(rate * speed)},aresample={rate}"


# --- reverb ------------------------------------------------------------------

def reverb_params(amount: float) -> dict[str, float]:
    """0..1 slider -> pedalboard Reverb. 0.3-0.4 lands in 'slowed + reverb' territory."""
    a = min(1.0, max(0.0, amount))
    return {
        "room_size": round(0.55 + 0.4 * a, 3),
        "damping": 0.5,
        "wet_level": round(0.5 * a, 3),
        "dry_level": round(1.0 - 0.35 * a, 3),
        "width": 1.0,
    }


# --- fades -------------------------------------------------------------------

def fade_filters(fade_in: float, fade_out: float, duration: float) -> list[str]:
    """afade in/out; the two never overlap (each gets at most half when they'd collide)."""
    if duration <= 0:
        return []
    fi, fo = fade_in, fade_out
    if fi + fo > duration:
        scale = duration / (fi + fo)
        fi, fo = fi * scale, fo * scale
    out: list[str] = []
    if fi > 0:
        out.append(f"afade=t=in:st=0:d={fi:.3f}")
    if fo > 0:
        out.append(f"afade=t=out:st={duration - fo:.3f}:d={fo:.3f}")
    return out


# --- loudness ----------------------------------------------------------------

def loudnorm_measure_filter() -> str:
    return f"loudnorm=I={TARGET_LUFS:g}:TP={TARGET_TP:g}:LRA={TARGET_LRA:g}:print_format=json"


def parse_loudnorm(stderr: str) -> dict[str, str]:
    """loudnorm prints its JSON stats last on stderr."""
    blocks = re.findall(r"\{[^{}]*\}", stderr)
    for block in reversed(blocks):
        try:
            data = json.loads(block)
        except ValueError:
            continue
        if isinstance(data, dict) and "input_i" in data:
            return {k: str(v) for k, v in data.items()}
    raise ValueError("loudnorm printed no stats")


def measurable(stats: dict[str, str]) -> bool:
    """Silence measures as -inf; loudnorm can't target that."""
    try:
        return all(math.isfinite(float(stats[k])) for k in ("input_i", "input_tp", "input_lra", "input_thresh", "target_offset"))
    except (KeyError, ValueError):
        return False


def loudnorm_apply_filter(stats: dict[str, str]) -> str:
    return (
        f"loudnorm=I={TARGET_LUFS:g}:TP={TARGET_TP:g}:LRA={TARGET_LRA:g}:linear=true"
        f":measured_I={stats['input_i']}:measured_TP={stats['input_tp']}"
        f":measured_LRA={stats['input_lra']}:measured_thresh={stats['input_thresh']}"
        f":offset={stats['target_offset']}:print_format=json"
    )


# --- output ------------------------------------------------------------------

def encoder_args(fmt: str) -> list[str]:
    if fmt == "wav":
        return ["-c:a", "pcm_s24le"]
    if fmt == "mp3":
        return ["-c:a", "libmp3lame", "-b:a", "320k"]
    if fmt == "m4a":
        return ["-c:a", "aac", "-b:a", "320k", "-movflags", "+faststart"]
    raise ValueError(f"unknown audio format {fmt!r}")
