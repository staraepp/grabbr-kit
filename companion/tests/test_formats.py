import pytest

from media.formats import InvalidRequest, download_options, parse_download_request

URL = "https://youtu.be/jNQXAC9IVRw"
PLAIN = {"normalize": False, "trimSilence": False}  # every audio tool off


def spec(**kw):
    msg = {"url": URL, "mode": "video", "subs": "off", "range": None}
    msg.update(kw)
    return parse_download_request(msg)


def opts(s):
    return download_options(s, dest="/out", tmp="/tmp/j", ffmpeg="/opt/homebrew/bin/ffmpeg", deno="/opt/homebrew/bin/deno")


def test_video_h264_1080_prefers_h264_and_caps_short_side():
    o = opts(spec(video={"quality": "1080", "format": "mp4_h264"}))
    assert o["format"] == "bv*+ba/b"
    assert o["format_sort"] == ["vcodec:h264", "res:1080", "acodec:m4a"]
    assert o["merge_output_format"] == "mp4"
    assert o["paths"] == {"home": "/out", "temp": "/tmp/j"}
    assert o["outtmpl"] == {"default": "%(grabbr_name)s.%(ext)s"}
    assert o["js_runtimes"] == {"deno": {"path": "/opt/homebrew/bin/deno"}}
    assert "postprocessors" not in o


def test_video_best_codec_best_quality():
    o = opts(spec(video={"quality": "best", "format": "best"}))
    assert o["format_sort"] == ["res"]
    assert o["merge_output_format"] == "mp4/mkv"


@pytest.mark.parametrize("fmt,quality", [("wav", None), ("mp3", "320"), ("m4a", None)])
def test_audio_formats_without_tools_use_ytdlp_conversion(fmt, quality):
    o = opts(spec(mode="audio", audio={"format": fmt, **PLAIN}))
    pp = o["postprocessors"][-1]
    assert pp["key"] == "FFmpegExtractAudio"
    assert pp["preferredcodec"] == fmt
    assert pp.get("preferredquality") == quality
    assert o["final_ext"] == fmt
    assert o["format"] == "bestaudio/best"
    assert ("format_sort" in o) == (fmt == "m4a")


def test_srt_subtitles():
    o = opts(spec(subs="srt", subLang="en"))
    assert o["writesubtitles"] is True
    assert o["subtitleslangs"] == ["en"]
    assert o["postprocessors"][0] == {"key": "FFmpegSubtitlesConvertor", "format": "srt", "when": "before_dl"}
    assert not any(p["key"] == "FFmpegEmbedSubtitle" for p in o["postprocessors"])


def test_embedded_auto_captions():
    o = opts(spec(subs="embed", subLang="en-orig", subAuto=True))
    assert o["writeautomaticsub"] is True
    assert "writesubtitles" not in o
    assert o["postprocessors"][-1]["key"] == "FFmpegEmbedSubtitle"


@pytest.mark.parametrize(
    "bad",
    [
        {"mode": "gif"},
        {"video": {"quality": "4k"}},
        {"audio": {"format": "flac"}, "mode": "audio"},
        {"subs": "srt"},  # no language
        {"subs": "srt", "subLang": "en; rm -rf /"},
        {"subs": "embed", "subLang": "en", "mode": "audio"},
        {"range": {"start": 5, "end": 5}},
        {"range": {"start": -1, "end": 2}},
        {"range": {"start": "a", "end": 2}},
        {"url": "https://vimeo.com/1"},
    ],
)
def test_invalid_requests(bad):
    with pytest.raises(ValueError):
        spec(**bad)


def test_describe():
    assert spec(video={"quality": "1080"}).describe() == "MP4 H.264 · 1080p"
    assert spec(mode="audio", audio={"format": "mp3", **PLAIN}).describe() == "MP3 320"
    assert spec(mode="audio", audio={"format": "wav"}).describe() == "WAV · −14 LUFS"
    slowed = spec(mode="audio", audio={"format": "wav", "speed": 0.85, "reverb": 0.35})
    assert slowed.describe() == "WAV · 0.85× · reverb 35% · −14 LUFS"


def test_audio_tools_default_on_and_download_raw():
    s = spec(mode="audio", audio={"format": "wav"})
    assert s.processed and s.audio_fx.normalize and s.audio_fx.trim_silence
    o = opts(s)
    assert o["format"] == "bestaudio/best"
    assert "postprocessors" not in o and "final_ext" not in o


def test_video_ignores_audio_tools():
    s = spec(audio={"format": "wav", "speed": 0.8, "reverb": 0.5})
    assert not s.processed


@pytest.mark.parametrize("audio", [{"speed": 0.3}, {"speed": 2}, {"reverb": 1.5}, {"fadeIn": -1}, {"fadeOut": 60}, {"speed": "fast"}, {"speed": True}])
def test_audio_tools_are_validated(audio):
    with pytest.raises(InvalidRequest):
        spec(mode="audio", audio={"format": "wav", **audio})


def test_invalid_request_is_value_error():
    assert issubclass(InvalidRequest, ValueError)


def test_clip_video_is_reencoded_h264_frame_accurate():
    o = opts(spec(range={"start": 10, "end": 20.5}, video={"quality": "1080", "format": "best"}))
    assert o["force_keyframes_at_cuts"] is True
    assert o["merge_output_format"] == "mp4"
    assert o["external_downloader_args"]["ffmpeg_o"][:2] == ["-c:v", "libx264"]
    assert "-crf" in o["external_downloader_args"]["ffmpeg_o"]
    ranges = list(o["download_ranges"]({}, None))
    assert ranges[0]["start_time"] == 10 and ranges[0]["end_time"] == 20.5


def test_clip_audio_cuts_lossless_then_converts():
    o = opts(spec(mode="audio", audio={"format": "wav", **PLAIN}, range={"start": 1, "end": 3}))
    assert o["external_downloader_args"]["ffmpeg_o"] == ["-vn", "-c:a", "alac"]
    assert o["postprocessors"][-1]["preferredcodec"] == "wav"
    assert "format_sort" not in o


def test_clip_describe():
    assert spec(range={"start": 0, "end": 24.4}, mode="audio", audio=PLAIN).describe() == "Clip 24.4s · WAV"


def test_clip_audio_only_gets_loudness():
    s = spec(range={"start": 0, "end": 24.4}, mode="audio", audio={"format": "wav", "speed": 0.8, "reverb": 0.4, "fadeIn": 1})
    fx = s.audio_fx
    assert fx.normalize and not fx.trim_silence and fx.speed == 1 and fx.reverb == 0 and fx.fade_in == 0
    assert s.describe() == "Clip 24.4s · WAV · −14 LUFS"
    o = opts(s)
    assert o["external_downloader_args"]["ffmpeg_o"] == ["-vn", "-c:a", "alac"]
    assert "postprocessors" not in o
