"""URL allowlist. Mirror of extension/lib/urls.ts.

Only single YouTube videos (watch, shorts, youtu.be) and single TikTok videos
(tiktok.com/@user/video/<id>) are accepted. Everything else is rejected, on
both sides of the native port.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal
from urllib.parse import parse_qs, urlsplit

Platform = Literal["youtube", "tiktok"]

_YT_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
_TT_PATH = re.compile(r"^/@([A-Za-z0-9._-]{1,64})/video/(\d{5,25})/?$")
_YT_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"}
_TT_HOSTS = {"tiktok.com", "www.tiktok.com", "m.tiktok.com"}


@dataclass(frozen=True)
class SupportedUrl:
    platform: Platform
    video_id: str
    canonical: str


class UrlNotAllowed(ValueError):
    pass


def parse_supported_url(raw: object) -> SupportedUrl | None:
    if not isinstance(raw, str) or len(raw) > 2048:
        return None
    try:
        parts = urlsplit(raw.strip())
    except ValueError:
        return None
    if parts.scheme not in ("http", "https") or parts.username or parts.password:
        return None
    if parts.port not in (None, 80, 443):
        return None
    host = (parts.hostname or "").lower()

    if host in _YT_HOSTS:
        if parts.path == "/watch":
            vid = (parse_qs(parts.query).get("v") or [""])[0]
        elif parts.path.startswith("/shorts/"):
            vid = parts.path.removeprefix("/shorts/").strip("/")
        else:
            return None
        if not _YT_ID.match(vid):
            return None
        return SupportedUrl("youtube", vid, f"https://www.youtube.com/watch?v={vid}")

    if host == "youtu.be":
        vid = parts.path.strip("/")
        if not _YT_ID.match(vid):
            return None
        return SupportedUrl("youtube", vid, f"https://www.youtube.com/watch?v={vid}")

    if host in _TT_HOSTS:
        m = _TT_PATH.match(parts.path)
        if not m:
            return None
        user, vid = m.groups()
        return SupportedUrl("tiktok", vid, f"https://www.tiktok.com/@{user}/video/{vid}")

    return None


def require_supported_url(raw: object) -> SupportedUrl:
    parsed = parse_supported_url(raw)
    if parsed is None:
        raise UrlNotAllowed("GRABBR only works on single YouTube or TikTok videos.")
    return parsed
