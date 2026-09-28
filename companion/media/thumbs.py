"""Tiny library thumbnails (160 px JPEG) in ~/.grabbr/thumbs."""

from __future__ import annotations

import logging
import subprocess

import library
from media.tools import tool_paths

log = logging.getLogger(__name__)


def save_small(data: bytes, platform: str | None, video_id: str | None) -> None:
    target = library.thumb_path(platform, video_id)
    ffmpeg = tool_paths().ffmpeg
    if target is None or target.exists() or not ffmpeg or not data:
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        subprocess.run(
            [ffmpeg, "-v", "error", "-y", "-f", "image2pipe", "-i", "pipe:0",
             "-vf", "scale=160:-2", "-frames:v", "1", "-q:v", "6", str(target)],
            input=data, capture_output=True, timeout=20, check=True,
        )
    except (subprocess.SubprocessError, OSError):
        log.info("thumbnail resize failed", exc_info=True)
        target.unlink(missing_ok=True)


def ensure(ydl: object, url: str | None, platform: str | None, video_id: str | None) -> None:
    """Fetch (via yt-dlp's networking) and store a small thumbnail if we don't have one."""
    target = library.thumb_path(platform, video_id)
    if not url or target is None or target.exists():
        return
    try:
        with ydl.urlopen(url) as resp:  # type: ignore[attr-defined]
            data = resp.read(2 * 1024 * 1024)
    except Exception:  # noqa: BLE001 - thumbnails are decoration
        log.info("thumbnail fetch failed", exc_info=True)
        return
    save_small(data, platform, video_id)
