"""Turn yt-dlp / ffmpeg failures into a one-line fix the user can act on."""

from __future__ import annotations

import re

UPDATE = "Update yt-dlp in Settings, then retry."

_HINTS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"confirm your age|age[- ]restricted|inappropriate for some users", re.I),
     "Age-restricted videos need a signed-in session, which GRABBR doesn't use."),
    (re.compile(r"confirm you.?re not a bot", re.I),
     "YouTube wants a bot check. Wait a few minutes and retry. If it keeps happening, update yt-dlp in Settings."),
    (re.compile(r"private video|video is private", re.I), "This video is private."),
    (re.compile(r"requested format is not available", re.I),
     "That quality isn't available for this video. Pick another quality or Best codec."),
    (re.compile(r"not available in your country|geo.?restrict|blocked it in your country", re.I),
     "This video isn't available from your location."),
    (re.compile(r"live event|is live|premiere|will begin in", re.I),
     "Live streams and premieres can be grabbed once they've finished."),
    (re.compile(r"ffmpeg.{0,40}not (found|installed)|ffprobe.{0,40}not found", re.I),
     "ffmpeg is missing. Run ./install.sh again."),
    (re.compile(r"no space left", re.I), "Your disk is full."),
    (re.compile(r"permission denied|operation not permitted", re.I),
     "macOS blocked that folder. Choose another one, or allow Google Chrome under "
     "System Settings > Privacy & Security > Files and Folders."),
    (re.compile(r"timed out|urlopen error|name resolution|network is unreachable|connection (reset|refused)", re.I),
     "Network problem. Check your connection and retry."),
    (re.compile(r"HTTP Error 403|forbidden|unable to extract|nsig|signature|n challenge|sabr|"
                r"unsupported url|javascript runtime|po token", re.I), UPDATE),
    (re.compile(r"video unavailable|has been removed|no longer available", re.I),
     "This video is unavailable."),
]


def hint_for(*texts: str) -> str | None:
    blob = "\n".join(t for t in texts if t)
    for pattern, hint in _HINTS:
        if pattern.search(blob):
            return hint
    return None
