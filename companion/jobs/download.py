"""Download job: yt-dlp as a library, with progress, cancel and temp cleanup."""

from __future__ import annotations

import logging
import os
import shutil
from typing import Any

import yt_dlp
from yt_dlp.postprocessor.common import PostProcessor
from yt_dlp.utils import DownloadCancelled

import mac
import paths
from jobs.errors import hint_for
from jobs.registry import Job, JobRegistry
from media.formats import DownloadSpec, download_options
from media.naming import build_basename
from media.tools import tool_paths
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


class ProgressTracker:
    """Folds yt-dlp's per-file hooks into one overall percentage.

    A video grab is usually two files (video + audio, merged afterwards), so each
    file counts for 1/expected of the bar. Subtitle files don't count.
    """

    def __init__(self, job: Job, registry: JobRegistry, mode: str) -> None:
        self.job = job
        self.registry = registry
        self.mode = mode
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
        return 100.0 * min(1.0, (done + self.current) / max(self.expected, 1))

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


def _fetch(opts: dict[str, Any], spec: DownloadSpec, job: Job, registry: JobRegistry, tracker: ProgressTracker) -> dict[str, Any]:
    with yt_dlp.YoutubeDL(opts) as ydl:
        ydl.add_post_processor(_CountFiles(tracker), when="before_dl")
        raw = ydl.extract_info(spec.url.canonical, download=False, process=False)
        if raw.get("_type") in ("url", "url_transparent") and raw.get("url"):
            raw = ydl.extract_info(raw["url"], download=False, process=False)
        if raw.get("_type") == "playlist":
            raise ValueError("That link is a playlist. Open a single video.")
        tracker.check_cancel()
        title = raw.get("title") or job.title
        registry.update_meta(job, title=title)
        name = build_basename(raw.get("uploader") or raw.get("channel") or raw.get("creator"), title, raw.get("id"))
        return ydl.process_ie_result(raw, download=True, extra_info={"grabbr_name": name})


def run_download(job: Job, spec: DownloadSpec, dest: str, registry: JobRegistry) -> None:
    if not registry.start(job):
        return
    tmp = paths.tmp_dir() / job.id
    tmp.mkdir(parents=True, exist_ok=True)
    tools = tool_paths()
    logger = YtLogger(job.id)
    tracker = ProgressTracker(job, registry, spec.mode)
    opts = download_options(spec, dest=dest, tmp=str(tmp), ffmpeg=tools.ffmpeg, deno=tools.deno)
    opts["logger"] = logger
    opts["progress_hooks"] = [tracker.on_download]
    opts["postprocessor_hooks"] = [tracker.on_postprocess]
    log.info("job %s: %s %s -> %s", job.id, spec.url.canonical, spec.describe(), dest)
    try:
        for attempt in range(1, RETRIES_ON_403 + 2):
            registry.progress(job, "Reading video page", None, None, force=True)
            try:
                info = _fetch(opts, spec, job, registry, tracker)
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
        found = collect_paths(info, dest)
        if not found:
            raise RuntimeError("yt-dlp finished but no output file was found.")
        registry.finish(job, found)
        mac.notify("GRABBR", f"Saved {os.path.basename(found[0])}")
    except BaseException as exc:  # noqa: BLE001 - every failure must reach the panel
        if job.cancel_event.is_set() or isinstance(exc, DownloadCancelled):
            log.info("job %s cancelled", job.id)
            registry.mark_cancelled(job)
        else:
            message = clean_message(str(exc)) or exc.__class__.__name__
            log.exception("job %s failed", job.id)
            registry.fail(job, message, hint_for(message, *logger.warnings))
        if not isinstance(exc, Exception):
            raise
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
