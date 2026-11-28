#!/usr/bin/env python3
"""Talk to the installed native host exactly like Chrome does (framed stdio).

Examples:
  scripts/drive_host.py hello
  scripts/drive_host.py probe https://youtu.be/jNQXAC9IVRw
  scripts/drive_host.py download https://youtu.be/jNQXAC9IVRw --dest ~/Movies/test --mode audio --audio wav
  scripts/drive_host.py download URL --dest DIR --cancel-after 1.5
  scripts/drive_host.py download URL --dest DIR --mode audio --speed 0.85 --reverb 0.35 --fade-out 1
  scripts/drive_host.py analyze URL
  scripts/drive_host.py stems URL --dest DIR --start 30 --end 60
  scripts/drive_host.py markers URL --dest DIR --density downbeats [--no-cuts]
  scripts/drive_host.py edit_pack URL --dest DIR --start 30 --end 45 --quality 720

`--dest` is added to the host's picked-folder allowlist first (the real
extension only gets there through the macOS picker). Use GRABBR_HOME to run
against a scratch home instead of ~/.grabbr.
"""

from __future__ import annotations

import argparse
import json
import os
import struct
import subprocess
import sys
import threading
import time
from pathlib import Path

HOME = Path(os.environ.get("GRABBR_HOME", "~/.grabbr")).expanduser()
WRAPPER = HOME / "host" / ("grabbr-host.cmd" if os.name == "nt" else "grabbr-host.sh")


def send(proc: subprocess.Popen[bytes], msg: dict) -> None:
    data = json.dumps(msg).encode()
    assert proc.stdin
    proc.stdin.write(struct.pack("=I", len(data)) + data)
    proc.stdin.flush()


def read(proc: subprocess.Popen[bytes]) -> dict | None:
    assert proc.stdout
    def exact(n: int) -> bytes:
        out = bytearray()
        while len(out) < n:
            chunk = proc.stdout.read1(n - len(out))
            if not chunk:
                break
            out.extend(chunk)
        return bytes(out)
    head = exact(4)
    if len(head) < 4:
        return None
    (n,) = struct.unpack("=I", head)
    return json.loads(exact(n))


def short(msg: dict) -> str:
    text = json.dumps(msg, ensure_ascii=False)
    if "data:image" in text:
        msg = json.loads(text)
        if isinstance(msg.get("data"), dict) and msg["data"].get("thumbnail"):
            msg["data"]["thumbnail"] = msg["data"]["thumbnail"][:40] + "…"
        text = json.dumps(msg, ensure_ascii=False)
    return text if len(text) < 1600 else text[:1600] + "…"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("type")
    ap.add_argument("url", nargs="?")
    ap.add_argument("--dest")
    ap.add_argument("--mode", default="video")
    ap.add_argument("--quality", default="1080")
    ap.add_argument("--vformat", default="mp4_h264")
    ap.add_argument("--audio", default="wav")
    ap.add_argument("--subs", default="off")
    ap.add_argument("--sub-lang")
    ap.add_argument("--start", type=float)
    ap.add_argument("--end", type=float)
    ap.add_argument("--no-normalize", action="store_true")
    ap.add_argument("--no-trim", action="store_true")
    ap.add_argument("--fade-in", type=float, default=0.0)
    ap.add_argument("--fade-out", type=float, default=0.0)
    ap.add_argument("--speed", type=float, default=1.0)
    ap.add_argument("--reverb", type=float, default=0.0)
    ap.add_argument("--pitch-lock", action="store_true")
    ap.add_argument("--density", default="every")
    ap.add_argument("--no-cuts", action="store_true")
    ap.add_argument("--cancel-after", type=float)
    ap.add_argument("--timeout", type=float, default=600)
    args = ap.parse_args()

    proc = subprocess.Popen([str(WRAPPER), "chrome-extension://drive-host/"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    msg: dict = {"id": "1", "type": args.type}
    if args.url:
        msg["url"] = args.url
    if args.type in ("download", "stems", "markers", "edit_pack"):
        if not args.dest:
            ap.error("--dest is required for download")
        dest = str(Path(args.dest).expanduser().resolve())
        Path(dest).mkdir(parents=True, exist_ok=True)
        sys.path.insert(0, str(HOME / "host"))
        os.environ["GRABBR_HOME"] = str(HOME)
        import folders  # the host's own module, so the allowlist format always matches

        folders.remember(dest)
        msg.update({
            "dest": dest, "mode": args.mode, "subs": args.subs, "subLang": args.sub_lang,
            "range": {"start": args.start, "end": args.end} if args.start is not None else None,
            "video": {"quality": args.quality, "format": args.vformat}, "audio": {
                "format": args.audio, "normalize": not args.no_normalize, "trimSilence": not args.no_trim,
                "fadeIn": args.fade_in, "fadeOut": args.fade_out, "speed": args.speed, "reverb": args.reverb,
                "pitchLock": args.pitch_lock,
            },
            "density": args.density, "sceneCuts": not args.no_cuts,
        })
    send(proc, msg)

    deadline = time.time() + args.timeout
    job_id = None
    code = 1
    while time.time() < deadline:
        reply = read(proc)
        if reply is None:
            print("host closed the pipe")
            break
        print(short(reply))
        if reply.get("type") == "result":
            if not reply.get("ok"):
                break
            job_id = (reply.get("data") or {}).get("jobId") if isinstance(reply.get("data"), dict) else None
            if not job_id:
                code = 0
                break
            if args.cancel_after:
                threading.Timer(args.cancel_after, lambda: send(proc, {"id": "2", "type": "cancel", "jobId": job_id})).start()
        elif reply.get("jobId") == job_id and reply.get("type") in ("done", "error", "cancelled"):
            code = 0 if reply["type"] in ("done", "cancelled") else 1
            break
    assert proc.stdin
    proc.stdin.close()  # EOF, like Chrome closing the port
    proc.wait(timeout=15)
    return code


if __name__ == "__main__":
    sys.exit(main())
