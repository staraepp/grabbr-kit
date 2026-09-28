"""Route yt-dlp's output into our log file (stdout is the protocol channel)."""

from __future__ import annotations

import logging
import re

_ANSI = re.compile(r"\x1b\[[0-9;]*m")


def clean_message(msg: str) -> str:
    msg = _ANSI.sub("", msg).strip()
    for prefix in ("ERROR: ", "WARNING: "):
        if msg.startswith(prefix):
            msg = msg[len(prefix):]
    return msg


class YtLogger:
    """yt-dlp logger interface (debug/info/warning/error). Remembers recent warnings."""

    def __init__(self, name: str) -> None:
        self._log = logging.getLogger(f"yt-dlp.{name}")
        self.warnings: list[str] = []

    def debug(self, msg: str) -> None:
        if not msg.startswith("[debug] "):
            self._log.debug(clean_message(msg))

    def info(self, msg: str) -> None:
        self._log.info(clean_message(msg))

    def warning(self, msg: str) -> None:
        text = clean_message(msg)
        self.warnings = [*self.warnings[-9:], text]
        self._log.warning(text)

    def error(self, msg: str) -> None:
        self._log.error(clean_message(msg))
