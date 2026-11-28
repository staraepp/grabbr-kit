"""Native messaging wire format + message shapes.

Mirror of extension/lib/protocol.ts. Keep both in sync (docs/protocol.md).

Framing (Chrome native messaging): 4-byte unsigned length in native byte order
(little-endian on Apple Silicon) followed by that many bytes of UTF-8 JSON.
Host -> extension frames are capped at 1 MB, so we only ever send paths and
small metadata, never file contents.
"""

from __future__ import annotations

import json
import struct
from typing import Any, BinaryIO, Literal, NotRequired, TypedDict

PROTOCOL_VERSION = 1
HOST_VERSION = "0.1.0"
HOST_NAME = "fun.staraep.grabbr"

MAX_TO_EXTENSION = 1024 * 1024  # Chrome's host -> extension cap
MAX_FROM_EXTENSION = 64 * 1024 * 1024  # Chrome's extension -> host cap

_HEADER = struct.Struct("=I")


class FrameTooLarge(ValueError):
    pass


def encode_frame(msg: dict[str, Any]) -> bytes:
    data = json.dumps(msg, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    if len(data) > MAX_TO_EXTENSION:
        raise FrameTooLarge(f"message is {len(data)} bytes, over the 1 MB limit")
    return _HEADER.pack(len(data)) + data


def read_frame(stream: BinaryIO) -> dict[str, Any] | None:
    """Read one message. Returns None on EOF (Chrome closed the port)."""
    head = _read_exact(stream, _HEADER.size)
    if head is None:
        return None
    (length,) = _HEADER.unpack(head)
    if length > MAX_FROM_EXTENSION:
        raise FrameTooLarge(f"incoming frame of {length} bytes")
    body = _read_exact(stream, length)
    if body is None:
        return None
    msg = json.loads(body.decode("utf-8"))
    if not isinstance(msg, dict):
        raise ValueError("frame is not a JSON object")
    return msg


def _read_exact(stream: BinaryIO, n: int) -> bytes | None:
    buf = b""
    while len(buf) < n:
        # A single raw pipe read avoids waiting for a full buffer on Windows.
        read = getattr(stream, "read1", stream.read)
        chunk = read(n - len(buf))
        if not chunk:
            return None
        buf += chunk
    return buf


# --- Shapes (documentation for the Python side; runtime validation lives in handlers) ---

JobStatus = Literal["queued", "running", "done", "error", "cancelled", "interrupted"]
JobKind = Literal["download", "update_ytdlp", "stems", "markers", "edit_pack", "upscale"]


class ErrorInfo(TypedDict):
    message: str
    hint: NotRequired[str | None]


class JobSnapshot(TypedDict):
    id: str
    kind: JobKind
    title: str
    detail: str
    url: str | None
    status: JobStatus
    stage: str
    percent: float | None
    eta: float | None
    paths: list[str]
    error: ErrorInfo | None
    createdAt: float
    finishedAt: float | None


def result_ok(req_id: str, data: Any = None) -> dict[str, Any]:
    return {"type": "result", "id": req_id, "ok": True, "data": data}


def result_err(req_id: str | None, message: str, hint: str | None = None) -> dict[str, Any]:
    return {"type": "result", "id": req_id, "ok": False, "error": {"message": message, "hint": hint}}
