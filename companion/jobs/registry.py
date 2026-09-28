"""Job state, persisted to ~/.grabbr/jobs.json so the panel can re-sync after a reconnect."""

from __future__ import annotations

import json
import logging
import threading
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from jsonfile import write_json_atomic
from protocol import JobKind, JobSnapshot, JobStatus

log = logging.getLogger(__name__)

KEEP_JOBS = 50
PROGRESS_INTERVAL = 0.25  # seconds between progress frames per job
ACTIVE: frozenset[JobStatus] = frozenset({"queued", "running"})

Emit = Callable[[dict[str, Any]], None]


@dataclass
class Job:
    id: str
    kind: JobKind
    title: str
    detail: str
    url: str | None
    status: JobStatus = "queued"
    stage: str = "Queued"
    percent: float | None = None
    eta: float | None = None
    paths: list[str] = field(default_factory=list)
    error: dict[str, str | None] | None = None
    created_at: float = field(default_factory=time.time)
    finished_at: float | None = None
    cancel_event: threading.Event = field(default_factory=threading.Event, repr=False)
    last_emit: float = field(default=0.0, repr=False)

    def snapshot(self) -> JobSnapshot:
        return {
            "id": self.id,
            "kind": self.kind,
            "title": self.title,
            "detail": self.detail,
            "url": self.url,
            "status": self.status,
            "stage": self.stage,
            "percent": self.percent,
            "eta": self.eta,
            "paths": list(self.paths),
            "error": self.error,  # type: ignore[typeddict-item]
            "createdAt": self.created_at,
            "finishedAt": self.finished_at,
        }

    @staticmethod
    def from_snapshot(s: dict[str, Any]) -> Job:
        job = Job(
            id=str(s["id"]),
            kind=s.get("kind", "download"),
            title=str(s.get("title", "")),
            detail=str(s.get("detail", "")),
            url=s.get("url"),
            status=s.get("status", "done"),
            stage=str(s.get("stage", "")),
            percent=s.get("percent"),
            eta=None,
            paths=[p for p in s.get("paths") or [] if isinstance(p, str)],
            error=s.get("error"),
            created_at=float(s.get("createdAt") or time.time()),
            finished_at=s.get("finishedAt"),
        )
        if job.status in ACTIVE:
            job.status = "interrupted"
            job.stage = "Interrupted"
            job.error = {"message": "The companion stopped while this job was running.", "hint": "Start it again."}
            job.finished_at = job.finished_at or time.time()
        return job


class JobRegistry:
    def __init__(self, emit: Emit, path: Path) -> None:
        self._emit = emit
        self._path = path
        self._lock = threading.RLock()
        self._jobs: dict[str, Job] = {}
        self._on_idle: list[Callable[[], None]] = []
        self._load()

    # --- persistence ---
    def _load(self) -> None:
        try:
            raw = json.loads(self._path.read_text("utf-8"))
        except (OSError, ValueError):
            return
        if not isinstance(raw, list):
            return
        for item in raw[:KEEP_JOBS]:
            if isinstance(item, dict) and "id" in item:
                job = Job.from_snapshot(item)
                self._jobs[job.id] = job
        self._persist()

    def _persist(self) -> None:
        with self._lock:
            snaps = [j.snapshot() for j in self._sorted()][:KEEP_JOBS]
        try:
            write_json_atomic(self._path, snaps)
        except OSError:
            log.exception("could not write jobs.json")

    def _sorted(self) -> list[Job]:
        return sorted(self._jobs.values(), key=lambda j: j.created_at, reverse=True)

    # --- queries ---
    def snapshots(self) -> list[JobSnapshot]:
        with self._lock:
            return [j.snapshot() for j in self._sorted()]

    def active_count(self) -> int:
        with self._lock:
            return sum(1 for j in self._jobs.values() if j.status in ACTIVE)

    def known_paths(self) -> set[str]:
        with self._lock:
            return {p for j in self._jobs.values() if j.status == "done" for p in j.paths}

    # --- lifecycle ---
    def create(self, kind: JobKind, title: str, detail: str, url: str | None) -> Job:
        job = Job(id=uuid.uuid4().hex[:12], kind=kind, title=title, detail=detail, url=url)
        with self._lock:
            self._jobs[job.id] = job
            # drop the oldest finished jobs beyond the cap
            finished = [j for j in self._sorted() if j.status not in ACTIVE]
            for old in finished[KEEP_JOBS:]:
                del self._jobs[old.id]
        self._persist()
        self._emit({"type": "job", "job": job.snapshot()})
        return job

    def update_meta(self, job: Job, *, title: str | None = None, detail: str | None = None) -> None:
        with self._lock:
            if title:
                job.title = title
            if detail:
                job.detail = detail
        self._emit({"type": "job", "job": job.snapshot()})

    def progress(self, job: Job, stage: str, percent: float | None, eta: float | None, *, force: bool = False) -> None:
        now = time.monotonic()
        with self._lock:
            if job.status != "running":
                return
            stage_changed = stage != job.stage
            job.stage = stage
            job.percent = None if percent is None else max(0.0, min(100.0, round(percent, 1)))
            job.eta = eta
            if not (force or stage_changed) and now - job.last_emit < PROGRESS_INTERVAL:
                return
            job.last_emit = now
        self._emit({"type": "progress", "jobId": job.id, "stage": stage, "percent": job.percent, "eta": eta})

    def finish(self, job: Job, paths: list[str]) -> None:
        with self._lock:
            job.status, job.stage, job.percent, job.eta = "done", "Done", 100.0, None
            job.paths = paths
            job.finished_at = time.time()
        self._persist()
        self._emit({"type": "done", "jobId": job.id, "paths": paths})
        self._check_idle()

    def fail(self, job: Job, message: str, hint: str | None) -> None:
        with self._lock:
            job.status, job.stage, job.eta = "error", "Failed", None
            job.error = {"message": message, "hint": hint}
            job.finished_at = time.time()
        self._persist()
        self._emit({"type": "error", "jobId": job.id, "message": message, "hint": hint})
        self._check_idle()

    def mark_cancelled(self, job: Job) -> None:
        with self._lock:
            job.status, job.stage, job.eta = "cancelled", "Cancelled", None
            job.finished_at = time.time()
        self._persist()
        self._emit({"type": "cancelled", "jobId": job.id})
        self._check_idle()

    def start(self, job: Job) -> bool:
        """Move queued -> running. False if the job was cancelled while it waited."""
        with self._lock:
            if job.status != "queued" or job.cancel_event.is_set():
                return False
            job.status = "running"
        return True

    def cancel(self, job_id: str) -> bool:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job or job.status not in ACTIVE:
                return False
            job.cancel_event.set()
            was_queued = job.status == "queued"
            if was_queued:
                job.status = "cancelled"  # the worker's start() will now refuse it
        if was_queued:
            self.mark_cancelled(job)
        return True

    def cancel_all(self) -> None:
        with self._lock:
            for job in self._jobs.values():
                if job.status in ACTIVE:
                    job.cancel_event.set()

    def clear_finished(self) -> None:
        with self._lock:
            for job in [j for j in self._jobs.values() if j.status not in ACTIVE]:
                del self._jobs[job.id]
        self._persist()

    # --- idle callbacks (used to restart after a yt-dlp update) ---
    def when_idle(self, fn: Callable[[], None]) -> None:
        with self._lock:
            self._on_idle.append(fn)
        self._check_idle()

    def _check_idle(self) -> None:
        with self._lock:
            if self.active_count() or not self._on_idle:
                return
            callbacks, self._on_idle = self._on_idle, []
        for fn in callbacks:
            fn()
