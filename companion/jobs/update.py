"""`pip install -U yt-dlp` inside the companion's venv, as a cancelable job."""

from __future__ import annotations

import logging
import subprocess
import sys
import time
from collections.abc import Callable

from jobs.registry import Job, JobRegistry
from media.tools import ytdlp_version

log = logging.getLogger(__name__)

PACKAGE = "yt-dlp[default,curl-cffi]"


def _installed_version() -> str | None:
    proc = subprocess.run(
        [sys.executable, "-c", "from yt_dlp.version import __version__ as v; print(v)"],
        capture_output=True, text=True, timeout=60, check=False,
    )
    return proc.stdout.strip() or None


def run_update(job: Job, registry: JobRegistry, on_updated: Callable[[str], None]) -> None:
    if not registry.start(job):
        return
    before = ytdlp_version()
    registry.progress(job, "Updating yt-dlp", None, None, force=True)
    cmd = [sys.executable, "-m", "pip", "install", "--disable-pip-version-check", "-U", PACKAGE]
    tail: list[str] = []
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        assert proc.stdout is not None
        while proc.poll() is None:
            if job.cancel_event.is_set():
                proc.terminate()
                proc.wait(timeout=10)
                registry.mark_cancelled(job)
                return
            line = proc.stdout.readline()
            if line:
                tail = [*tail[-19:], line.rstrip()]
                log.info("pip: %s", line.rstrip())
            else:
                time.sleep(0.1)
        tail += [ln.rstrip() for ln in proc.stdout.read().splitlines()][-20:]
        if proc.returncode != 0:
            registry.fail(job, "pip couldn't update yt-dlp.", tail[-1] if tail else None)
            return
        after = _installed_version() or before
        registry.update_meta(job, detail=f"{before} → {after}" if after != before else f"{after} (already latest)")
        registry.finish(job, [])
        if after != before:
            on_updated(after)
    except Exception as exc:  # noqa: BLE001
        log.exception("update failed")
        registry.fail(job, str(exc), None)
