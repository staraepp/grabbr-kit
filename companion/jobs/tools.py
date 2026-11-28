"""Tools-tab jobs: stems (demucs), AE markers (beat_this + PySceneDetect) and the Edit Pack."""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from collections.abc import Callable
from typing import Any, cast

import yt_dlp
from yt_dlp.utils import DownloadCancelled

import library
import mac
import mlenv
import paths
from analysis import beats as beat_tracker
from analysis import cache as analysis_cache
from analysis.bpmkey import bpm_from_beats
from analysis.scenes import Cancelled as ScenesCancelled
from analysis.scenes import scene_cuts
from jobs.download import ProgressTracker, fail_or_cancel, fetch_media, grab, unique_path, youtube_wait
from jobs.registry import Job, JobRegistry
from jobs.toolspec import ToolSpec
from markers import inbox
from markers.build import Density, all_markers
from markers.jsx import render_jsx
from media import thumbs, upscale
from media.audiofx import AudioFx
from media.formats import DownloadSpec, VideoFormat, VideoQuality, base_options
from media.naming import sanitize_component, truncate_utf8
from media.probe import pick_thumbnail
from media.ranges import ClipRange, clip_suffix
from media.tools import tool_paths
from security import SupportedUrl
import ytdl
from ytlog import YtLogger

log = logging.getLogger(__name__)


# ---------------------------------------------------------------- shared bits

@dataclass(frozen=True)
class Meta:
    title: str
    uploader: str | None
    video_id: str | None


def read_meta(job: Job, url: SupportedUrl, registry: JobRegistry) -> Meta:
    """Title/uploader without downloading anything (and the small library thumbnail)."""
    registry.progress(job, "Reading video page", None, None, force=True)
    tools = tool_paths()
    opts = base_options(ffmpeg=tools.ffmpeg, deno=tools.deno)
    opts["logger"] = YtLogger(job.id)
    with ytdl.session(url, opts, waiting=youtube_wait(job, registry)) as ydl:
        raw = ydl.extract_info(url.canonical, download=False, process=False)
        if raw.get("_type") in ("url", "url_transparent") and raw.get("url"):
            raw = ydl.extract_info(raw["url"], download=False, process=False)
        thumbs.ensure(ydl, pick_thumbnail(raw), url.platform, url.video_id)
    title = raw.get("title") or job.title
    registry.update_meta(job, title=title)
    return Meta(title=title, uploader=raw.get("uploader") or raw.get("channel") or raw.get("creator"), video_id=raw.get("id"))


def audio_spec(url: SupportedUrl, clip: ClipRange | None, *, normalize: bool) -> DownloadSpec:
    return DownloadSpec(
        url=url, mode="audio", quality="best", video_format="mp4_h264", audio_format="wav",
        subs="off", sub_lang=None, sub_auto=False, clip=clip, fx=AudioFx(normalize=normalize, trim_silence=False),
    )


def video_spec(url: SupportedUrl, clip: ClipRange | None, quality: VideoQuality, fmt: VideoFormat) -> DownloadSpec:
    return DownloadSpec(
        url=url, mode="video", quality=quality, video_format=fmt, audio_format="wav",
        subs="off", sub_lang=None, sub_auto=False, clip=clip,
    )


def _span(registry: JobRegistry, job: Job, stage: str, lo: float, hi: float) -> Callable[[float], None]:
    def on_fraction(f: float) -> None:
        registry.progress(job, stage, lo + (hi - lo) * max(0.0, min(1.0, f)), None)

    on_fraction(0.0)
    return on_fraction


def _check(job: Job) -> None:
    if job.cancel_event.is_set():
        raise DownloadCancelled("cancelled")


def _range_dict(clip: ClipRange | None) -> dict[str, float] | None:
    return {"start": clip.start, "end": clip.end} if clip else None


