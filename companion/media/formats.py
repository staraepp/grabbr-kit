"""Download request validation and yt-dlp option building (pure functions)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal, cast

from media.audiofx import AudioFx, InvalidAudioFx, parse_audio_fx
from media.ranges import ClipRange, parse_range
from security import SupportedUrl, require_supported_url

Mode = Literal["video", "audio"]
VideoQuality = Literal["best", "1080", "720", "480"]
VideoFormat = Literal["mp4_h264", "best"]
AudioFormat = Literal["wav", "mp3", "m4a"]
Subs = Literal["off", "srt", "embed"]

VIDEO_QUALITIES: tuple[VideoQuality, ...] = ("best", "1080", "720", "480")
VIDEO_FORMATS: tuple[VideoFormat, ...] = ("mp4_h264", "best")
AUDIO_FORMATS: tuple[AudioFormat, ...] = ("wav", "mp3", "m4a")
SUBS: tuple[Subs, ...] = ("off", "srt", "embed")

_LANG_OK = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_")


class InvalidRequest(ValueError):
    pass


@dataclass(frozen=True)
class DownloadSpec:
    url: SupportedUrl
    mode: Mode
    quality: VideoQuality
    video_format: VideoFormat
    audio_format: AudioFormat
    subs: Subs
    sub_lang: str | None
    sub_auto: bool
    clip: ClipRange | None = None
    fx: AudioFx = AudioFx(normalize=False, trim_silence=False)

    @property
    def audio_fx(self) -> AudioFx:
        """The audio tools that actually run: none for video, loudness only for clips."""
        if self.mode != "audio":
            return self.fx.neutral()
        return self.fx.for_clip() if self.clip else self.fx

    @property
    def processed(self) -> bool:
        """True when the audio goes through our own chain (media/audiochain.py) after download."""
        return self.audio_fx.active

    def describe(self) -> str:
        """Short label for the queue row, e.g. 'MP4 · 1080p', 'WAV · 0.85× · reverb 35%' or 'Clip 24.4s · WAV'."""
        if self.mode == "audio":
            label = {"wav": "WAV", "mp3": "MP3 320", "m4a": "M4A"}[self.audio_format]
            extra = self.audio_fx.label()
            if extra:
                label = f"{label} · {extra}"
        else:
            q = "Best" if self.quality == "best" else f"{self.quality}p"
            fmt = "MP4 H.264" if self.video_format == "mp4_h264" or self.clip else "Best codec"
            label = f"{fmt} · {q}"
        return f"Clip {self.clip.duration:.1f}s · {label}" if self.clip else label


def _pick(obj: dict[str, Any], key: str, allowed: tuple[str, ...], default: str) -> str:
    value = obj.get(key, default)
    if value not in allowed:
        raise InvalidRequest(f"Invalid {key}: {value!r}")
    return cast(str, value)


def parse_download_request(msg: dict[str, Any]) -> DownloadSpec:
    url = require_supported_url(msg.get("url"))
    mode = msg.get("mode")
    if mode not in ("video", "audio"):
        raise InvalidRequest(f"Invalid mode: {mode!r}")
    try:
        clip = parse_range(msg.get("range"))
    except ValueError as exc:
        raise InvalidRequest(str(exc)) from exc
    video = msg.get("video") or {}
    audio = msg.get("audio") or {}
    if not isinstance(video, dict) or not isinstance(audio, dict):
        raise InvalidRequest("video/audio options must be objects")

    subs = cast(Subs, _pick(msg, "subs", SUBS, "off"))
    if mode == "audio" and subs == "embed":
        raise InvalidRequest("Subtitles can only be embedded into video.")
    sub_lang = msg.get("subLang")
    if subs != "off":
        if not isinstance(sub_lang, str) or not sub_lang or not set(sub_lang) <= _LANG_OK or len(sub_lang) > 20:
            raise InvalidRequest("This video has no subtitles to save.")
    else:
        sub_lang = None

    try:
        fx = parse_audio_fx(audio)
    except InvalidAudioFx as exc:
        raise InvalidRequest(str(exc)) from exc

    return DownloadSpec(
        url=url,
        mode=cast(Mode, mode),
        quality=cast(VideoQuality, _pick(video, "quality", VIDEO_QUALITIES, "best")),
        video_format=cast(VideoFormat, _pick(video, "format", VIDEO_FORMATS, "mp4_h264")),
        audio_format=cast(AudioFormat, _pick(audio, "format", AUDIO_FORMATS, "wav")),
        subs=subs,
        sub_lang=sub_lang,
        sub_auto=bool(msg.get("subAuto")),
        clip=clip,
        fx=fx,
    )


def base_options(*, ffmpeg: str | None, deno: str | None) -> dict[str, Any]:
    """Options shared by probe and download."""
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": False,
        "noprogress": True,
        "noplaylist": True,
        "color": {"stdout": "no_color", "stderr": "no_color"},
    }
    if deno:
        opts["js_runtimes"] = {"deno": {"path": deno}}
    if ffmpeg:
        opts["ffmpeg_location"] = ffmpeg
    return opts


def download_options(spec: DownloadSpec, *, dest: str, tmp: str, ffmpeg: str | None, deno: str | None) -> dict[str, Any]:
    opts = base_options(ffmpeg=ffmpeg, deno=deno)
    opts["paths"] = {"home": dest, "temp": tmp}
    # `grabbr_name` is injected into the info dict before download (see jobs/download.py)
    opts["outtmpl"] = {"default": "%(grabbr_name)s.%(ext)s"}
    postprocessors: list[dict[str, Any]] = []

    if spec.mode == "video":
        res = "res" if spec.quality == "best" else f"res:{spec.quality}"  # res = shorter side, so Shorts work
        opts["format"] = "bv*+ba/b"
        if spec.video_format == "mp4_h264":
            opts["format_sort"] = ["vcodec:h264", res, "acodec:m4a"]
            opts["merge_output_format"] = "mp4"
        else:
            opts["format_sort"] = [res]
            opts["merge_output_format"] = "mp4/mkv"
    elif spec.processed:
        # Raw best audio into the temp dir; media/audiochain.py decodes, processes and encodes it.
        opts["format"] = "bestaudio/best"
    else:
        opts["format"] = "bestaudio/best"
        if spec.audio_format == "m4a":
            opts["format_sort"] = ["acodec:m4a"]  # AAC source -> remux, no re-encode
        extract: dict[str, Any] = {"key": "FFmpegExtractAudio", "preferredcodec": spec.audio_format, "nopostoverwrites": False}
        if spec.audio_format == "mp3":
            extract["preferredquality"] = "320"
        postprocessors.append(extract)
        opts["final_ext"] = spec.audio_format

    if spec.clip:
        _add_clip_options(opts, spec, postprocessors)

    if spec.subs != "off" and spec.sub_lang:
        opts["writeautomaticsub" if spec.sub_auto else "writesubtitles"] = True
        opts["subtitleslangs"] = [spec.sub_lang]
        opts["subtitlesformat"] = "srt/vtt/best"
        postprocessors.insert(0, {"key": "FFmpegSubtitlesConvertor", "format": "srt", "when": "before_dl"})
        if spec.subs == "embed":
            postprocessors.append({"key": "FFmpegEmbedSubtitle", "already_have_subtitle": False})

    if postprocessors:
        opts["postprocessors"] = postprocessors
    return opts


# Clips are cut by yt-dlp's ffmpeg downloader with -ss/-t on the input and a
# re-encode (force_keyframes_at_cuts), which is frame-accurate (verified: the
# first frame of a 0:10 cut matches source frame 600 at 60 fps). yt-dlp's own
# re-encode defaults to x264 CRF 23; these output args make it edit-grade.
CLIP_VIDEO_ARGS = [
    "-c:v", "libx264", "-crf", "16", "-preset", "medium", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "320k", "-ar", "48000", "-movflags", "+faststart",
]
CLIP_AUDIO_ARGS = ["-vn", "-c:a", "alac"]  # lossless inside m4a; converted to WAV/MP3 afterwards


def _add_clip_options(opts: dict[str, Any], spec: DownloadSpec, postprocessors: list[dict[str, Any]]) -> None:
    from yt_dlp.utils import download_range_func

    assert spec.clip is not None
    opts["download_ranges"] = download_range_func(None, [(spec.clip.start, spec.clip.end)])
    opts["force_keyframes_at_cuts"] = True
    if spec.mode == "video":
        # always H.264/AAC MP4 for clips: they're re-encoded anyway
        res = "res" if spec.quality == "best" else f"res:{spec.quality}"
        opts["format_sort"] = [res, "vcodec:h264", "acodec:m4a"] if spec.video_format == "best" else ["vcodec:h264", res, "acodec:m4a"]
        opts["merge_output_format"] = "mp4"
        opts["external_downloader_args"] = {"ffmpeg_o": CLIP_VIDEO_ARGS}
    else:
        opts["format"] = "bestaudio[ext=m4a]/best[ext=mp4]/bestaudio/best"
        opts.pop("format_sort", None)
        opts["external_downloader_args"] = {"ffmpeg_o": CLIP_AUDIO_ARGS}
