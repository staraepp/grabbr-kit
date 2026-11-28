"""File upscaling: decode -> upscale frames in batches -> encode with the original audio.

Engines:
- ncnn:  upscayl-bin, built from source for arm64 by install.sh ("Auto" for Fast)
- torch: Real-ESRGAN networks in plain PyTorch on MPS ("Auto" for Detailed: ~2x faster there)
- topaz: Topaz Video's tvai_up, opt-in only (never "Auto"), run offline in a sandbox

Frames stream through a decoder pipe and an encoder pipe, so only one batch of PNGs is ever
on disk. Every subprocess is killable (cancel) and the work dir is removed by the caller.
"""

from __future__ import annotations

import functools
import logging
import os
import shutil
import subprocess
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path
from typing import IO, TYPE_CHECKING, Literal, Protocol

import numpy as np

import paths
from media import ffprobe, topaz
from media.tools import tool_paths

if TYPE_CHECKING:
    import torch

log = logging.getLogger(__name__)

Scale = Literal[2, 4]
Format = Literal["mp4", "prores"]
Model = Literal["fast", "detailed"]
EngineName = Literal["auto", "ncnn", "torch", "topaz"]
Chosen = Literal["ncnn", "torch", "topaz"]

# ncnn model files per (model, native scale); "detailed" only exists at 4x (2x = 4x then area-downscale)
NCNN_MODELS: dict[tuple[Model, int], str] = {
    ("fast", 2): "realesr-animevideov3-x2",
    ("fast", 4): "realesr-animevideov3-x4",
    ("detailed", 4): "upscayl-standard-4x",
}
TORCH_WEIGHTS: dict[Model, str] = {"fast": "realesr-animevideov3.pth", "detailed": "RealESRGAN_x4plus.pth"}
BATCH_BYTES = 1_500_000_000  # rough cap for one batch of PNGs on disk (in + out)
MAX_OUTPUT_PIXELS = 7680 * 4320


class Cancelled(Exception):
    pass


class UpscaleError(RuntimeError):
    pass


def upscayl_bin() -> Path | None:
    p = paths.home() / "bin" / ("upscayl-bin.exe" if os.name == "nt" else "upscayl-bin")
    return p if p.is_file() else None


def ncnn_models_dir() -> Path:
    return paths.models_dir() / "upscayl"


def torch_weights_dir() -> Path:
    return paths.models_dir() / "realesrgan"


def ncnn_ready(model: Model = "fast") -> bool:
    d = ncnn_models_dir()
    names = [n for (m, _), n in NCNN_MODELS.items() if m == model]
    return upscayl_bin() is not None and all((d / f"{n}.bin").is_file() and (d / f"{n}.param").is_file() for n in names)


def torch_ready(model: Model = "fast") -> bool:
    """Cheap check (no torch import, so `hello` stays fast); MPS itself is checked when the engine starts."""
    import importlib.util

    return importlib.util.find_spec("torch") is not None and (torch_weights_dir() / TORCH_WEIGHTS[model]).is_file()


# "Auto" per model, from the measured speeds (720p -> 2x, s/frame): Fast ncnn ~0.8 vs MPS 0.45 but
# ncnn stays the Fast default by design; Detailed ncnn 17.5 vs MPS 7.8, so MPS goes first there.
AUTO_ORDER: dict[Model, tuple[Literal["ncnn", "torch"], ...]] = {"fast": ("ncnn", "torch"), "detailed": ("torch", "ncnn")}


def pick_engine(requested: EngineName, model: Model) -> Chosen:
    if requested == "topaz":  # opt-in only: never reached from "auto"
        info = topaz.detect()
        if info.get("usable"):
            return "topaz"
        raise UpscaleError(f"Topaz Video can't be used: {info.get('reason') or 'not installed'}")
    ready = {"ncnn": ncnn_ready, "torch": torch_ready}
    for name in AUTO_ORDER[model] if requested == "auto" else (requested,):
        if ready[name](model):
            return name
    raise UpscaleError("No upscaler is installed. Run the GRABBR installer again.")


# ------------------------------------------------------------------ pure helpers

def parse_rate(text: str | None) -> Fraction:
    try:
        rate = Fraction(text or "0")
    except (ValueError, ZeroDivisionError):
        rate = Fraction(0)
    return rate if rate > 0 else Fraction(30)


def output_size(w: int, h: int, scale: int) -> tuple[int, int]:
    """Scaled size, rounded down to even numbers (4:2:0 video needs even dimensions)."""
    return (w * scale) // 2 * 2, (h * scale) // 2 * 2


