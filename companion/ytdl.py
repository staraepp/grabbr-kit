"""The one way GRABBR opens yt-dlp, so YouTube is never hammered.

For YouTube URLs every yt-dlp session first waits for its slot: consecutive YouTube sessions
start at least 5–10 s apart (random, so it doesn't look scripted). Slots are reserved under a
lock, so parallel probes/downloads queue up instead of firing together. TikTok isn't delayed.
The opt-in YouTube cookies (usersettings) are added here too, for YouTube only.
"""

from __future__ import annotations

import logging
import random
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any

import yt_dlp

import usersettings
from security import SupportedUrl

log = logging.getLogger(__name__)

YOUTUBE_GAP = (5.0, 10.0)


class Cancelled(Exception):
    pass


class Gate:
    def __init__(self, gap: tuple[float, float], clock: Callable[[], float] = time.monotonic, sleep: Callable[[float], None] = time.sleep) -> None:
        self._gap = gap
        self._clock = clock
        self._sleep = sleep
        self._lock = threading.Lock()
        self._next = 0.0

    def reserve(self) -> float:
        """Seconds to wait before this caller may start; books the following slot."""
        with self._lock:
            now = self._clock()
            start = max(now, self._next)
            self._next = start + random.uniform(*self._gap)
            return start - now

    def wait(self, cancel: threading.Event | None = None, waiting: Callable[[float], None] | None = None) -> float:
        delay = self.reserve()
        end = self._clock() + delay
        while (left := end - self._clock()) > 0:
            if cancel is not None and cancel.is_set():
                raise Cancelled()
            if waiting:
                waiting(left)
            self._sleep(min(0.5, left))
        return delay


youtube_gate = Gate(YOUTUBE_GAP)


@contextmanager
def session(url: SupportedUrl, opts: dict[str, Any], *, cancel: threading.Event | None = None,
            waiting: Callable[[float], None] | None = None) -> Iterator[yt_dlp.YoutubeDL]:
    opts = dict(opts)
    if url.platform == "youtube":
        delay = youtube_gate.wait(cancel, waiting)
        if delay > 0.05:
            log.info("youtube cooldown: waited %.1f s", delay)
        profile = usersettings.youtube_cookie_profile()
        if profile:
            opts["cookiesfrombrowser"] = ("chrome", profile, None, None)
    with yt_dlp.YoutubeDL(opts) as ydl:
        yield ydl