def _record(job: Job, kind: str, url: SupportedUrl, meta: Meta, files: list[str], settings: dict[str, Any], analysis: dict[str, Any] | None) -> None:
    try:
        library.add_item(
            job_id=job.id, kind=cast(library.Kind, kind), media="files", title=meta.title, uploader=meta.uploader,
            url=url.canonical, video_id=url.video_id, platform=url.platform, files=files,
            detail=job.detail, settings=settings,
            bpm=(analysis or {}).get("bpm"), musical_key=(analysis or {}).get("key"),
        )
    except Exception:  # noqa: BLE001 - the files exist; a library hiccup mustn't fail the job
        log.exception("library insert failed")


def _song_analysis(url: SupportedUrl) -> dict[str, Any] | None:
    """BPM/key for the whole song (usually cached from the panel's automatic analysis)."""
    try:
        return analysis_cache.analyze(url)
    except Exception:  # noqa: BLE001 - markers are still useful without BPM/key
        log.exception("analysis failed")
        return None


# ---------------------------------------------------------------- markers

def fetch_proxy(job: Job, url: SupportedUrl, clip: ClipRange | None, folder: Path, registry: JobRegistry, span: tuple[float, float]) -> Path:
    """A small (≤480p, no audio) copy of the video for scene detection, cut exactly like a clip."""
    from yt_dlp.utils import download_range_func

    tools = tool_paths()
    folder.mkdir(parents=True, exist_ok=True)
    tracker = ProgressTracker(job, registry, "video", span)
    opts = base_options(ffmpeg=tools.ffmpeg, deno=tools.deno)
    opts.update({
        "format": "bv*/b",
        "format_sort": ["vcodec:h264", "res:480"],
        "paths": {"home": str(folder), "temp": str(folder)},
        "outtmpl": {"default": "proxy.%(ext)s"},
        "logger": YtLogger(job.id),
        "progress_hooks": [tracker.on_download],
    })
    if clip:
        opts["download_ranges"] = download_range_func(None, [(clip.start, clip.end)])
        opts["force_keyframes_at_cuts"] = True
        opts["external_downloader_args"] = {"ffmpeg_o": ["-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-an"]}
    with ytdl.session(url, opts, waiting=youtube_wait(job, registry)) as ydl:
        ydl.extract_info(url.canonical, download=True)
    found = [p for p in folder.glob("proxy.*") if p.suffix not in (".part", ".ytdl")]
    if not found:
        raise RuntimeError("Couldn't fetch the video for scene detection.")
    return found[0]


def marker_payload(*, beats: dict[str, Any], cuts: list[float], analysis: dict[str, Any] | None, density: Density, url: SupportedUrl, meta: Meta, clip: ClipRange | None, footage: str) -> dict[str, Any]:
    bpm = (analysis or {}).get("bpm") or bpm_from_beats_list(beats["beats"])
    return {
        "generator": "GRABBR",
        "version": 1,
        "bpm": round(bpm, 1) if bpm else None,
        "key": (analysis or {}).get("key"),
        "beats": beats["beats"],
        "downbeats": beats["downbeats"],
        "downbeatsEstimated": beats["estimated"],
        "cuts": cuts,
        "density": density,
        "source": {
            "url": url.canonical, "platform": url.platform, "id": url.video_id,
            "title": meta.title, "uploader": meta.uploader,
            "range": _range_dict(clip), "footage": footage,
        },
        "createdAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
    }


def bpm_from_beats_list(values: list[float]) -> float | None:
    import numpy as np

    return bpm_from_beats(np.asarray(values, dtype=float))


def write_markers(folder: str, base: str, payload: dict[str, Any]) -> list[str]:
    """<base>.markers.jsx + <base>.markers.json into `folder`. Returns both paths."""
    markers = all_markers(payload["beats"], payload["downbeats"], payload["cuts"], payload["density"])
    src = payload["source"]
    jsx = render_jsx(markers, title=src["title"], footage=src["footage"], source=src["url"])
    jsx_path = unique_path(folder, base, "markers.jsx")
    json_path = unique_path(folder, base, "markers.json")
    Path(jsx_path).write_text(jsx, "utf-8")
    Path(json_path).write_text(json.dumps(payload, ensure_ascii=False, indent=1), "utf-8")
    return [jsx_path, json_path]


