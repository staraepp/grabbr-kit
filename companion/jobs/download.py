"""Download job: yt-dlp as a library, with progress, cancel and temp cleanup."""

from __future__ import annotations

import logging
import math
import os
import shutil
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yt_dlp
from yt_dlp.postprocessor.common import PostProcessor
from yt_dlp.utils import DownloadCancelled

import library
import mac
import paths
from analysis import cache as analysis_cache
from jobs.errors import hint_for
from jobs.registry import Job, JobRegistry
from media import ffprobe, thumbs
from media.audiochain import Cancelled, process_audio
from media.formats import DownloadSpec, download_options
from media.naming import build_basename
from media.probe import pick_thumbnail
from media.ranges import clip_suffix, within_one_frame
from media.tools import tool_paths
import ytdl
from ytlog import YtLogger, clean_message

log = logging.getLogger(__name__)

RETRIES_ON_403 = 1

_SUB_EXTS = (".vtt", ".srt", ".ttml", ".srv1", ".srv2", ".srv3", ".json3", ".ass", ".lrc")
_PP_STAGES = {
    "Merger": "Merging",
    "ExtractAudio": "Converting audio",
    "EmbedSubtitle": "Embedding subtitles",
    "SubtitlesConvertor": "Converting subtitles",
    "MoveFiles": "Saving",
    "FixupM3u8": "Fixing container",
    "FixupM4a": "Fixing container",
    "FixupDuplicateMoov": "Fixing container",
    "FixupTimestamp": "Fixing container",
}


def youtube_wait(job: Job, registry: JobRegistry) -> Callable[[float], None]:
    """Shows the YouTube cooldown on the job and lets Cancel interrupt it."""

    def waiting(left: float) -> None:
        if job.cancel_event.is_set():
            raise DownloadCancelled("cancelled")
        registry.progress(job, f"YouTube cooldown · {math.ceil(left)} s", None, None)

    return waiting


class ProgressTracker:
    """Folds yt-dlp's per-file hooks into one overall percentage.

    A video grab is usually two files (video + audio, merged afterwards), so each
    file counts for 1/expected of the bar. Subtitle files don't count.
    """

    def __init__(self, job: Job, registry: JobRegistry, mode: str, span: tuple[float, float] = (0.0, 100.0)) -> None:
        self.job = job
        self.registry = registry
        self.mode = mode
        self.span = span
        self.expected = 1
        self.done_files: set[str] = set()
        self.current = 0.0
        self.last_percent = 0.0

    def check_cancel(self) -> None:
        if self.job.cancel_event.is_set():
            raise DownloadCancelled("cancelled")

    def reset(self) -> None:
        self.done_files.clear()
        self.current = 0.0
        self.last_percent = 0.0

    def overall(self) -> float:
        done = min(len(self.done_files), self.expected)
        lo, hi = self.span
        return lo + (hi - lo) * min(1.0, (done + self.current) / max(self.expected, 1))

    def on_download(self, d: dict[str, Any]) -> None:
        self.check_cancel()
        name = str(d.get("filename") or "")
        if name.endswith(_SUB_EXTS):
            self.registry.progress(self.job, "Downloading subtitles", self.last_percent, None)
            return
        status = d.get("status")
        info = d.get("info_dict") or {}
        is_audio = info.get("vcodec") == "none"
        stage = "Downloading audio" if is_audio and self.mode == "video" else "Downloading"
        if status == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate")
            got = d.get("downloaded_bytes") or 0
            if total:
                self.current = min(1.0, got / total)
            elif d.get("fragment_count"):
                self.current = min(1.0, (d.get("fragment_index") or 0) / d["fragment_count"])
            self.last_percent = self.overall()
            eta = d.get("eta")
            self.registry.progress(self.job, stage, self.last_percent, float(eta) if isinstance(eta, (int, float)) else None)
        elif status == "finished":
            self.done_files.add(name)
            self.current = 0.0
            self.last_percent = self.overall()
            self.registry.progress(self.job, stage, self.last_percent, None, force=True)

    def on_postprocess(self, d: dict[str, Any]) -> None:
        self.check_cancel()
        if d.get("status") == "started":
            name = str(d.get("postprocessor") or "")
            stage = _PP_STAGES.get(name, name or "Processing")
            self.registry.progress(self.job, stage, self.last_percent, None, force=True)


