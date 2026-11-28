"""GRABBR native messaging host.

Chrome starts this through grabbr-host.sh when the extension's background
worker calls connectNative('fun.staraep.grabbr'). It lives until the port
closes (stdin EOF).

stdout is the protocol channel. Nothing else may ever be written to it:
sys.stdout is pointed at stderr before anything else is imported, and all
logging goes to ~/.grabbr/logs/host.log.
"""

from __future__ import annotations

import os
import sys

if sys.platform == "win32":
    import msvcrt

    msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)
    msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)

_PROTO_IN = sys.stdin.buffer
_PROTO_OUT = sys.stdout.buffer
sys.stdout = sys.stderr  # a stray print() can no longer corrupt the protocol

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import logging  # noqa: E402
import threading  # noqa: E402
from collections.abc import Callable  # noqa: E402
from concurrent.futures import ThreadPoolExecutor  # noqa: E402
from logging.handlers import RotatingFileHandler  # noqa: E402
from pathlib import Path  # noqa: E402
from typing import Any, Literal  # noqa: E402

import folders  # noqa: E402
import library  # noqa: E402
import mac  # noqa: E402
import mlenv  # noqa: E402
import paths  # noqa: E402
from jobs.errors import hint_for  # noqa: E402
from jobs.registry import JobRegistry  # noqa: E402
from protocol import HOST_VERSION, PROTOCOL_VERSION, encode_frame, read_frame, result_err, result_ok  # noqa: E402
from security import UrlNotAllowed  # noqa: E402
from ytlog import clean_message  # noqa: E402

log = logging.getLogger("grabbr")

MAX_PARALLEL_JOBS = 2
_EXPECTED_ERRORS = (UrlNotAllowed, folders.DestNotAllowed, ValueError)


