"""Library: every finished job, in SQLite at ~/.grabbr/library.db.

Rows are small (metadata + output paths). A tiny thumbnail per video lives in
~/.grabbr/thumbs and is inlined when the panel asks for a page of results.
"""

from __future__ import annotations

import base64
import json
import sqlite3
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Literal

import paths

Kind = Literal["video", "audio", "clip", "pack", "stems", "markers", "upscale"]
Filter = Literal["all", "video", "audio", "clips", "packs"]

SCHEMA = """
CREATE TABLE IF NOT EXISTS items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id      TEXT,
  kind        TEXT NOT NULL,
  media       TEXT NOT NULL,            -- 'video' | 'audio' | 'files'
  title       TEXT NOT NULL,
  uploader    TEXT,
  url         TEXT,
  video_id    TEXT,
  platform    TEXT,
  paths       TEXT NOT NULL,            -- JSON list of absolute paths
  bpm         REAL,
  musical_key TEXT,
  detail      TEXT,
  settings    TEXT NOT NULL DEFAULT '{}',  -- the request that produced it (for Re-export)
  created_at  REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS items_created ON items(created_at DESC);
CREATE TABLE IF NOT EXISTS item_paths (
  path    TEXT NOT NULL,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS item_paths_path ON item_paths(path);
"""

_FILTERS: dict[str, str] = {
    "all": "1=1",
    "video": "kind = 'video'",
    "audio": "kind = 'audio'",
    "clips": "kind = 'clip'",
    "packs": "kind = 'pack'",
}
PAGE = 40
THUMB_INLINE_MAX = 24 * 1024

_lock = threading.Lock()


@contextmanager
def _db() -> Iterator[sqlite3.Connection]:
    db_path = paths.library_db()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with _lock:
        conn = sqlite3.connect(db_path, timeout=10)
        try:
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA foreign_keys = ON")
            conn.executescript(SCHEMA)
            yield conn
            conn.commit()
        finally:
            conn.close()


def thumb_path(platform: str | None, video_id: str | None) -> Path | None:
    if not platform or not video_id:
        return None
    safe = "".join(c for c in f"{platform}-{video_id}" if c.isalnum() or c in "-_")
    return paths.thumbs_dir() / f"{safe}.jpg"


def add_item(
    *,
    job_id: str | None,
    kind: Kind,
    media: str,
    title: str,
    uploader: str | None,
    url: str | None,
    video_id: str | None,
    platform: str | None,
    files: list[str],
    detail: str = "",
    settings: dict[str, Any] | None = None,
    bpm: float | None = None,
    musical_key: str | None = None,
) -> int:
    with _db() as conn:
        cur = conn.execute(
            """INSERT INTO items (job_id, kind, media, title, uploader, url, video_id, platform, paths,
                                  bpm, musical_key, detail, settings, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (job_id, kind, media, title, uploader, url, video_id, platform, json.dumps(files),
             bpm, musical_key, detail, json.dumps(settings or {}), time.time()),
        )
        item_id = int(cur.lastrowid or 0)
        conn.executemany("INSERT INTO item_paths (path, item_id) VALUES (?, ?)", [(p, item_id) for p in files])
    return item_id


def update_analysis(video_id: str, platform: str, bpm: float | None, musical_key: str | None) -> None:
    """Back-fill BPM/key on earlier rows for the same video once analysis finishes."""
    with _db() as conn:
        conn.execute(
            "UPDATE items SET bpm = COALESCE(bpm, ?), musical_key = COALESCE(musical_key, ?) WHERE video_id = ? AND platform = ?",
            (bpm, musical_key, video_id, platform),
        )


def _inline_thumb(platform: str | None, video_id: str | None) -> str | None:
    tp = thumb_path(platform, video_id)
    if not tp or not tp.is_file() or tp.stat().st_size > THUMB_INLINE_MAX:
        return None
    return "data:image/jpeg;base64," + base64.b64encode(tp.read_bytes()).decode("ascii")


def _row(r: sqlite3.Row) -> dict[str, Any]:
    files = json.loads(r["paths"])
    return {
        "id": r["id"],
        "jobId": r["job_id"],
        "kind": r["kind"],
        "media": r["media"],
        "title": r["title"],
        "uploader": r["uploader"],
        "url": r["url"],
        "videoId": r["video_id"],
        "platform": r["platform"],
        "paths": files,
        "exists": [Path(p).exists() for p in files],
        "bpm": r["bpm"],
        "key": r["musical_key"],
        "detail": r["detail"],
        "settings": json.loads(r["settings"] or "{}"),
        "createdAt": r["created_at"],
        "thumbnail": _inline_thumb(r["platform"], r["video_id"]),
    }


def build_where(q: str, filt: str) -> tuple[str, list[Any]]:
    """Search matches title/creator substrings; a number also matches BPM (±2)."""
    clauses = [_FILTERS.get(filt, "1=1")]
    args: list[Any] = []
    for term in q.split()[:6]:
        like = f"%{term.replace('%', '').replace('_', '')}%"
        sub = "(title LIKE ? OR uploader LIKE ? OR musical_key LIKE ?"
        args += [like, like, like]
        try:
            bpm = float(term.lower().removesuffix("bpm"))
        except ValueError:
            pass
        else:
            sub += " OR (bpm BETWEEN ? AND ?)"
            args += [bpm - 2, bpm + 2]
        clauses.append(sub + ")")
    return " AND ".join(clauses), args


def query(q: str = "", filt: str = "all", offset: int = 0) -> dict[str, Any]:
    where, args = build_where(q.strip(), filt)
    with _db() as conn:
        total = conn.execute(f"SELECT COUNT(*) FROM items WHERE {where}", args).fetchone()[0]
        rows = conn.execute(
            f"SELECT * FROM items WHERE {where} ORDER BY created_at DESC LIMIT ? OFFSET ?",
            [*args, PAGE, max(0, offset)],
        ).fetchall()
    return {"items": [_row(r) for r in rows], "total": total, "offset": offset}


def get(item_id: int) -> dict[str, Any] | None:
    with _db() as conn:
        r = conn.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
    return _row(r) if r else None


def knows_path(path: str) -> bool:
    with _db() as conn:
        return conn.execute("SELECT 1 FROM item_paths WHERE path = ? LIMIT 1", (path,)).fetchone() is not None


def delete(item_id: int) -> None:
    """Forget a row (files on disk are never touched)."""
    with _db() as conn:
        conn.execute("DELETE FROM items WHERE id = ?", (item_id,))