def run_markers(job: Job, url: SupportedUrl, dest: str, clip: ClipRange | None, density: Density, with_cuts: bool, registry: JobRegistry, settings: dict[str, Any]) -> None:
    if not registry.start(job):
        return
    work = paths.tmp_dir() / job.id
    try:
        # full-quality audio: beat_this is noticeably less sure of downbeats on the low-bitrate preview
        suffix = clip_suffix(clip) if clip else ""
        fetched = fetch_media(job, audio_spec(url, clip, normalize=False), str(work / "audio"), registry, span=(0.0, 25.0), suffix=suffix)
        meta = Meta(fetched.title, fetched.uploader, fetched.video_id)
        base = Path(fetched.files[0]).stem
        _check(job)
        registry.progress(job, "Finding beats", 27.0, None, force=True)
        beats = beat_tracker.track(beat_tracker.decode(Path(fetched.files[0])))
        cuts: list[float] = []
        if with_cuts:
            proxy = fetch_proxy(job, url, clip, work / "proxy", registry, (35.0, 65.0))
            try:
                cuts = scene_cuts(proxy, job.cancel_event, _span(registry, job, "Finding scene cuts", 65.0, 92.0))
            except ScenesCancelled as exc:
                raise DownloadCancelled("cancelled") from exc
        _check(job)
        registry.progress(job, "Writing markers", 95.0, None, force=True)
        analysis = _song_analysis(url)
        footage = f"{base}.mp4 (or any grab of this {'clip' if clip else 'video'})"
        payload = marker_payload(beats=beats, cuts=cuts, analysis=analysis, density=density, url=url, meta=meta, clip=clip, footage=footage)
        files = write_markers(dest, base, payload)
        inbox.add_entry(files, kind="markers", title=meta.title, url=url.canonical, media=[], bpm=payload["bpm"], key=payload["key"], range_=_range_dict(clip))
        registry.update_meta(job, detail=f"{job.detail} · {len(beats['beats'])} beats · {len(cuts)} cuts")
        _record(job, "markers", url, meta, files, settings, analysis)
        registry.finish(job, files)
        mac.notify("GRABBR", f"AE markers ready: {os.path.basename(files[0])}")
    except BaseException as exc:  # noqa: BLE001
        fail_or_cancel(job, registry, exc)
        if not isinstance(exc, Exception):
            raise
    finally:
        shutil.rmtree(work, ignore_errors=True)


# ---------------------------------------------------------------- stems

_TQDM = re.compile(r"([\d.]+)/([\d.]+) \[")


def parse_demucs_progress(chunk: str) -> float | None:
    """Last tqdm fraction in a chunk of demucs stderr, e.g. '11.7/35.09 [00:04<…' -> 0.333."""
    found = _TQDM.findall(chunk)
    if not found:
        return None
    done, total = (float(x) for x in found[-1])
    return min(1.0, done / total) if total > 0 else None


def run_demucs(src: Path, out: Path, job: Job, on_fraction: Callable[[float], None], device: str) -> tuple[int, str]:
    """demucs in a subprocess (killable = cancelable; its memory goes away with it)."""
    cmd = [sys.executable, "-m", "demucs", "-n", mlenv.DEMUCS_MODEL, "--two-stems=vocals", "-d", device, "--float32", "-o", str(out), str(src)]
    env = {**os.environ, **mlenv.env()}
    proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, env=env)
    tail: list[str] = []

    def pump() -> None:
        assert proc.stderr is not None
        while chunk := os.read(proc.stderr.fileno(), 4096):
            text = chunk.decode("utf-8", "replace")
            tail.append(text)
            del tail[:-40]
            f = parse_demucs_progress(text)
            if f is not None:
                on_fraction(f)

    reader = threading.Thread(target=pump, daemon=True)
    reader.start()
    try:
        while proc.poll() is None:
            if job.cancel_event.is_set():
                proc.kill()
                proc.wait()
                raise DownloadCancelled("cancelled")
            time.sleep(0.2)
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        reader.join(timeout=2)
    return proc.returncode, "".join(tail)[-2000:]


