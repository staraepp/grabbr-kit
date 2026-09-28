import json

import pytest

from jobs.tools import pack_folder, parse_demucs_progress
from jobs.toolspec import parse_tool_request
from markers import inbox
from media.formats import InvalidRequest

URL = "https://www.youtube.com/watch?v=dQw4w9WgXcQ"


def test_tool_request_defaults_and_describe():
    spec = parse_tool_request({"url": URL})
    assert spec.clip is None and spec.density == "every" and spec.scene_cuts and spec.normalize
    assert spec.describe("stems") == "Stems · vocals + instrumental · Whole video"
    clip = parse_tool_request({"url": URL, "range": {"start": 48.2, "end": 72.6}, "density": "downbeats", "sceneCuts": False})
    assert clip.describe("markers") == "AE markers · downbeats · Clip 24.4s"
    assert clip.describe("edit_pack") == "Edit Pack · Clip 24.4s · 1080p + WAV + markers"
    assert clip.settings()["range"] == {"start": 48.2, "end": 72.6}


@pytest.mark.parametrize("bad", [
    {"url": "https://example.com/x"},
    {"url": URL, "density": "every3"},
    {"url": URL, "video": {"quality": "4k"}},
    {"url": URL, "range": {"start": 5, "end": 1}},
])
def test_tool_request_rejects(bad):
    with pytest.raises(ValueError):
        parse_tool_request(bad)
    assert issubclass(InvalidRequest, ValueError)


def test_demucs_progress():
    chunk = "\r 33%|████ | 11.7/35.099999999999994 [00:04<00:07,  3.03seconds/s]\r 50%|█ | 17.55/35.1 [00:05<"
    assert parse_demucs_progress(chunk) == pytest.approx(0.5, abs=0.001)
    assert parse_demucs_progress("Separating track") is None


def test_pack_folder_is_unique(tmp_path):
    first = pack_folder(str(tmp_path), 'Song: "Live" / 2026')
    assert first.name == "Song - 'Live' - 2026 — Edit Pack" or first.name.endswith("— Edit Pack")
    first.mkdir()
    assert pack_folder(str(tmp_path), 'Song: "Live" / 2026').name.endswith("— Edit Pack (2)")


def test_inbox_manifest_newest_first(tmp_path, monkeypatch):
    monkeypatch.setenv("GRABBR_AE_INBOX", str(tmp_path / "inbox"))
    a = tmp_path / "a (clip 0m10.00s-0m20.00s).markers.jsx"
    b = tmp_path / "a (clip 0m10.00s-0m20.00s).markers.json"
    a.write_text("//"), b.write_text("{}")
    first = inbox.add_entry([str(a), str(b)], kind="markers", title="A", url=URL, media=[], bpm=120.0, key="C major", range_=None)
    second = inbox.add_entry([str(a), str(b)], kind="edit_pack", title="A", url=URL, media=["/x.mp4"], bpm=None, key=None, range_={"start": 10, "end": 20})
    manifest = json.loads((tmp_path / "inbox" / "inbox.json").read_text())
    assert manifest["version"] == 1
    assert [i["id"] for i in manifest["items"]] == [second["id"], first["id"]]
    assert first["jsx"] == "a (clip 0m10.00s-0m20.00s).markers.jsx"
    assert second["jsx"] == "a (clip 0m10.00s-0m20.00s) (2).markers.jsx"
    assert (tmp_path / "inbox" / second["json"]).is_file()
