"""Companion-side settings the extension can change (~/.grabbr/settings.json).

Only one today: YouTube cookies, **off by default**. When on, yt-dlp reads the cookies of one
Chrome profile (meant to be a separate profile signed in with a throwaway Google account) and
uses them for YouTube only. The profile must be one Chrome actually has; nothing else is stored.
"""

from __future__ import annotations

import json
import logging
import os
import sys
import threading
from pathlib import Path
from typing import Any, TypedDict

import paths

log = logging.getLogger(__name__)
_lock = threading.Lock()


class YoutubeCookies(TypedDict):
    enabled: bool
    profile: str | None  # Chrome profile directory, e.g. "Profile 2"


class Settings(TypedDict):
    youtubeCookies: YoutubeCookies


DEFAULTS: Settings = {"youtubeCookies": {"enabled": False, "profile": None}}


def chrome_dir() -> Path:
    override = os.environ.get("GRABBR_CHROME_DIR")  # tests
    if override:
        return Path(override)
    if sys.platform == "win32":
        return Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local")) / "Google" / "Chrome" / "User Data"
    return Path.home() / "Library" / "Application Support" / "Google" / "Chrome"


def chrome_profiles_problem() -> str | None:
    """Why the profile list is empty, in words for the Settings sheet (None when readable)."""
    try:
        (chrome_dir() / "Local State").read_bytes()
    except PermissionError:
        return "The operating system denied access to Chrome's profile list."
    except OSError:
        return "Chrome's profile list wasn't found."
    return None


def chrome_profiles() -> list[dict[str, str]]:
    """[{dir, name}] from Chrome's Local State (names only: no emails leave this function)."""
    try:
        state = json.loads((chrome_dir() / "Local State").read_text("utf-8"))
        cache = state["profile"]["info_cache"]
    except (OSError, ValueError, KeyError, TypeError):
        return []
    out = []
    for d, info in cache.items() if isinstance(cache, dict) else ():
        if isinstance(d, str) and (chrome_dir() / d).is_dir():
            name = info.get("name") if isinstance(info, dict) and isinstance(info.get("name"), str) else d
            out.append({"dir": d, "name": name})
    return sorted(out, key=lambda p: p["dir"])


def load() -> Settings:
    try:
        raw = json.loads(paths.settings_file().read_text("utf-8"))
    except (OSError, ValueError):
        return json.loads(json.dumps(DEFAULTS))
    yc = raw.get("youtubeCookies") if isinstance(raw, dict) else None
    yc = yc if isinstance(yc, dict) else {}
    profile = yc.get("profile") if isinstance(yc.get("profile"), str) else None
    return {"youtubeCookies": {"enabled": yc.get("enabled") is True and profile is not None, "profile": profile}}


def update(msg: dict[str, Any]) -> Settings:
    """Validate and save a partial update. Raises ValueError on anything unexpected."""
    yc = msg.get("youtubeCookies")
    with _lock:
        current = load()
        if yc is not None:
            if not isinstance(yc, dict) or not isinstance(yc.get("enabled"), bool):
                raise ValueError("youtubeCookies must be {enabled, profile}")
            profile = yc.get("profile")
            if yc["enabled"]:
                if not isinstance(profile, str) or profile not in {p["dir"] for p in chrome_profiles()}:
                    raise ValueError("Pick one of your Chrome profiles for YouTube cookies.")
            elif profile is not None and not isinstance(profile, str):
                raise ValueError("profile must be a string")
            current["youtubeCookies"] = {"enabled": yc["enabled"], "profile": profile if isinstance(profile, str) else None}
        target = paths.settings_file()
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(".tmp")
        tmp.write_text(json.dumps(current, indent=1), "utf-8")
        tmp.replace(target)
    log.info("settings: youtube cookies %s", "on" if current["youtubeCookies"]["enabled"] else "off")
    return current


def youtube_cookie_profile() -> str | None:
    """The Chrome profile to read YouTube cookies from, or None (the default)."""
    yc = load()["youtubeCookies"]
    return yc["profile"] if yc["enabled"] else None
