"""Topaz Video detection (optional engine). Read-only: nothing here runs a tvai filter.

Checks that the app's bundled ffmpeg exists, runs natively on arm64 (no Rosetta) and still
has the tvai filters (the CLI was removed from newer versions), lists its models, and reads
the licence type. On this Mac the licence is *floating* (heartbeats to Topaz), which the
research didn't cover, so the engine stays off until the user OKs a real test.
"""

from __future__ import annotations

import functools
import re
import subprocess
from pathlib import Path
from typing import Any

_WEIGHT = re.compile(r"([a-z0-9]+)-v(\d+)-")
_MODEL_ID = re.compile(r"[a-z0-9]+-\d+")

APPS = (Path("/Applications/Topaz Video.app"), Path("/Applications/Topaz Video AI.app"))


def _archs(binary: Path) -> list[str]:
    try:
        out = subprocess.run(["lipo", "-archs", str(binary)], capture_output=True, text=True, timeout=10).stdout
    except (OSError, subprocess.TimeoutExpired):
        return []
    return out.split()


def _version(app: Path) -> str | None:
    try:
        out = subprocess.run(["defaults", "read", str(app / "Contents" / "Info"), "CFBundleShortVersionString"], capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return out.stdout.strip() or None


def _has_tvai(ffmpeg: Path) -> bool:
    try:
        out = subprocess.run([str(ffmpeg), "-hide_banner", "-filters"], capture_output=True, text=True, timeout=30).stdout
    except (OSError, subprocess.TimeoutExpired):
        return False
    return "tvai_up" in out


def upscale_models(models_dir: Path) -> list[dict[str, Any]]:
    """Upscale model ids from the definition .json files, with whether weights are on disk."""
    # weight files look like "prob-v4-fgnet-fp16-288x288-2x-13-mlp.tz" -> model id "prob-4"
    weights = {f"{m.group(1)}-{m.group(2)}" for p in models_dir.glob("*.tz") if (m := _WEIGHT.match(p.name))}
    out = []
    for f in sorted(models_dir.glob("*.json")):
        mid = f.stem
        if not _MODEL_ID.fullmatch(mid):
            continue  # not a model definition (audio-codecs.json, benchmarks.json…)
        out.append({"id": mid, "downloaded": mid in weights})
    return out


def licence_type(models_dir: Path) -> str:
    if (models_dir / "license.lic").is_file():
        return "floating"
    if (models_dir / "auth.tpz").is_file():
        return "account"
    return "unknown"


@functools.cache
def detect() -> dict[str, Any]:
    for app in APPS:
        ffmpeg = app / "Contents" / "MacOS" / "ffmpeg"
        if not ffmpeg.is_file():
            continue
        archs = _archs(ffmpeg)
        info: dict[str, Any] = {"detected": True, "app": app.name, "version": _version(app), "archs": archs}
        if "arm64" not in archs:
            return {**info, "usable": False, "reason": "Its ffmpeg has no arm64 build (GRABBR never uses Rosetta)."}
        if not _has_tvai(ffmpeg):
            return {**info, "usable": False, "reason": "This version no longer ships the command-line filters."}
        models_dir = app / "Contents" / "Resources" / "models"
        models = upscale_models(models_dir)
        lic = licence_type(models_dir)
        info.update({"filters": True, "licence": lic, "models": len(models), "modelsDownloaded": sum(m["downloaded"] for m in models)})
        if lic == "floating":
            return {**info, "usable": False, "reason": "Floating licence: not tested from the command line yet (waiting for your OK)."}
        return {**info, "usable": False, "reason": "Found, but the command-line path hasn't been verified on this Mac yet."}
    return {"detected": False, "usable": False, "app": None}
