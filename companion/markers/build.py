"""Turn beats / downbeats / scene cuts into a marker list (pure functions)."""

from __future__ import annotations

import bisect
from dataclasses import dataclass
from typing import Literal

Density = Literal["every", "every2", "downbeats"]
DENSITIES: tuple[Density, ...] = ("every", "every2", "downbeats")

# AE label colour slots (they follow the user's Label prefs; defaults noted)
LABEL_BEAT = 8  # Blue
LABEL_DOWNBEAT = 11  # Orange
LABEL_CUT = 1  # Red


@dataclass(frozen=True)
class Marker:
    time: float  # seconds from the start of the footage file
    comment: str
    label: int
    kind: Literal["beat", "downbeat", "cut"]


def shift_to_range(times: list[float], start: float, end: float | None) -> list[float]:
    """Source times -> times inside a clip that starts at `start` (and ends at `end`)."""
    out = []
    for t in times:
        if t < start - 1e-6 or (end is not None and t > end + 1e-6):
            continue
        out.append(round(max(0.0, t - start), 3))
    return out


def bar_positions(beats: list[float], downbeats: list[float]) -> list[tuple[int, int]]:
    """(bar, beat-in-bar) for each beat, 1-based. Beats before the first downbeat belong to bar 0 (pickup)."""
    downs = sorted(downbeats)
    out: list[tuple[int, int]] = []
    last_bar = -1
    count = 0
    for b in beats:
        bar = bisect.bisect_right(downs, b + 0.02)  # number of downbeats at or before this beat
        if bar != last_bar:
            count = 0
            last_bar = bar
        count += 1
        out.append((bar, count))
    return out


def beat_markers(beats: list[float], downbeats: list[float], density: Density) -> list[Marker]:
    """Every beat, every 2nd beat (downbeats always kept) or downbeats only."""
    if not beats and downbeats:
        beats = list(downbeats)
    downs = {round(d, 2) for d in downbeats}
    markers: list[Marker] = []
    for i, (t, (bar, n)) in enumerate(zip(beats, bar_positions(beats, downbeats), strict=True)):
        is_down = round(t, 2) in downs or (not downbeats and i % 4 == 0)
        if density == "downbeats" and not is_down:
            continue
        if density == "every2" and not is_down and n % 2 == 0:
            continue
        if downbeats:
            comment = f"BAR {bar}" if is_down else f"{bar}.{n}"
        else:
            comment = f"BEAT {i + 1}"
        markers.append(Marker(round(t, 3), comment, LABEL_DOWNBEAT if is_down else LABEL_BEAT, "downbeat" if is_down else "beat"))
    return markers


def cut_markers(cuts: list[float]) -> list[Marker]:
    return [Marker(round(t, 3), f"CUT {i + 1}", LABEL_CUT, "cut") for i, t in enumerate(sorted(cuts))]


def all_markers(beats: list[float], downbeats: list[float], cuts: list[float], density: Density) -> list[Marker]:
    return sorted([*beat_markers(beats, downbeats, density), *cut_markers(cuts)], key=lambda m: (m.time, m.kind != "cut"))
