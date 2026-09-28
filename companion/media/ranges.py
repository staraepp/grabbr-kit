"""Clip range math (pure). Mirror of extension/lib/clip.ts where they overlap."""

from __future__ import annotations

import math
from dataclasses import dataclass

MIN_CLIP_SECONDS = 0.05
MAX_CLIP_SECONDS = 6 * 3600


class InvalidRange(ValueError):
    pass


@dataclass(frozen=True)
class ClipRange:
    start: float
    end: float

    @property
    def duration(self) -> float:
        return self.end - self.start


def parse_range(raw: object, duration: float | None = None) -> ClipRange | None:
    """Validate `{"start": s, "end": e}` from the extension. None means "whole video"."""
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise InvalidRange("Clip range must be an object.")
    start, end = raw.get("start"), raw.get("end")
    if not all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in (start, end)):
        raise InvalidRange("Set both In and Out before grabbing a clip.")
    start, end = float(start), float(end)  # type: ignore[arg-type]
    if start < 0:
        raise InvalidRange("In can't be before the start of the video.")
    if duration is not None and end > duration + 0.5:
        raise InvalidRange("Out is past the end of the video.")
    if end - start < MIN_CLIP_SECONDS:
        raise InvalidRange("Out must be after In.")
    if end - start > MAX_CLIP_SECONDS:
        raise InvalidRange("Clips can be at most 6 hours long.")
    return ClipRange(round(start, 3), round(end, 3))


def snap_to_frame(t: float, fps: float) -> float:
    """Nearest frame boundary. fps may be fractional (29.97)."""
    if fps <= 0:
        return t
    return round(round(t * fps) / fps, 6)


def frames_between(start: float, end: float, fps: float) -> int:
    return round((end - start) * fps)


def within_one_frame(actual: float, expected: float, fps: float) -> bool:
    return abs(actual - expected) <= (1.0 / fps if fps > 0 else 0.05) + 1e-6


def stamp(t: float) -> str:
    """12.5 -> '0m12.50s', 3723.4 -> '1h02m03.40s' (filename-safe, sorts sensibly)."""
    total = max(0.0, t)
    hours = int(total // 3600)
    minutes = int((total % 3600) // 60)
    seconds = total - hours * 3600 - minutes * 60
    if hours:
        return f"{hours}h{minutes:02d}m{seconds:05.2f}s"
    return f"{minutes}m{seconds:05.2f}s"


def clip_suffix(r: ClipRange) -> str:
    return f"(clip {stamp(r.start)}-{stamp(r.end)})"