def to_wav48(src: Path, dst: str) -> None:
    ffmpeg = tool_paths().ffmpeg or "ffmpeg"
    subprocess.run([ffmpeg, "-v", "error", "-nostdin", "-y", "-i", str(src), "-ar", "48000", "-c:a", "pcm_s24le", dst], check=True, timeout=1800)


def run_stems(job: Job, url: SupportedUrl, dest: str, clip: ClipRange | None, registry: JobRegistry, settings: dict[str, Any]) -> None:
    if not registry.start(job):
        return
    work = paths.tmp_dir() / job.id
    try:
        if not mlenv.demucs_model_ready():
            raise RuntimeError("The stem model isn't installed. Run ./install.sh (it downloads htdemucs once, ~80 MB).")
        spec = audio_spec(url, clip, normalize=False)
        fetched = fetch_media(job, spec, str(work / "raw"), registry, span=(0.0, 20.0), suffix=clip_suffix(clip) if clip else "")
        meta = Meta(fetched.title, fetched.uploader, fetched.video_id)
        stem = Path(fetched.files[0]).stem
        src = work / "sep" / "input.wav"
        src.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(fetched.files[0], src)

        out = work / "sep" / "out"
        code, err = 1, ""
        for device in (("cpu",) if os.name == "nt" else ("mps", "cpu")):
            code, err = run_demucs(src, out, job, _span(registry, job, f"Splitting stems ({device.upper()})", 20.0, 92.0), device)
            if code == 0:
                break
            log.warning("demucs on %s failed (%s): %s", device, code, err[-500:])
        if code != 0:
            raise RuntimeError(f"demucs failed: {err.strip().splitlines()[-1] if err.strip() else code}")
        sep = out / mlenv.DEMUCS_MODEL / "input"
        registry.progress(job, "Saving stems", 94.0, None, force=True)
        files = []
        for name, label in (("vocals", "vocals"), ("no_vocals", "instrumental")):
            target = unique_path(dest, f"{stem} ({label})", "wav")
            to_wav48(sep / f"{name}.wav", target)
            files.append(target)
        _record(job, "stems", url, meta, files, settings, analysis_cache.load(url))
        registry.finish(job, files)
        mac.notify("GRABBR", f"Stems ready: {os.path.basename(files[0])}")
    except BaseException as exc:  # noqa: BLE001
        fail_or_cancel(job, registry, exc)
        if not isinstance(exc, Exception):
            raise
    finally:
        shutil.rmtree(work, ignore_errors=True)


# ---------------------------------------------------------------- edit pack

def pack_folder(dest: str, title: str) -> Path:
    name = truncate_utf8(sanitize_component(title) or "Untitled", 180) + " — Edit Pack"
    folder = Path(dest) / name
    n = 2
    while folder.exists():
        folder = Path(dest) / f"{name} ({n})"
        n += 1
    return folder


