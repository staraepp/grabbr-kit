import json

from jobs.registry import JobRegistry


def make(tmp_path):
    events = []
    reg = JobRegistry(events.append, tmp_path / "jobs.json")
    return reg, events


def test_lifecycle_emits_and_persists(tmp_path):
    reg, events = make(tmp_path)
    job = reg.create("download", "Title", "MP4", "https://youtu.be/x")
    assert events[-1]["type"] == "job"
    assert reg.start(job)
    reg.progress(job, "Downloading", 50, 3, force=True)
    assert events[-1] == {"type": "progress", "jobId": job.id, "stage": "Downloading", "percent": 50.0, "eta": 3}
    reg.finish(job, ["/out/a.mp4"])
    assert events[-1] == {"type": "done", "jobId": job.id, "paths": ["/out/a.mp4"]}
    saved = json.loads((tmp_path / "jobs.json").read_text())
    assert saved[0]["status"] == "done"
    assert reg.known_paths() == {"/out/a.mp4"}


def test_progress_is_throttled(tmp_path):
    reg, events = make(tmp_path)
    job = reg.create("download", "T", "", None)
    reg.start(job)
    for pct in range(20):
        reg.progress(job, "Downloading", pct, None)
    assert sum(1 for e in events if e["type"] == "progress") == 1
    assert job.percent == 19


def test_cancel_queued_job_never_starts(tmp_path):
    reg, events = make(tmp_path)
    job = reg.create("download", "T", "", None)
    assert reg.cancel(job.id)
    assert events[-1] == {"type": "cancelled", "jobId": job.id}
    assert not reg.start(job)
    assert not reg.cancel(job.id)  # already finished


def test_running_jobs_become_interrupted_after_restart(tmp_path):
    reg, _ = make(tmp_path)
    job = reg.create("download", "T", "", None)
    reg.start(job)
    reg2, _ = make(tmp_path)
    snap = reg2.snapshots()[0]
    assert snap["status"] == "interrupted"
    assert snap["error"]["message"]


def test_idle_callback_waits_for_active_jobs(tmp_path):
    reg, _ = make(tmp_path)
    job = reg.create("download", "T", "", None)
    reg.start(job)
    fired = []
    reg.when_idle(lambda: fired.append(1))
    assert fired == []
    reg.finish(job, [])
    assert fired == [1]


def test_clear_finished_keeps_active(tmp_path):
    reg, _ = make(tmp_path)
    a = reg.create("download", "A", "", None)
    b = reg.create("download", "B", "", None)
    reg.start(a)
    reg.finish(a, [])
    reg.clear_finished()
    assert [s["id"] for s in reg.snapshots()] == [b.id]
