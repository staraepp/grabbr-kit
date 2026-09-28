"""Validation for the Tools requests (stems, markers, edit_pack). Pure."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal, cast

from markers.build import DENSITIES, Density
from media import topaz
from media.formats import VIDEO_FORMATS, VIDEO_QUALITIES, InvalidRequest, VideoFormat, VideoQuality
from media.ranges import ClipRange, parse_range
from security import SupportedUrl, require_supported_url


@dataclass(frozen=True)
class ToolSpec:
    url: SupportedUrl
    clip: ClipRange | None
    density: Density = "every"
    scene_cuts: bool = True
    quality: VideoQuality = "1080"
    video_format: VideoFormat = "mp4_h264"
    normalize: bool = True
    scale: Literal[2, 4] = 2
    upscale_format: Literal["mp4", "prores"] = "mp4"
    model: Literal["fast", "detailed"] = "fast"
    engine: Literal["auto", "ncnn", "torch", "topaz"] = "auto"
    topaz_model: str | None = None

    def describe(self, kind: str) -> str:
        where = f"Clip {self.clip.duration:.1f}s" if self.clip else "Whole video"
        if kind == "upscale":
            fmt = "ProRes 422" if self.upscale_format == "prores" else "MP4"
            how = f"Topaz {self.topaz_model}" if self.engine == "topaz" else self.model
            return f"Upscale {self.scale}× · {how} · {fmt} · {where}"
        if kind == "stems":
            return f"Stems · vocals + instrumental · {where}"
        dens = {"every": "every beat", "every2": "every 2nd beat", "downbeats": "downbeats"}[self.density]
        cuts = " + cuts" if self.scene_cuts else ""
        if kind == "markers":
            return f"AE markers · {dens}{cuts} · {where}"
        q = "Best" if self.quality == "best" else f"{self.quality}p"
        return f"Edit Pack · {where} · {q} + WAV + markers"

    def settings(self) -> dict[str, Any]:
        """What the library keeps (no destination)."""
        return {
            "range": {"start": self.clip.start, "end": self.clip.end} if self.clip else None,
            "density": self.density, "sceneCuts": self.scene_cuts,
            "video": {"quality": self.quality, "format": self.video_format}, "normalize": self.normalize,
            "upscale": {"scale": self.scale, "format": self.upscale_format, "model": self.model, "engine": self.engine, "topazModel": self.topaz_model},
        }


def parse_tool_request(msg: dict[str, Any]) -> ToolSpec:
    url = require_supported_url(msg.get("url"))
    try:
        clip = parse_range(msg.get("range"))
    except ValueError as exc:
        raise InvalidRequest(str(exc)) from exc
    density = msg.get("density", "every")
    if density not in DENSITIES:
        raise InvalidRequest(f"Invalid density: {density!r}")
    video = msg.get("video") or {}
    if not isinstance(video, dict):
        raise InvalidRequest("video options must be an object")
    quality = video.get("quality", "1080")
    fmt = video.get("format", "mp4_h264")
    if quality not in VIDEO_QUALITIES or fmt not in VIDEO_FORMATS:
        raise InvalidRequest("Invalid video options")
    up = msg.get("upscale") or {}
    if not isinstance(up, dict):
        raise InvalidRequest("upscale options must be an object")
    scale = up.get("scale", 2)
    up_fmt = up.get("format", "mp4")
    model = up.get("model", "fast")
    engine = up.get("engine", "auto")
    topaz_model = up.get("topazModel")
    if scale not in (2, 4) or isinstance(scale, bool) or up_fmt not in ("mp4", "prores") or model not in ("fast", "detailed") or engine not in ("auto", "ncnn", "torch", "topaz"):
        raise InvalidRequest("Invalid upscale options")
    if engine == "topaz":
        # the id ends up inside an ffmpeg filter graph: strict shape here, membership checked at run time
        if not isinstance(topaz_model, str) or not topaz.MODEL_ID.fullmatch(topaz_model):
            raise InvalidRequest("Pick a Topaz model")
    else:
        topaz_model = None
    return ToolSpec(
        url=url, clip=clip, density=cast(Density, density), scene_cuts=bool(msg.get("sceneCuts", True)),
        quality=cast(VideoQuality, quality), video_format=cast(VideoFormat, fmt), normalize=bool(msg.get("normalize", True)),
        scale=scale, upscale_format=up_fmt, model=model, engine=engine, topaz_model=topaz_model,
    )