def run_edit_pack(
    job: Job, url: SupportedUrl, dest: str, clip: ClipRange | None, quality: VideoQuality, fmt: VideoFormat,
    normalize: bool, density: Density, with_cuts: bool, registry: JobRegistry, settings: dict[str, Any],
) -> None:
    """Clip (video) + WAV (−14 LUFS, 48 kHz) + AE markers in `<dest>/<title> — Edit Pack/`."""
    if not registry.start(job):
        return
    folder: Path | None = None
    done = False
    try:
        meta = read_meta(job, url, registry)
        folder = pack_folder(dest, meta.title)
        folder.mkdir(parents=True)
        video = fetch_media(job, video_spec(url, clip, quality, fmt), str(folder), registry, span=(2.0, 45.0))
        _check(job)
        _, audio_files = grab(job, audio_spec(url, clip, normalize=normalize), str(folder), registry, span=(45.0, 70.0))
        _check(job)
        registry.progress(job, "Finding beats", 72.0, None, force=True)
        beats = beat_tracker.track(beat_tracker.decode(Path(audio_files[0])))
        cuts: list[float] = []
        if with_cuts:
            try:
                cuts = scene_cuts(Path(video.files[0]), job.cancel_event, _span(registry, job, "Finding scene cuts", 78.0, 96.0))
            except ScenesCancelled as exc:
                raise DownloadCancelled("cancelled") from exc
        registry.progress(job, "Writing markers", 97.0, None, force=True)
        analysis = _song_analysis(url)
        base = Path(video.files[0]).stem
        payload = marker_payload(beats=beats, cuts=cuts, analysis=analysis, density=density, url=url, meta=meta, clip=clip, footage=Path(video.files[0]).name)
        marker_files = write_markers(str(folder), base, payload)
        files = [video.files[0], audio_files[0], *marker_files]
        inbox.add_entry(marker_files, kind="edit_pack", title=meta.title, url=url.canonical, media=files[:2], bpm=payload["bpm"], key=payload["key"], range_=_range_dict(clip))
        registry.update_meta(job, detail=f"{job.detail} · {len(beats['beats'])} beats · {len(cuts)} cuts")
        _record(job, "pack", url, meta, files, settings, analysis)
        registry.finish(job, files)
        done = True
        mac.notify("GRABBR", f"Edit Pack ready: {folder.name}")
    except BaseException as exc:  # noqa: BLE001
        fail_or_cancel(job, registry, exc)
        if not isinstance(exc, Exception):
            raise
    finally:
        shutil.rmtree(paths.tmp_dir() / job.id, ignore_errors=True)
        if folder is not None and not done:
            shutil.rmtree(folder, ignore_errors=True)  # we created it this run; don't leave half a pack


# ---------------------------------------------------------------- upscale

def run_upscale(job: Job, spec: ToolSpec, dest: str, registry: JobRegistry, settings: dict[str, Any]) -> None:
    """Grab the video (clip or whole), upscale it frame by frame, re-encode with its audio."""
    if not registry.start(job):
        return
    work = paths.tmp_dir() / job.id
    try:
        upscale.pick_engine(spec.engine, spec.model)  # fail fast, before downloading anything
        src = fetch_media(job, video_spec(spec.url, spec.clip, spec.quality, "mp4_h264"), str(work / "src"), registry, span=(0.0, 8.0),
                          suffix=clip_suffix(spec.clip) if spec.clip else "")
        meta = Meta(src.title, src.uploader, src.video_id)
        _, ext = upscale.encoder_args(spec.upscale_format, prores_hw=False)
        out_tmp = work / f"upscaled.{ext}"

        def report(stage: str, fraction: float, eta: float | None) -> None:
            registry.progress(job, stage, 8.0 + 92.0 * fraction, eta)

        try:
            notes = upscale.upscale_video(
                Path(src.files[0]), out_tmp, scale=spec.scale, fmt=spec.upscale_format, model=spec.model,
                engine=spec.engine, work=work / "frames", cancel=job.cancel_event, report=report, topaz_model=spec.topaz_model,
            )
        except upscale.Cancelled as exc:
            raise DownloadCancelled("cancelled") from exc
        log.info("upscale %s: %s", job.id, notes)
        target = unique_path(dest, f"{Path(src.files[0]).stem} (upscaled {spec.scale}x)", ext)
        shutil.move(str(out_tmp), target)
        registry.update_meta(job, detail=f"{job.detail} · {notes['size']} · {notes['engineLabel']}")
        _record(job, "upscale", spec.url, meta, [target], settings, analysis_cache.load(spec.url))
        registry.finish(job, [target])
        mac.notify("GRABBR", f"Upscale ready: {os.path.basename(target)}")
    except BaseException as exc:  # noqa: BLE001
        fail_or_cancel(job, registry, exc)
        if not isinstance(exc, Exception):
            raise
    finally:
        shutil.rmtree(work, ignore_errors=True)
