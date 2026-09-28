"""Scene cuts with PySceneDetect (AdaptiveDetector copes better with camera motion)."""

from __future__ import annotations

import threading
from collections.abc import Callable
from pathlib import Path

CHUNK_SECONDS = 5.0


class Cancelled(Exception):
    pass


def scene_cuts(video: Path, cancel: threading.Event, on_fraction: Callable[[float], None] | None = None) -> list[float]:
    """Cut times in seconds from the start of the file. Checked for cancel every few seconds of video."""
    from scenedetect import AdaptiveDetector, SceneManager, open_video

    stream = open_video(str(video))
    manager = SceneManager()
    manager.add_detector(AdaptiveDetector())
    total = float(stream.duration.seconds) if stream.duration else 0.0
    position = 0.0
    while True:
        if cancel.is_set():
            raise Cancelled()
        position += CHUNK_SECONDS
        read = manager.detect_scenes(video=stream, end_time=position)
        if on_fraction and total:
            on_fraction(min(1.0, position / total))
        if read == 0 or (total and position >= total):
            break
    scenes = manager.get_scene_list()
    return [round(float(start.seconds), 3) for start, _ in scenes[1:]]