def batch_frames(out_w: int, out_h: int) -> int:
    per_frame = out_w * out_h * 3 * 1.3  # PNG in (small) + PNG out (large), roughly
    return max(4, min(96, int(BATCH_BYTES // per_frame)))


def ncnn_model_for(model: Model, scale: int) -> tuple[str, int]:
    """(model file name, native scale) to produce `scale` with `model`."""
    if (model, scale) in NCNN_MODELS:
        return NCNN_MODELS[(model, scale)], scale
    return NCNN_MODELS[(model, 4)], 4


def encoder_args(fmt: Format, prores_hw: bool) -> tuple[list[str], str]:
    """(ffmpeg output args, file extension). Audio comes from the source file."""
    if fmt == "prores":
        video = ["-c:v", "prores_videotoolbox", "-profile:v", "standard"] if prores_hw else ["-c:v", "prores_ks", "-profile:v", "2", "-pix_fmt", "yuv422p10le"]
        return [*video, "-c:a", "pcm_s16le"], "mov"
    return [
        "-c:v", "libx264", "-preset", "medium", "-crf", "14", "-pix_fmt", "yuv420p", "-profile:v", "high",
        "-c:a", "aac", "-b:a", "320k", "-movflags", "+faststart",
    ], "mp4"


@functools.cache
def has_prores_hw() -> bool:
    ffmpeg = tool_paths().ffmpeg
    if not ffmpeg:
        return False
    try:
        out = subprocess.run([ffmpeg, "-hide_banner", "-encoders"], capture_output=True, text=True, timeout=20).stdout
    except (OSError, subprocess.TimeoutExpired):
        return False
    return "prores_videotoolbox" in out


def eta_seconds(done: int, total: int, elapsed: float) -> float | None:
    if done < 2 or elapsed <= 0:
        return None
    return (total - done) * elapsed / done


# ------------------------------------------------------------------ engines

class Engine(Protocol):
    def run_batch(self, frames: list[np.ndarray], work: Path, cancel: threading.Event) -> list[np.ndarray]: ...


@dataclass
class NcnnEngine:
    binary: Path
    models: Path
    model_name: str
    model_scale: int
    out_scale: int

    def run_batch(self, frames: list[np.ndarray], work: Path, cancel: threading.Event) -> list[np.ndarray]:
        import cv2

        src, dst = work / "in", work / "out"
        for d in (src, dst):
            shutil.rmtree(d, ignore_errors=True)
            d.mkdir(parents=True)
        for i, frame in enumerate(frames):
            cv2.imwrite(str(src / f"{i:06d}.png"), frame, [cv2.IMWRITE_PNG_COMPRESSION, 1])
        cmd = [
            str(self.binary), "-i", str(src), "-o", str(dst), "-m", str(self.models), "-n", self.model_name,
            "-z", str(self.model_scale), "-s", str(self.out_scale), "-f", "png", "-j", "2:2:2",
        ]
        _run_cancelable(cmd, cancel, work / "upscayl.log")
        out = []
        for i in range(len(frames)):
            img = cv2.imread(str(dst / f"{i:06d}.png"), cv2.IMREAD_COLOR)
            if img is None:
                raise UpscaleError("upscayl-bin produced no output (see the job log).")
            out.append(img)
        return out


class TorchEngine:
    """Real-ESRGAN in plain PyTorch on MPS, tiled so 1080p fits in memory."""

    TILE = 256
    PAD = 12

    def __init__(self, model: Model, out_scale: int) -> None:
        import torch

        from media import esrgan_nets

        self.torch = torch
        device = "cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"
        self.device = torch.device(device)
        self.half = device != "cpu"
        self.net = esrgan_nets.load(model, torch_weights_dir() / TORCH_WEIGHTS[model]).to(self.device).eval()
        self.net = self.net.half() if self.half else self.net.float()
        self.native = 4
        self.out_scale = out_scale

    def _tile(self, x: torch.Tensor) -> torch.Tensor:
        torch = self.torch
        _, _, h, w = x.shape
        s = self.native
        out = torch.zeros((1, 3, h * s, w * s), dtype=x.dtype, device=x.device)
        for y0 in range(0, h, self.TILE):
            for x0 in range(0, w, self.TILE):
                y1, x1 = min(h, y0 + self.TILE), min(w, x0 + self.TILE)
                py0, px0 = max(0, y0 - self.PAD), max(0, x0 - self.PAD)
                py1, px1 = min(h, y1 + self.PAD), min(w, x1 + self.PAD)
                res = self.net(x[:, :, py0:py1, px0:px1])
                oy, ox = (y0 - py0) * s, (x0 - px0) * s
                out[:, :, y0 * s:y1 * s, x0 * s:x1 * s] = res[:, :, oy:oy + (y1 - y0) * s, ox:ox + (x1 - x0) * s]
        return out

    def run_batch(self, frames: list[np.ndarray], work: Path, cancel: threading.Event) -> list[np.ndarray]:
        import cv2

        torch = self.torch
        out = []
        with torch.inference_mode():
            for frame in frames:
                if cancel.is_set():
                    raise Cancelled()
                rgb = frame[:, :, ::-1].astype(np.float32) / 255.0
                x = torch.from_numpy(np.ascontiguousarray(rgb.transpose(2, 0, 1)))[None].to(self.device)
                x = x.half() if self.half else x.float()
                y = self._tile(x).clamp_(0, 1)
                img = (y[0].float().cpu().numpy().transpose(1, 2, 0)[:, :, ::-1] * 255.0).round().astype(np.uint8)
                if self.out_scale != self.native:
                    h, w = frame.shape[:2]
                    img = cv2.resize(img, (w * self.out_scale, h * self.out_scale), interpolation=cv2.INTER_AREA)
                out.append(img)
        return out


# ------------------------------------------------------------------ plumbing

def _run_cancelable(cmd: list[str], cancel: threading.Event, logfile: Path) -> None:
    with logfile.open("w", encoding="utf-8") as err:
        proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=err, stderr=err)
        try:
            while proc.poll() is None:
                if cancel.is_set():
                    raise Cancelled()
                time.sleep(0.1)
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
    if proc.returncode != 0:
        tail = logfile.read_text("utf-8", errors="replace").strip().splitlines()[-3:]
        raise UpscaleError(f"upscayl-bin failed: {' '.join(tail) or proc.returncode}")


def _read_exact(pipe: IO[bytes], n: int) -> bytes | None:
    buf = bytearray()
    while len(buf) < n:
        chunk = pipe.read(n - len(buf))
        if not chunk:
            return None if not buf else bytes(buf)
        buf.extend(chunk)
    return bytes(buf)


@dataclass(frozen=True)
class SourceInfo:
    width: int
    height: int
    rate: Fraction
    frames: int
    has_audio: bool


def source_info(src: Path) -> SourceInfo:
    meta = ffprobe.probe_file(str(src))
    v = ffprobe.video_stream(meta)
    if not v:
        raise UpscaleError("That file has no video stream.")
    rate = parse_rate(v.get("avg_frame_rate") if v.get("avg_frame_rate") not in (None, "0/0") else v.get("r_frame_rate"))
    try:
        duration = float(v.get("duration") or meta["format"]["duration"])
    except (KeyError, TypeError, ValueError):
        duration = 0.0
    frames = int(v.get("nb_frames") or 0) or max(1, round(duration * float(rate)))
    return SourceInfo(int(v["width"]), int(v["height"]), rate, frames, ffprobe.audio_stream(meta) is not None)


Report = Callable[[str, float, float | None], None]  # stage, fraction 0..1, eta seconds


ENGINE_LABEL: dict[Chosen, str] = {"ncnn": "upscayl-ncnn", "torch": "PyTorch", "topaz": "Topaz Video"}


def upscale_video(src: Path, dst: Path, *, scale: Scale, fmt: Format, model: Model, engine: EngineName, work: Path, cancel: threading.Event, report: Report,
                  topaz_model: str | None = None) -> dict[str, object]:
    """Upscale `src` into `dst` (extension from `fmt`). Returns notes for the log."""
    ffmpeg = tool_paths().ffmpeg or "ffmpeg"
    info = source_info(src)
    out_w, out_h = output_size(info.width, info.height, scale)
    if out_w * out_h > MAX_OUTPUT_PIXELS:
        raise UpscaleError(f"{out_w}×{out_h} is bigger than 8K. Pick 2× or a lower source quality.")
    chosen = pick_engine(engine, model)
    work.mkdir(parents=True, exist_ok=True)
    rate = f"{info.rate.numerator}/{info.rate.denominator}"
    eng: Engine | None
    dec_log = (work / "decoder.log").open("w", encoding="utf-8")
    if chosen == "topaz":
        if not topaz_model or not any(m["id"] == topaz_model for m in topaz.detect().get("upscalers", [])):
            raise UpscaleError("Pick a Topaz model in the Upscale card.")
        tz_ffmpeg, tz_models = topaz.ffmpeg_path(), topaz.models_path()
        if not tz_ffmpeg or not tz_models:
            raise UpscaleError("Topaz Video isn't available any more.")
        # Topaz decodes and upscales in one process (sandboxed, no network); frames arrive at output size
        dec_cmd = topaz.upscale_command(tz_ffmpeg, src, rate=rate, model=topaz_model, scale=scale, out_w=out_w, out_h=out_h)
        dec_env: dict[str, str] | None = topaz.env(topaz.ensure_farm(tz_models))
        in_w, in_h, eng = out_w, out_h, None
    else:
        # constant frame rate in and out (VFR phone/TikTok sources get normalized) so audio stays in sync
        dec_cmd = [ffmpeg, "-v", "error", "-nostdin", "-i", str(src), "-map", "0:v:0", "-vf", f"fps={rate}", "-f", "rawvideo", "-pix_fmt", "bgr24", "pipe:1"]
        dec_env, in_w, in_h = None, info.width, info.height
        if chosen == "ncnn":
            name, native = ncnn_model_for(model, scale)
            eng = NcnnEngine(upscayl_bin() or Path("upscayl-bin"), ncnn_models_dir(), name, native, scale)
        else:
            eng = TorchEngine(model, scale)
    prores_hw = fmt == "prores" and has_prores_hw()
    enc_args, _ = encoder_args(fmt, prores_hw)

    dec = subprocess.Popen(dec_cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=dec_log, env=dec_env)
    enc_log = (work / "encoder.log").open("w", encoding="utf-8")
    enc = subprocess.Popen(
        [ffmpeg, "-v", "error", "-nostdin", "-y", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{out_w}x{out_h}", "-framerate", rate, "-i", "pipe:0",
         "-i", str(src), "-map", "0:v:0", "-map", "1:a:0?", *enc_args, "-shortest", str(dst)],
        stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=enc_log,
    )
    frame_bytes = in_w * in_h * 3
    per_batch = batch_frames(out_w, out_h) if eng else 4
    done = 0
    started = time.monotonic()
    label = f"Upscaling {scale}× ({ENGINE_LABEL[chosen]}{f' {topaz_model}' if chosen == 'topaz' else ''})"
    report(label, 0.0, None)
    try:
        assert dec.stdout is not None and enc.stdin is not None
        while True:
            batch: list[np.ndarray] = []
            while len(batch) < per_batch:
                raw = _read_exact(dec.stdout, frame_bytes)
                if raw is None or len(raw) < frame_bytes:
                    break
                batch.append(np.frombuffer(raw, np.uint8).reshape(in_h, in_w, 3))
            if not batch:
                break
            if cancel.is_set():
                raise Cancelled()
            for img in eng.run_batch(batch, work, cancel) if eng else batch:
                if img.shape[1] != out_w or img.shape[0] != out_h:
                    import cv2

                    img = cv2.resize(img, (out_w, out_h), interpolation=cv2.INTER_AREA)
                enc.stdin.write(np.ascontiguousarray(img).tobytes())
            done += len(batch)
            elapsed = time.monotonic() - started
            report(label, min(0.99, done / max(info.frames, done)), eta_seconds(done, max(info.frames, done), elapsed))
        enc.stdin.close()
        if dec.wait() != 0 and not cancel.is_set():
            dec_log.flush()
            err = (work / "decoder.log").read_text("utf-8", errors="replace")
            log.warning("upscale decoder failed (%s): %s", chosen, err.strip()[-600:])
            raise UpscaleError(topaz.failure_hint(err) if chosen == "topaz" else "ffmpeg couldn't read the source video (see the job log).")
        report("Encoding", 0.995, None)
        if enc.wait() != 0:
            raise UpscaleError("ffmpeg couldn't encode the upscaled video (see the job log).")
    finally:
        for proc in (dec, enc):
            if proc.poll() is None:
                proc.kill()
                proc.wait()
        enc_log.close()
        dec_log.close()
    if done == 0:
        raise UpscaleError("No frames were decoded from the source.")
    label_name = f"Topaz {topaz_model}" if chosen == "topaz" else ENGINE_LABEL[chosen]
    return {"engine": chosen, "engineLabel": label_name, "frames": done, "size": f"{out_w}x{out_h}", "rate": rate, "prores_hw": prores_hw, "seconds": round(time.monotonic() - started, 1)}

