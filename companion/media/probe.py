"""Probe a video: metadata for the now-playing card and the option pickers."""

from __future__ import annotations

import base64
import logging
from typing import Any

import yt_dlp

from media import thumbs
from media.formats import base_options
from media.tools import tool_paths
from security import SupportedUrl, require_supported_url
import ytdl
from ytlog import YtLogger

log = logging.getLogger(__name__)

THUMB_MAX_BYTES = 600 * 1024  # keeps the probe reply far below the 1 MB frame cap
_THUMB_TYPES = {"image/jpeg", "image/png", "image/webp"}


def subtitle_options(info: dict[str, Any]) -> list[dict[str, Any]]:
    """Manual subtitles first, then auto-captions in the original spoken language."""
    options: list[dict[str, Any]] = []
    for lang, tracks in sorted((info.get("subtitles") or {}).items()):
        if lang == "live_chat" or not tracks:
            continue
        name = next((t.get("name") for t in tracks if t.get("name")), None)
        options.append({"lang": lang, "label": name or lang, "auto": False})

    manual = {o["lang"] for o in options}
    auto = info.get("automatic_captions") or {}
    originals = [lang for lang in auto if lang.endswith("-orig")]
    spoken = info.get("language")
    if not originals and isinstance(spoken, str) and spoken in auto:
        originals = [spoken]
    for lang in originals:
        base = lang.removesuffix("-orig")
        if base in manual:
            continue
        options.append({"lang": lang, "label": f"{base} (auto)", "auto": True})
    return options


def default_subtitle(options: list[dict[str, Any]], spoken: object) -> str | None:
    if not options:
        return None
    manual = [o["lang"] for o in options if not o["auto"]]
    for want in (spoken, "en"):
        if isinstance(want, str):
            for lang in manual:
                if lang == want or lang.startswith(f"{want}-"):
                    return lang
    return (manual or [options[0]["lang"]])[0]


def resolutions(info: dict[str, Any]) -> list[int]:
    """Available video sizes as the shorter side (so a 1080x1920 Short counts as 1080p)."""
    out: set[int] = set()
    for f in info.get("formats") or []:
        w, h = f.get("width"), f.get("height")
        if f.get("vcodec") in (None, "none") or not isinstance(w, int) or not isinstance(h, int):
            continue
        out.add(min(w, h))
    return sorted(out)


def best_fps(info: dict[str, Any]) -> float:
    """Frame rate of the best video stream (for ±1 frame nudges). 30 when unknown."""
    fps = [f.get("fps") for f in info.get("formats") or [] if f.get("vcodec") not in (None, "none")]
    fps = [float(x) for x in fps if isinstance(x, (int, float)) and x > 0]
    if fps:
        return max(fps)
    top = info.get("fps")
    return float(top) if isinstance(top, (int, float)) and top > 0 else 30.0


def pick_thumbnail(info: dict[str, Any]) -> str | None:
    """A thumbnail close to 640 px wide (sharp on a 2x screen without being huge)."""
    candidates = [t for t in info.get("thumbnails") or [] if isinstance(t.get("url"), str)]
    sized = [t for t in candidates if isinstance(t.get("width"), int)]
    if sized:
        return min(sized, key=lambda t: abs(t["width"] - 640))["url"]
    url = info.get("thumbnail")
    return url if isinstance(url, str) else (candidates[-1]["url"] if candidates else None)


def summarize(info: dict[str, Any], url: SupportedUrl) -> dict[str, Any]:
    subs = subtitle_options(info)
    return {
        "url": url.canonical,
        "platform": url.platform,
        "id": info.get("id") or url.video_id,
        "title": info.get("title") or "Untitled",
        "uploader": info.get("uploader") or info.get("channel") or info.get("creator") or info.get("uploader_id"),
        "duration": info.get("duration"),
        "thumbnail": None,
        "thumbnailUrl": pick_thumbnail(info),
        "chapters": [
            {"start": c.get("start_time"), "end": c.get("end_time"), "title": c.get("title")}
            for c in info.get("chapters") or []
        ],
        "subtitles": subs,
        "defaultSubtitle": default_subtitle(subs, info.get("language")),
        "resolutions": resolutions(info),
        "fps": best_fps(info),
        "vertical": (info.get("height") or 0) > (info.get("width") or 0),
        "isLive": bool(info.get("is_live")),
    }


def _fetch_thumbnail(ydl: yt_dlp.YoutubeDL, url: str, supported: SupportedUrl) -> str | None:
    """Fetch through yt-dlp's own networking and inline as a data URL (the panel makes no requests).
    Also keeps a 160 px copy for the Library."""
    try:
        with ydl.urlopen(url) as resp:
            ctype = (resp.headers.get("Content-Type") or "image/jpeg").split(";")[0].strip().lower()
            data = resp.read(THUMB_MAX_BYTES + 1)
    except Exception:
        log.info("thumbnail fetch failed", exc_info=True)
        return None
    thumbs.save_small(data, supported.platform, supported.video_id)
    if ctype not in _THUMB_TYPES or len(data) > THUMB_MAX_BYTES:
        return None
    return f"data:{ctype};base64,{base64.b64encode(data).decode('ascii')}"


def probe(raw_url: object) -> dict[str, Any]:
    url = require_supported_url(raw_url)
    tools = tool_paths()
    opts = base_options(ffmpeg=tools.ffmpeg, deno=tools.deno)
    opts["skip_download"] = True
    opts["logger"] = YtLogger("probe")
    with ytdl.session(url, opts) as ydl:
        info = ydl.sanitize_info(ydl.extract_info(url.canonical, download=False))
        if not isinstance(info, dict) or info.get("_type") == "playlist":
            raise ValueError("That link is a playlist. Open a single video.")
        summary = summarize(info, url)
        if summary["thumbnailUrl"]:
            summary["thumbnail"] = _fetch_thumbnail(ydl, summary["thumbnailUrl"], url)
    return summary
