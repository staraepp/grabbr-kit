import json
import threading

import pytest

import usersettings
import ytdl
from security import require_supported_url


class FakeClock:
    def __init__(self) -> None:
        self.t = 100.0

    def __call__(self) -> float:
        return self.t

    def sleep(self, s: float) -> None:
        self.t += s


def test_gate_spaces_youtube_sessions_5_to_10_s():
    clock = FakeClock()
    gate = ytdl.Gate((5.0, 10.0), clock=clock, sleep=clock.sleep)
    assert gate.wait() == 0  # first one goes straight away
    waits = [gate.reserve() for _ in range(3)]  # three more queued at the same instant
    assert 5 <= waits[0] <= 10
    assert all(5 <= b - a <= 10 for a, b in zip(waits, waits[1:]))  # each queued caller one more slot later


def test_gate_wait_is_cancellable_and_reports():
    clock = FakeClock()
    gate = ytdl.Gate((5.0, 5.0), clock=clock, sleep=clock.sleep)
    gate.wait()
    seen = []
    assert gate.wait(waiting=seen.append) == pytest.approx(5)
    assert seen[0] == pytest.approx(5) and seen == sorted(seen, reverse=True)
    cancel = threading.Event()
    cancel.set()
    with pytest.raises(ytdl.Cancelled):
        gate.wait(cancel)


def test_session_gates_and_cookies_only_for_youtube(monkeypatch):
    calls = []
    monkeypatch.setattr(ytdl.youtube_gate, "wait", lambda cancel=None, waiting=None: calls.append("wait") or 0.0)
    monkeypatch.setattr(ytdl.usersettings, "youtube_cookie_profile", lambda: "Profile 2")
    opened = []

    class FakeYDL:
        def __init__(self, opts):
            opened.append(opts)

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    monkeypatch.setattr(ytdl.yt_dlp, "YoutubeDL", FakeYDL)
    with ytdl.session(require_supported_url("https://youtu.be/dQw4w9WgXcQ"), {"quiet": True}):
        pass
    with ytdl.session(require_supported_url("https://www.tiktok.com/@scout2015/video/6718335390845095173"), {"quiet": True}):
        pass
    assert calls == ["wait"]  # TikTok isn't delayed
    assert opened[0]["cookiesfrombrowser"] == ("chrome", "Profile 2", None, None)
    assert "cookiesfrombrowser" not in opened[1]  # never sent to TikTok


def test_settings_default_off_and_validated(tmp_path, monkeypatch):
    chrome = tmp_path / "Chrome"
    (chrome / "Profile 2").mkdir(parents=True)
    (chrome / "Local State").write_text(json.dumps({"profile": {"info_cache": {
        "Profile 2": {"name": "Throwaway", "user_name": "someone@example.com"},
        "Gone": {"name": "Deleted"},
    }}}))
    monkeypatch.setattr(usersettings, "chrome_dir", lambda: chrome)
    assert usersettings.load() == usersettings.DEFAULTS
    assert usersettings.youtube_cookie_profile() is None
    assert usersettings.chrome_profiles() == [{"dir": "Profile 2", "name": "Throwaway"}]  # no emails, no missing dirs
    for bad in ({"youtubeCookies": {"enabled": True, "profile": "Default"}}, {"youtubeCookies": {"enabled": "yes"}}, {"youtubeCookies": []}):
        with pytest.raises(ValueError):
            usersettings.update(bad)
    usersettings.update({"youtubeCookies": {"enabled": True, "profile": "Profile 2"}})
    assert usersettings.youtube_cookie_profile() == "Profile 2"
    usersettings.update({"youtubeCookies": {"enabled": False, "profile": "Profile 2"}})
    assert usersettings.youtube_cookie_profile() is None
