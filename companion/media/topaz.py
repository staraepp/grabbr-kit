"""Topaz Video: detection and the command line for the optional, opt-in upscale engine.

Checks that the app's bundled ffmpeg exists, runs natively on arm64 (no Rosetta) and still
has the tvai filters (the CLI was removed from newer versions), lists its upscale models and
reads the licence type.

Tested on this Mac (Topaz Video 1.0.3, floating licence): `tvai_up` renders fully offline,
but it **ignores `download=0`** when the ideal tile-size variant of a model is missing and
fetches it from Topaz's servers. So every Topaz run goes through `sandbox-exec` with all
networking denied (it then falls back to a variant on disk), and the engine is strictly
opt-in: "Auto" never picks it.
"""

from __future__ import annotations

import functools
import json
import os
import re
import subprocess
from pathlib import Path
from typing import Any

import paths

_WEIGHT = re.compile(r"([a-z0-9]+)-v(\d+)-")
_MODEL_ID = re.compile(r"[a-z0-9]+-\d+")

APPS = (Path("/Applications/Topaz Video.app"), Path("/Applications/Topaz Video AI.app"))
SANDBOX = Path("/usr/bin/sandbox-exec")
NO_NETWORK = "(version 1)(allow default)(deny network*)"
MODEL_ID = _MODEL_ID  # model ids from the UI must match this before they go near a filter graph
UPSCALE_MODEL_TYPE = 1  # "enhancement" in the model definitions (Proteus, Themis, …)
_AUTH = re.compile(r"log ?in|licen[cs]e|unauthori[sz]ed|authenticat|not activated|subscription", re.I)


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


def _definition(path: Path) -> dict[str, Any]:
    try:
        data = json.loads(path.read_text("utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def upscalers(models_dir: Path) -> list[dict[str, str]]:
    """Models that can upscale (enhancement type, max scale ≥ 2) with weights on disk, for the UI."""
    out = []
    for m in upscale_models(models_dir):
        if not m["downloaded"]:
            continue
        d = _definition(models_dir / f"{m['id']}.json")
        gui = d.get("gui") if isinstance(d.get("gui"), dict) else {}
        max_scale = gui.get("maxScale") if isinstance(gui, dict) else None
        if d.get("modelType") != UPSCALE_MODEL_TYPE or not isinstance(max_scale, (int, float)) or max_scale < 2:
            continue
        name = d.get("displayName") if isinstance(d.get("displayName"), str) else m["id"]
        out.append({"id": m["id"], "label": f"{name} ({m['id']})"})
    return out


def licence_type(models_dir: Path) -> str:
    if (models_dir / "license.lic").is_file():
        return "floating"
    if (models_dir / "auth.tpz").is_file():
        return "account"
    return "unknown"


def farm_dir() -> Path:
    return paths.home() / "topaz-models"


def ensure_farm(models_dir: Path) -> Path:
    """~/.grabbr/topaz-models: symlinks to the app's (read-only) models, plus a real, writable
    coreMLCache (tvai compiles CoreML packages there and crashes if it can't)."""
    farm = farm_dir()
    farm.mkdir(parents=True, exist_ok=True)
    for src in models_dir.iterdir():
        dst = farm / src.name
        if src.name == "coreMLCache":
            if dst.is_symlink():
                dst.unlink()
            dst.mkdir(exist_ok=True)
            continue
        if dst.is_symlink() and os.readlink(dst) != str(src):
            dst.unlink()
        if not dst.exists() and not dst.is_symlink():
            dst.symlink_to(src)
    for link in farm.iterdir():  # models removed by an app update
        if link.is_symlink() and not link.exists():
            link.unlink()
    return farm


def env(farm: Path) -> dict[str, str]:
    return {**os.environ, "TVAI_MODEL_DIR": str(farm), "TVAI_MODEL_DATA_DIR": str(farm)}


def upscale_command(ffmpeg: Path, src: Path, *, rate: str, model: str, scale: int, out_w: int, out_h: int) -> list[str]:
    """Topaz ffmpeg -> raw bgr24 frames on stdout, inside a no-network sandbox."""
    if not MODEL_ID.fullmatch(model):
        raise ValueError(f"bad Topaz model id {model!r}")
    graph = f"fps={rate},tvai_up=model={model}:scale={int(scale)}:download=0,scale={out_w}:{out_h}:flags=area"
    return [str(SANDBOX), "-p", NO_NETWORK, str(ffmpeg), "-v", "error", "-nostdin", "-i", str(src), "-map", "0:v:0",
            "-vf", graph, "-f", "rawvideo", "-pix_fmt", "bgr24", "pipe:1"]


def failure_hint(stderr: str) -> str:
    if _AUTH.search(stderr):
        return "Topaz refused to run. Open Topaz Video and log in, then retry."
    return "Topaz Video failed (see the job log). Try another engine."


def ffmpeg_path() -> Path | None:
    info = detect()
    if not info.get("usable"):
        return None
    return next((app / "Contents" / "MacOS" / "ffmpeg" for app in APPS if app.name == info["app"]), None)


def models_path() -> Path | None:
    info = detect()
    if not info.get("usable"):
        return None
    return next((app / "Contents" / "Resources" / "models" for app in APPS if app.name == info["app"]), None)


@functools.cache
def detect() -> dict[str, Any]:
    if os.name == "nt":
        return {"detected": False, "usable": False, "app": None,
                "reason": "Topaz integration requires the macOS network sandbox."}
    for app in APPS:
        ffmpeg = app / "Contents" / "MacOS" / "ffmpeg"
        if not ffmpeg.is_file():
            continue
        archs = _archs(ffmpeg)
        info: dict[str, Any] = {"detected": True, "app": app.name, "version": _version(app), "archs": archs, "optIn": True}
        if "arm64" not in archs:
            return {**info, "usable": False, "reason": "Its ffmpeg has no arm64 build (GRABBR never uses Rosetta)."}
        if not _has_tvai(ffmpeg):
            return {**info, "usable": False, "reason": "This version no longer ships the command-line filters."}
        models_dir = app / "Contents" / "Resources" / "models"
        models = upscale_models(models_dir)
        ups = upscalers(models_dir)
        lic = licence_type(models_dir)
        info.update({"filters": True, "licence": lic, "models": len(models), "modelsDownloaded": sum(m["downloaded"] for m in models), "upscalers": ups})
        if not SANDBOX.is_file():
            return {**info, "usable": False, "reason": "sandbox-exec is missing, so GRABBR can't keep Topaz offline."}
        if not ups:
            return {**info, "usable": False, "reason": "No upscale model is downloaded. Open Topaz Video once and render with Proteus."}
        return {**info, "usable": True, "reason": "Opt-in only. Runs offline in a no-network sandbox (Topaz ignores download=0)."}
    return {"detected": False, "usable": False, "app": None}
