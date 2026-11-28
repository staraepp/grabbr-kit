"""Output filenames: `<uploader> - <title> [<id>]<suffix>.<ext>`, sanitized for macOS."""

from __future__ import annotations

import re
import unicodedata

# macOS (APFS) allows 255 UTF-8 bytes per name. yt-dlp adds its own temporary
# suffixes (".f137.mp4.part", ".ytdl", ".en.srt"), so leave headroom.
MAX_NAME_BYTES = 255
RESERVED_BYTES = 40

_BIDI_CONTROLS = {chr(c) for c in (*range(0x202A, 0x202F), *range(0x2066, 0x206A))}
_REPLACE = {
    "/": "-",
    "\\": "-",
    ":": " -",
    "|": "-",
    '"': "'",
    "*": "",
    "?": "",
    "<": "",
    ">": "",
}
_SPACES = re.compile(r"\s+")
_ID_CHARS = re.compile(r"[^A-Za-z0-9_-]")


def sanitize_component(text: object) -> str:
    """Make one piece of a filename safe. May return an empty string."""
    if not isinstance(text, str):
        return ""
    text = unicodedata.normalize("NFC", text)
    out = []
    for ch in text:
        if ch in _REPLACE:
            out.append(_REPLACE[ch])
        elif ch in _BIDI_CONTROLS or unicodedata.category(ch) == "Cc":
            out.append(" ")
        else:
            out.append(ch)
    cleaned = _SPACES.sub(" ", "".join(out)).strip()
    # no hidden files, nothing that looks like a CLI flag, no trailing dots
    cleaned = cleaned.lstrip(".-  ").rstrip(". ")
    # Windows device names are reserved even when followed by an extension.
    if re.fullmatch(r"(?i)(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])", cleaned.split(".")[0]):
        cleaned = "_" + cleaned
    return cleaned


def truncate_utf8(text: str, max_bytes: int) -> str:
    raw = text.encode("utf-8")
    if len(raw) <= max_bytes:
        return text
    return raw[:max_bytes].decode("utf-8", errors="ignore").rstrip(" .-")


def build_basename(uploader: object, title: object, video_id: object, suffix: str = "") -> str:
    """Filename without extension. `suffix` goes after the id, e.g. "(clip)" -> "... [id] (clip)"."""
    vid = _ID_CHARS.sub("", video_id if isinstance(video_id, str) else "")[:32]
    who = sanitize_component(uploader)
    what = sanitize_component(title) or "untitled"
    extra = sanitize_component(suffix)
    # "Rick Astley" + "Rick Astley - Never Gonna…" shouldn't say the name twice
    head = f"{who} - {what}" if who and not what.casefold().startswith(who.casefold()) else what
    tail = (f" [{vid}]" if vid else "") + (f" {extra}" if extra else "")
    budget = MAX_NAME_BYTES - RESERVED_BYTES - len(tail.encode("utf-8"))
    return truncate_utf8(head, max(budget, 16)) + tail
