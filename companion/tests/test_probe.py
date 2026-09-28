from media.probe import default_subtitle, pick_thumbnail, resolutions, subtitle_options, summarize
from security import parse_supported_url

INFO = {
    "id": "jNQXAC9IVRw",
    "title": "Me at the zoo",
    "uploader": "jawed",
    "duration": 19,
    "language": "en",
    "subtitles": {
        "de": [{"ext": "vtt", "name": "German"}],
        "en": [{"ext": "vtt", "name": "English"}],
        "live_chat": [{"ext": "json"}],
    },
    "automatic_captions": {"en-orig": [{"ext": "vtt"}], "fr": [{"ext": "vtt"}], "ja-orig": [{"ext": "vtt"}]},
    "formats": [
        {"vcodec": "avc1", "width": 320, "height": 240},
        {"vcodec": "vp9", "width": 1080, "height": 1920},
        {"vcodec": "none", "acodec": "mp4a"},
        {"vcodec": "avc1", "width": None, "height": 480},
    ],
    "thumbnails": [
        {"url": "a", "width": 120},
        {"url": "b", "width": 480},
        {"url": "c", "width": 1280},
        {"url": "d"},
    ],
    "chapters": [{"start_time": 0, "end_time": 10, "title": "Intro"}],
}


def test_subtitle_options_manual_first_then_original_auto():
    opts = subtitle_options(INFO)
    assert [o["lang"] for o in opts] == ["de", "en", "ja-orig"]  # en-orig skipped: manual en exists
    assert opts[0]["label"] == "German"
    assert opts[2] == {"lang": "ja-orig", "label": "ja (auto)", "auto": True}


def test_default_subtitle_prefers_spoken_language():
    assert default_subtitle(subtitle_options(INFO), "en") == "en"
    assert default_subtitle(subtitle_options(INFO), "de") == "de"
    assert default_subtitle([{"lang": "ja-orig", "label": "ja", "auto": True}], "ja") == "ja-orig"
    assert default_subtitle([], "en") is None


def test_resolutions_use_short_side():
    assert resolutions(INFO) == [240, 1080]


def test_thumbnail_closest_to_640():
    assert pick_thumbnail(INFO) == "b"
    assert pick_thumbnail({"thumbnail": "x"}) == "x"
    assert pick_thumbnail({}) is None


def test_summarize():
    s = summarize(INFO, parse_supported_url("https://youtu.be/jNQXAC9IVRw"))
    assert s["platform"] == "youtube"
    assert s["url"] == "https://www.youtube.com/watch?v=jNQXAC9IVRw"
    assert s["uploader"] == "jawed"
    assert s["chapters"] == [{"start": 0, "end": 10, "title": "Intro"}]
    assert s["defaultSubtitle"] == "en"
