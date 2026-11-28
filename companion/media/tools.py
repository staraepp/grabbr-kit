"""Locate external tools and report capabilities for `hello`."""

from __future__ import annotations

import functools
import json
import os
import platform
import shutil
import subprocess
import sys
from dataclasses import dataclass

_FALLBACK_DIRS = ("/opt/homebrew/bin", "/usr/local/bin")


@dataclass(frozen=True)
class ToolPaths:
    ffmpeg: str | None
    ffprobe: str | None
    deno: str | None


def _which(name: str) -> str | None:
    if sys.platform == "win32":
        import paths
        try:
            saved = json.loads((paths.home() / "tools.json").read_text("utf-8")).get(name)
            if isinstance(saved, str) and os.path.isfile(saved):
                return saved
        except (OSError, ValueError, AttributeError):
            pass
    found = shutil.which(name)
    if found:
        return found
    for d in _FALLBACK_DIRS:
        candidate = os.path.join(d, name)
        if os.access(candidate, os.X_OK):
            return candidate
    return None


@functools.cache
def tool_paths() -> ToolPaths:
    return ToolPaths(ffmpeg=_which("ffmpeg"), ffprobe=_which("ffprobe"), deno=_which("deno"))


def _first_line(cmd: list[str]) -> str | None:
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=10, check=False).stdout
    except (OSError, subprocess.TimeoutExpired):
        return None
    return out.strip().splitlines()[0] if out.strip() else None


@functools.cache
def _versions() -> dict[str, str | None]:
    tools = tool_paths()
    ffmpeg = _first_line([tools.ffmpeg, "-version"]) if tools.ffmpeg else None
    deno = _first_line([tools.deno, "--version"]) if tools.deno else None
    return {
        "ffmpeg": ffmpeg.split(" ")[2] if ffmpeg and len(ffmpeg.split(" ")) > 2 else ffmpeg,
        "deno": deno.split(" ")[1] if deno and len(deno.split(" ")) > 1 else deno,
    }


def detect_topaz() -> dict[str, object]:
    from media import topaz

    return topaz.detect()


def _upscale_capabilities() -> dict[str, object]:
    from media import upscale

    return {
        "ncnn": upscale.ncnn_ready("fast"),
        "ncnnDetailed": upscale.ncnn_ready("detailed"),
        "torch": upscale.torch_ready("fast"),
        "torchDetailed": upscale.torch_ready("detailed"),
        "proresHw": upscale.has_prores_hw(),
    }


def ytdlp_version() -> str:
    from yt_dlp.version import __version__

    return __version__


def _importable(module: str) -> bool:
    import importlib.util

    return importlib.util.find_spec(module) is not None


def _ml_capabilities() -> dict[str, bool]:
    import mlenv

    return mlenv.capabilities()


def capabilities() -> dict[str, object]:
    tools = tool_paths()
    versions = _versions()
    return {
        "python": platform.python_version(),
        "arch": platform.machine(),
        "ytdlp": ytdlp_version(),
        "ffmpeg": {"path": tools.ffmpeg, "version": versions["ffmpeg"]} if tools.ffmpeg else None,
        "deno": {"path": tools.deno, "version": versions["deno"]} if tools.deno else None,
        "topaz": detect_topaz(),
        "analysis": _importable("librosa"),
        "reverb": _importable("pedalboard") and _importable("soundfile"),
        **_ml_capabilities(),
        "upscale": _upscale_capabilities(),
        "executable": sys.executable,
    }
