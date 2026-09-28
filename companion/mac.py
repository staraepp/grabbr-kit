"""macOS glue: folder picker, Reveal in Finder, notifications, open folder.

Every call uses an argv list (never a shell). User-provided text reaches
AppleScript through `on run argv`, so quotes can't break out of the script.
"""

from __future__ import annotations

import logging
import subprocess
from dataclasses import dataclass

log = logging.getLogger(__name__)

_PICK_SCRIPT = [
    "on run argv",
    "activate",
    'set f to choose folder with prompt "Save GRABBR files to"',
    "return POSIX path of f",
    "end run",
]


@dataclass(frozen=True)
class PickResult:
    path: str | None  # None = user cancelled
    error: str | None = None


def parse_choose_folder(returncode: int, stdout: str, stderr: str) -> PickResult:
    """Interpret osascript's output. Cancel is error -128, not a failure."""
    if returncode == 0:
        out = stdout.strip()
        if out.startswith("/"):
            return PickResult(out)
        return PickResult(None, f"Unexpected picker output: {out!r}")
    if "-128" in stderr:
        return PickResult(None)
    return PickResult(None, stderr.strip() or f"osascript exited with {returncode}")


def _osascript(lines: list[str], *argv: str, timeout: float) -> subprocess.CompletedProcess[str]:
    cmd = ["/usr/bin/osascript"]
    for line in lines:
        cmd += ["-e", line]
    cmd += list(argv)
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, check=False)


def pick_folder() -> PickResult:
    try:
        proc = _osascript(_PICK_SCRIPT, timeout=600)
    except subprocess.TimeoutExpired:
        return PickResult(None)
    return parse_choose_folder(proc.returncode, proc.stdout, proc.stderr)


def reveal(path: str) -> None:
    subprocess.run(["/usr/bin/open", "-R", path], check=True, timeout=10, capture_output=True)


def open_folder(path: str) -> None:
    subprocess.run(["/usr/bin/open", path], check=True, timeout=10, capture_output=True)


def notify(title: str, message: str) -> None:
    try:
        _osascript(
            ["on run argv", "display notification (item 2 of argv) with title (item 1 of argv)", "end run"],
            title,
            message,
            timeout=10,
        )
    except Exception:  # notifications are best-effort
        log.warning("notification failed", exc_info=True)