class _CountFiles(PostProcessor):  # type: ignore[misc]
    """Runs just before download, when yt-dlp knows how many files it will fetch."""

    def __init__(self, tracker: ProgressTracker) -> None:
        super().__init__(None)
        self._tracker = tracker

    def run(self, info: dict[str, Any]) -> tuple[list[str], dict[str, Any]]:
        self._tracker.expected = max(1, len(info.get("requested_formats") or []) or 1)
        return [], info


def collect_paths(info: dict[str, Any], dest: str) -> list[str]:
    """Final files inside `dest` (media first, then subtitles)."""
    root = os.path.realpath(dest)
    found: list[str] = []

    def add(candidate: object) -> None:
        if not isinstance(candidate, str):
            return
        real = os.path.realpath(candidate)
        if os.path.dirname(real) == root and os.path.isfile(real) and real not in found:
            found.append(real)

    for item in info.get("requested_downloads") or []:
        add(item.get("filepath"))
    for sub in (info.get("requested_subtitles") or {}).values():
        fp = sub.get("filepath")
        if isinstance(fp, str):
            # yt-dlp reports the temp-dir path; MoveFiles put it next to the media
            add(os.path.join(root, os.path.basename(fp)))
    return found


@dataclass
class Fetched:
    info: dict[str, Any]
    files: list[str]
    title: str
    uploader: str | None
    video_id: str | None


def _fetch(opts: dict[str, Any], spec: DownloadSpec, job: Job, registry: JobRegistry, tracker: ProgressTracker, suffix: str) -> dict[str, Any]:
    with ytdl.session(spec.url, opts, waiting=youtube_wait(job, registry)) as ydl:
        ydl.add_post_processor(_CountFiles(tracker), when="before_dl")
        raw = ydl.extract_info(spec.url.canonical, download=False, process=False)
        if raw.get("_type") in ("url", "url_transparent") and raw.get("url"):
            raw = ydl.extract_info(raw["url"], download=False, process=False)
        if raw.get("_type") == "playlist":
            raise ValueError("That link is a playlist. Open a single video.")
        tracker.check_cancel()
        title = raw.get("title") or job.title
        registry.update_meta(job, title=title)
        name = build_basename(raw.get("uploader") or raw.get("channel") or raw.get("creator"), title, raw.get("id"), suffix)
        info = ydl.process_ie_result(raw, download=True, extra_info={"grabbr_name": name})
        thumbs.ensure(ydl, pick_thumbnail(info), spec.url.platform, spec.url.video_id)
        return info