def _setup_logging() -> None:
    paths.ensure_dirs()
    handler = RotatingFileHandler(paths.logs_dir() / "host.log", maxBytes=2_000_000, backupCount=3, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(threadName)s %(name)s: %(message)s"))
    root = logging.getLogger()
    root.addHandler(handler)
    root.setLevel(logging.INFO)


class Host:
    def __init__(self) -> None:
        self._wlock = threading.Lock()
        self._closed = threading.Event()
        self.registry = JobRegistry(self.send, paths.jobs_file())
        self.requests = ThreadPoolExecutor(max_workers=4, thread_name_prefix="req")
        self.jobs = ThreadPoolExecutor(max_workers=MAX_PARALLEL_JOBS, thread_name_prefix="job")
        # CPU-heavy analysis gets one worker of its own so it never starves probes
        self.analysis = ThreadPoolExecutor(max_workers=1, thread_name_prefix="analysis")
        self._handlers: dict[str, Callable[[dict[str, Any]], Any]] = {
            "hello": self.on_hello,
            "probe": self.on_probe,
            "pick_folder": self.on_pick_folder,
            "download": self.on_download,
            "cancel": self.on_cancel,
            "reveal": self.on_reveal,
            "open_logs": self.on_open_logs,
            "update_ytdlp": self.on_update_ytdlp,
            "clear_jobs": self.on_clear_jobs,
            "notify": self.on_notify,
            "waveform": self.on_waveform,
            "library_query": self.on_library_query,
            "library_delete": self.on_library_delete,
            "analyze": self.on_analyze,
            "stems": self.on_stems,
            "markers": self.on_markers,
            "edit_pack": self.on_edit_pack,
            "upscale": self.on_upscale,
            "get_settings": self.on_get_settings,
            "set_settings": self.on_set_settings,
        }
        # handlers that may block (network, dialogs) run on the request pool
        self._slow = {"hello", "probe", "pick_folder", "reveal", "open_logs", "notify", "waveform", "library_query", "library_delete", "get_settings", "set_settings"}

    # --- wire ---
    def send(self, msg: dict[str, Any]) -> None:
        try:
            frame = encode_frame(msg)
        except ValueError:
            log.exception("dropping oversized message of type %s", msg.get("type"))
            return
        with self._wlock:
            if self._closed.is_set():
                return
            try:
                _PROTO_OUT.write(frame)
                _PROTO_OUT.flush()
            except (BrokenPipeError, OSError):
                self._closed.set()

    def dispatch(self, msg: dict[str, Any]) -> None:
        req_id = msg.get("id") if isinstance(msg.get("id"), str) else None
        kind = msg.get("type")
        handler = self._handlers.get(kind) if isinstance(kind, str) else None
        if handler is None or req_id is None:
            self.send(result_err(req_id, f"Unknown request type {kind!r}"))
            return

        def run() -> None:
            try:
                self.send(result_ok(req_id, handler(msg)))
            except _EXPECTED_ERRORS as exc:
                self.send(result_err(req_id, str(exc), hint_for(str(exc))))
            except Exception as exc:  # noqa: BLE001
                log.exception("request %s failed", kind)
                text = clean_message(str(exc)) or exc.__class__.__name__
                self.send(result_err(req_id, text, hint_for(text)))

        if kind == "analyze":
            self.analysis.submit(run)
        elif kind in self._slow:
            self.requests.submit(run)
        else:
            run()

    # --- handlers ---
    def on_hello(self, _msg: dict[str, Any]) -> dict[str, Any]:
        from media.tools import capabilities

        return {
            "hostVersion": HOST_VERSION,
            "protocol": PROTOCOL_VERSION,
            "capabilities": capabilities(),
            "recents": folders.recents(),
            "jobs": self.registry.snapshots(),
            "logsDir": str(paths.logs_dir()),
        }

    def on_get_settings(self, _msg: dict[str, Any]) -> dict[str, Any]:
        import usersettings

        return {"settings": usersettings.load(), "chromeProfiles": usersettings.chrome_profiles(), "chromeProfilesProblem": usersettings.chrome_profiles_problem()}

    def on_set_settings(self, msg: dict[str, Any]) -> dict[str, Any]:
        import usersettings

        saved = usersettings.update(msg)  # ValueError -> a plain error reply
        return {"settings": saved, "chromeProfiles": usersettings.chrome_profiles(), "chromeProfilesProblem": usersettings.chrome_profiles_problem()}

    def on_probe(self, msg: dict[str, Any]) -> dict[str, Any]:
        from media.probe import probe

        return probe(msg.get("url"))

    def on_pick_folder(self, _msg: dict[str, Any]) -> dict[str, Any]:
        picked = mac.pick_folder()
        if picked.error:
            raise RuntimeError(f"Folder picker failed: {picked.error}")
        if picked.path is None:
            return {"path": None, "recents": folders.recents()}
        folders.remember(picked.path)
        return {"path": folders.normalize_folder(picked.path), "recents": folders.recents()}

    def on_download(self, msg: dict[str, Any]) -> dict[str, Any]:
        from jobs.download import run_download
        from media.formats import parse_download_request

        spec = parse_download_request(msg)
        dest = folders.require_allowed_dest(msg.get("dest"))
        folders.remember(dest)
        hint_title = msg.get("title") if isinstance(msg.get("title"), str) else None
        job = self.registry.create("download", (hint_title or spec.url.canonical)[:300], spec.describe(), spec.url.canonical)
        self.jobs.submit(run_download, job, spec, dest, self.registry, msg)
        return {"jobId": job.id, "recents": folders.recents()}

    def _tool_job(self, kind: Literal["stems", "markers", "edit_pack", "upscale"], msg: dict[str, Any]) -> dict[str, Any]:
        from jobs import tools
        from jobs.toolspec import parse_tool_request

        spec = parse_tool_request(msg)
        dest = folders.require_allowed_dest(msg.get("dest"))
        folders.remember(dest)
        hint_title = msg.get("title") if isinstance(msg.get("title"), str) else None
        job = self.registry.create(kind, (hint_title or spec.url.canonical)[:300], spec.describe(kind), spec.url.canonical)
        settings = {"tool": kind, **spec.settings()}
        if kind == "stems":
            self.jobs.submit(tools.run_stems, job, spec.url, dest, spec.clip, self.registry, settings)
        elif kind == "upscale":
            self.jobs.submit(tools.run_upscale, job, spec, dest, self.registry, settings)
        elif kind == "markers":
            self.jobs.submit(tools.run_markers, job, spec.url, dest, spec.clip, spec.density, spec.scene_cuts, self.registry, settings)
        else:
            self.jobs.submit(
                tools.run_edit_pack, job, spec.url, dest, spec.clip, spec.quality, spec.video_format,
                spec.normalize, spec.density, spec.scene_cuts, self.registry, settings,
            )
        return {"jobId": job.id, "recents": folders.recents()}

    def on_stems(self, msg: dict[str, Any]) -> dict[str, Any]:
        return self._tool_job("stems", msg)

    def on_markers(self, msg: dict[str, Any]) -> dict[str, Any]:
        return self._tool_job("markers", msg)

    def on_edit_pack(self, msg: dict[str, Any]) -> dict[str, Any]:
        return self._tool_job("edit_pack", msg)

    def on_upscale(self, msg: dict[str, Any]) -> dict[str, Any]:
        return self._tool_job("upscale", msg)

    def on_cancel(self, msg: dict[str, Any]) -> dict[str, Any]:
        job_id = msg.get("jobId")
        return {"cancelled": isinstance(job_id, str) and self.registry.cancel(job_id)}

    def on_reveal(self, msg: dict[str, Any]) -> dict[str, Any]:
        path = msg.get("path")
        if not isinstance(path, str) or not (path in self.registry.known_paths() or library.knows_path(path)):
            raise ValueError("GRABBR can only reveal files it created.")
        if not Path(path).exists():
            raise ValueError("That file was moved or deleted.")
        mac.reveal(path)
        return {}

    def on_waveform(self, msg: dict[str, Any]) -> dict[str, Any]:
        from media.preview import waveform
        from security import require_supported_url

        return waveform(require_supported_url(msg.get("url")))

    def on_analyze(self, msg: dict[str, Any]) -> dict[str, Any]:
        from analysis.cache import analyze
        from security import require_supported_url

        return analyze(require_supported_url(msg.get("url")))

    def on_library_query(self, msg: dict[str, Any]) -> dict[str, Any]:
        q = msg.get("q") if isinstance(msg.get("q"), str) else ""
        filt = msg.get("filter") if isinstance(msg.get("filter"), str) else "all"
        offset = msg.get("offset") if isinstance(msg.get("offset"), int) else 0
        return library.query(q[:200], filt, offset)

    def on_library_delete(self, msg: dict[str, Any]) -> dict[str, Any]:
        item_id = msg.get("itemId")
        if not isinstance(item_id, int):
            raise ValueError("itemId must be a number")
        library.delete(item_id)
        return {}

    def on_open_logs(self, _msg: dict[str, Any]) -> dict[str, Any]:
        mac.open_folder(str(paths.logs_dir()))
        return {}

    def on_update_ytdlp(self, _msg: dict[str, Any]) -> dict[str, Any]:
        from jobs.update import run_update
        from media.tools import ytdlp_version

        job = self.registry.create("update_ytdlp", "Update yt-dlp", f"current {ytdlp_version()}", None)
        self.jobs.submit(run_update, job, self.registry, self._restart_after_update)
        return {"jobId": job.id}

    def on_clear_jobs(self, _msg: dict[str, Any]) -> dict[str, Any]:
        self.registry.clear_finished()
        return {"jobs": self.registry.snapshots()}

    def on_notify(self, msg: dict[str, Any]) -> dict[str, Any]:
        title, message = msg.get("title"), msg.get("message")
        if not isinstance(title, str) or not isinstance(message, str):
            raise ValueError("notify needs a title and a message")
        mac.notify(title[:80], message[:240])
        return {}

    # --- lifecycle ---
    def _restart_after_update(self, version: str) -> None:
        """New yt-dlp code only loads in a fresh process: exit once idle, the extension reconnects."""

        def restart() -> None:
            log.info("restarting to load yt-dlp %s", version)
            self.send({"type": "notice", "code": "restarting", "message": f"yt-dlp {version} installed. Restarting the companion."})
            os._exit(0)

        self.registry.when_idle(restart)

    def serve(self) -> None:
        log.info("host %s start pid=%s origin=%s", HOST_VERSION, os.getpid(), sys.argv[1:2])
        try:
            while (msg := read_frame(_PROTO_IN)) is not None:
                self.dispatch(msg)
        except Exception:  # noqa: BLE001 - a broken frame means the pipe is unusable
            log.exception("protocol read failed")
        log.info("stdin closed; cancelling %d active job(s)", self.registry.active_count())
        self._closed.set()
        self.registry.cancel_all()
        self.jobs.shutdown(wait=False, cancel_futures=True)
        self.requests.shutdown(wait=False, cancel_futures=True)
        self.analysis.shutdown(wait=False, cancel_futures=True)
        # give workers a moment to delete temp files, then leave
        deadline = threading.Timer(8.0, lambda: os._exit(0))
        deadline.daemon = True
        deadline.start()
        for t in threading.enumerate():
            if t.name.startswith("job") and t is not threading.current_thread():
                t.join(timeout=8.0)
        os._exit(0)


def main() -> None:
    _setup_logging()
    mlenv.configure()
    if sys.platform == "win32":
        # OpenBLAS/libgfortran DLL initialization can inspect stdin and deadlock
        # when another thread is already reading the native-messaging pipe.
        # Load numerical runtimes before starting the read loop (numpy#24290).
        import importlib
        for module in ("numpy", "scipy.linalg", "torch", "cv2", "soundfile", "pedalboard"):
            try:
                importlib.import_module(module)
            except ImportError:
                log.warning("optional runtime %s is unavailable", module, exc_info=True)
    Host().serve()


if __name__ == "__main__":
    main()
