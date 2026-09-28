import threading

import pytest
from yt_dlp.utils import DownloadCancelled

from jobs.download import ProgressTracker, collect_paths
from jobs.registry import JobRegistry


def test_collect_paths_media_then_subs(tmp_path):
    dest = tmp_path / "out"
    dest.mkdir()
    (dest / "a.mp4").write_bytes(b"x")
    (dest / "a.en.srt").write_text("1")
    info = {
        "requested_downloads": [{"filepath": str(dest / "a.mp4")}],
        "requested_subtitles": {"en": {"filepath": str(tmp_path / "tmp" / "a.en.srt")}, "de": {"filepath": None}},
    }
    assert collect_paths(info, str(dest)) == [str((dest / "a.mp4").resolve()), str((dest / "a.en.srt").resolve())]


def test_collect_paths_ignores_files_outside_dest(tmp_path):
    (tmp_path / "evil.mp4").write_bytes(b"x")
    dest = tmp_path / "out"
    dest.mkdir()
    assert collect_paths({"requested_downloads": [{"filepath": str(tmp_path / "evil.mp4")}]}, str(dest)) == []


def tracker(tmp_path):
    events = []
    reg = JobRegistry(events.append, tmp_path / "jobs.json")
    job = reg.create("download", "T", "", None)
    reg.start(job)
    return ProgressTracker(job, reg, "video"), events


def test_two_files_make_one_bar(tmp_path):
    t, _ = tracker(tmp_path)
    t.expected = 2
    t.on_download({"status": "downloading", "filename": "v.mp4", "downloaded_bytes": 50, "total_bytes": 100, "info_dict": {"vcodec": "avc1"}})
    assert t.overall() == pytest.approx(25)
    t.on_download({"status": "finished", "filename": "v.mp4", "info_dict": {"vcodec": "avc1"}})
    t.on_download({"status": "downloading", "filename": "a.m4a", "downloaded_bytes": 50, "total_bytes": 100, "info_dict": {"vcodec": "none"}})
    assert t.overall() == pytest.approx(75)
    assert t.job.stage == "Downloading audio"


def test_subtitle_hooks_do_not_move_the_bar(tmp_path):
    t, _ = tracker(tmp_path)
    t.on_download({"status": "finished", "filename": "v.en.vtt", "info_dict": {}})
    assert t.overall() == 0


def test_cancel_raises_from_hooks(tmp_path):
    t, _ = tracker(tmp_path)
    t.job.cancel_event.set()
    with pytest.raises(DownloadCancelled):
        t.on_download({"status": "downloading", "filename": "v.mp4"})
    with pytest.raises(DownloadCancelled):
        t.on_postprocess({"status": "started", "postprocessor": "Merger"})