def fetch_media(
    job: Job,
    spec: DownloadSpec,
    dest: str,
    registry: JobRegistry,
    *,
    span: tuple[float, float] = (0.0, 100.0),
    suffix: str | None = None,
) -> Fetched:
    """Download (or cut) with yt-dlp into `dest`. Progress maps onto `span` of the job's bar."""
    tmp = paths.tmp_dir() / job.id / "dl"
    tmp.mkdir(parents=True, exist_ok=True)
    tools = tool_paths()
    logger = YtLogger(job.id)
    tracker = ProgressTracker(job, registry, spec.mode, span)
    opts = download_options(spec, dest=dest, tmp=str(tmp), ffmpeg=tools.ffmpeg, deno=tools.deno)
    opts["logger"] = logger
    opts["progress_hooks"] = [tracker.on_download]
    opts["postprocessor_hooks"] = [tracker.on_postprocess]
    if suffix is None:
        suffix = clip_suffix(spec.clip) if spec.clip else ""
    try:
        for attempt in range(1, RETRIES_ON_403 + 2):
            registry.progress(job, "Reading video page", None, None, force=True)
            try:
                info = _fetch(opts, spec, job, registry, tracker, suffix)
                break
            except yt_dlp.utils.DownloadError as exc:
                # Stream URLs sometimes come back 403 (expired/SABR/PO token). A fresh
                # extraction usually gets working URLs, so retry once before failing.
                if "HTTP Error 403" not in str(exc) or attempt > RETRIES_ON_403 or job.cancel_event.is_set():
                    raise
                log.warning("job %s: 403, retrying with fresh stream URLs", job.id)
                shutil.rmtree(tmp, ignore_errors=True)
                tmp.mkdir(parents=True, exist_ok=True)
                tracker.reset()
    except yt_dlp.utils.DownloadError as exc:
        # keep the warnings: they usually explain the failure (SABR, bot check…)
        raise FetchError(clean_message(str(exc)), logger.warnings) from exc
    files = collect_paths(info, dest)
    if not files:
        raise RuntimeError("yt-dlp finished but no output file was found.")
    return Fetched(
        info=info,
        files=files,
        title=info.get("title") or job.title,
        uploader=info.get("uploader") or info.get("channel") or info.get("creator"),
        video_id=info.get("id"),
    )


class FetchError(RuntimeError):
    def __init__(self, message: str, warnings: list[str]) -> None:
        super().__init__(message)
        self.warnings = warnings


def verify_clip(path: str, spec: DownloadSpec) -> str | None:
    """Check a video clip's length is (Out - In) within one frame. Returns a warning or None."""
    if not spec.clip or spec.mode != "video":
        return None
    try:
        meta = ffprobe.probe_file(path)
    except Exception:  # noqa: BLE001
        return None
    fps = ffprobe.fps_of(ffprobe.video_stream(meta)) or 30.0
    stream = ffprobe.video_stream(meta) or {}
    try:
        actual = float(stream.get("duration") or meta["format"]["duration"])
    except (KeyError, TypeError, ValueError):
        return None
    if within_one_frame(actual, spec.clip.duration, fps):
        log.info("clip length ok: %.3fs (wanted %.3fs @ %.3f fps)", actual, spec.clip.duration, fps)
        return None
    log.warning("clip length %.3fs, wanted %.3fs (@ %.3f fps)", actual, spec.clip.duration, fps)
    return f"length is {actual:.2f}s (asked for {spec.clip.duration:.2f}s)"


def library_kind(spec: DownloadSpec) -> str:
    return "clip" if spec.clip else spec.mode


def request_settings(msg: dict[str, Any]) -> dict[str, Any]:
    """What Re-export needs to run this again (no destination, no ids)."""
    return {k: v for k, v in msg.items() if k not in ("id", "type", "dest", "title")}


def record(job: Job, spec: DownloadSpec, fetched: Fetched, files: list[str], settings: dict[str, Any], kind: str | None = None) -> None:
    try:
        library.add_item(
            job_id=job.id,
            kind=kind or library_kind(spec),  # type: ignore[arg-type]
            media=spec.mode,
            title=fetched.title,
            uploader=fetched.uploader,
            url=spec.url.canonical,
            video_id=spec.url.video_id,
            platform=spec.url.platform,
            files=files,
            detail=job.detail,
            settings=settings,
            **analysis_cache.cached_bpm_key(spec.url),
        )
    except Exception:  # noqa: BLE001 - the files exist; a library hiccup mustn't fail the job
        log.exception("library insert failed")


def fail_or_cancel(job: Job, registry: JobRegistry, exc: BaseException) -> None:
    if job.cancel_event.is_set() or isinstance(exc, DownloadCancelled):
        log.info("job %s cancelled", job.id)
        registry.mark_cancelled(job)
        return
    message = clean_message(str(exc)) or exc.__class__.__name__
    warnings = exc.warnings if isinstance(exc, FetchError) else []
    log.exception("job %s failed", job.id)
    registry.fail(job, message, hint_for(message, *warnings))


def unique_path(folder: str, stem: str, ext: str) -> str:
    """`<stem>.<ext>` in folder, or `<stem> (2).<ext>`… if that name is taken."""
    candidate = os.path.join(folder, f"{stem}.{ext}")
    n = 2
    while os.path.exists(candidate):
        candidate = os.path.join(folder, f"{stem} ({n}).{ext}")
        n += 1
    return candidate


DOWNLOAD_SHARE = 55.0  # % of the bar for the download when the audio chain runs afterwards


def process_fetched_audio(job: Job, spec: DownloadSpec, fetched: Fetched, dest: str, registry: JobRegistry, span: tuple[float, float] = (DOWNLOAD_SHARE, 100.0)) -> list[str]:
    """Run the audio tools on the raw download (in temp) and put the result in `dest`."""
    work = paths.tmp_dir() / job.id / "fx"
    src = fetched.files[0]
    stem = os.path.splitext(os.path.basename(src))[0]
    out_tmp = work / f"out.{spec.audio_format}"
    lo, hi = span

    def report(stage: str, fraction: float) -> None:
        registry.progress(job, stage, lo + (hi - lo) * fraction, None)

    try:
        process_audio(Path(src), out_tmp, spec.audio_format, spec.audio_fx, work, job.cancel_event, report)
    except Cancelled as exc:
        raise DownloadCancelled("cancelled") from exc
    final = unique_path(dest, stem, spec.audio_format)
    shutil.move(str(out_tmp), final)
    shutil.rmtree(work, ignore_errors=True)
    files = [final]
    for extra in fetched.files[1:]:  # e.g. an .srt saved next to the audio
        extra_stem, extra_ext = os.path.splitext(os.path.basename(extra))
        target = unique_path(dest, extra_stem, extra_ext.lstrip("."))
        shutil.move(extra, target)
        files.append(target)
    return files


def grab(job: Job, spec: DownloadSpec, dest: str, registry: JobRegistry, span: tuple[float, float] = (0.0, 100.0)) -> tuple[Fetched, list[str]]:
    """Download (and cut / process) one file into `dest`. Used by downloads and the Tools jobs."""
    lo, hi = span
    if spec.processed:
        mid = lo + (hi - lo) * DOWNLOAD_SHARE / 100.0
        raw_dir = paths.tmp_dir() / job.id / f"raw-{uuid.uuid4().hex[:6]}"
        raw_dir.mkdir(parents=True, exist_ok=True)
        suffix = " ".join(p for p in (clip_suffix(spec.clip) if spec.clip else "", spec.audio_fx.suffix()) if p)
        fetched = fetch_media(job, spec, str(raw_dir), registry, span=(lo, mid), suffix=suffix)
        files = process_fetched_audio(job, spec, fetched, dest, registry, span=(mid, hi))
        shutil.rmtree(raw_dir, ignore_errors=True)
        return fetched, files
    fetched = fetch_media(job, spec, dest, registry, span=span)
    warning = verify_clip(fetched.files[0], spec)
    if warning:
        registry.update_meta(job, detail=f"{job.detail} · {warning}")
    return fetched, fetched.files


def run_download(job: Job, spec: DownloadSpec, dest: str, registry: JobRegistry, msg: dict[str, Any]) -> None:
    if not registry.start(job):
        return
    log.info("job %s: %s %s -> %s", job.id, spec.url.canonical, spec.describe(), dest)
    try:
        fetched, files = grab(job, spec, dest, registry)
        record(job, spec, fetched, files, request_settings(msg))
        registry.finish(job, files)
        mac.notify("GRABBR", f"Saved {os.path.basename(files[0])}")
    except BaseException as exc:  # noqa: BLE001 - every failure must reach the panel
        fail_or_cancel(job, registry, exc)
        if not isinstance(exc, Exception):
            raise
    finally:
        shutil.rmtree(paths.tmp_dir() / job.id, ignore_errors=True)
