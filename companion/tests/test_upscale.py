import subprocess
import threading
from fractions import Fraction
from pathlib import Path

import pytest

from jobs.toolspec import parse_tool_request
from media import ffprobe, topaz, upscale
from media.tools import tool_paths


def test_pure_helpers():
    assert upscale.parse_rate("30000/1001") == Fraction(30000, 1001)
    assert upscale.parse_rate("0/0") == 30
    assert upscale.output_size(1280, 720, 2) == (2560, 1440)
    assert upscale.output_size(853, 481, 2) == (1706, 962)  # even
    assert upscale.ncnn_model_for("fast", 2) == ("realesr-animevideov3-x2", 2)
    assert upscale.ncnn_model_for("detailed", 2) == ("upscayl-standard-4x", 4)  # 4x model, output scaled to 2x
    assert 4 <= upscale.batch_frames(7680, 4320) <= upscale.batch_frames(2560, 1440) <= 96
    assert upscale.eta_seconds(1, 100, 5) is None
    assert upscale.eta_seconds(10, 100, 20) == pytest.approx(180)


def test_encoder_args():
    mp4, ext = upscale.encoder_args("mp4", prores_hw=True)
    assert ext == "mp4" and "libx264" in mp4 and "aac" in mp4
    hw, ext = upscale.encoder_args("prores", prores_hw=True)
    assert ext == "mov" and hw[:2] == ["-c:v", "prores_videotoolbox"] and "pcm_s16le" in hw
    sw, _ = upscale.encoder_args("prores", prores_hw=False)
    assert sw[:4] == ["-c:v", "prores_ks", "-profile:v", "2"]


def test_upscale_request_options():
    spec = parse_tool_request({"url": "https://youtu.be/dQw4w9WgXcQ", "upscale": {"scale": 4, "format": "prores", "model": "detailed", "engine": "torch"}})
    assert (spec.scale, spec.upscale_format, spec.model, spec.engine) == (4, "prores", "detailed", "torch")
    assert spec.describe("upscale") == "Upscale 4× · detailed · ProRes 422 · Whole video"
    for bad in ({"scale": 3}, {"scale": True}, {"format": "gif"}, {"engine": "topaz"}, {"model": "x"}):
        with pytest.raises(ValueError):
            parse_tool_request({"url": "https://youtu.be/dQw4w9WgXcQ", "upscale": bad})


def test_topaz_model_listing(tmp_path):
    for name in ("prob-4.json", "prob-3.json", "amq-13.json", "audio-codecs.json", "benchmarks.json"):
        (tmp_path / name).write_text("{}")
    (tmp_path / "prob-v4-fgnet-fp16-288x288-2x-13-mlp.tz").write_bytes(b"")
    models = topaz.upscale_models(tmp_path)
    assert [(m["id"], m["downloaded"]) for m in models] == [("amq-13", False), ("prob-3", False), ("prob-4", True)]
    assert topaz.licence_type(tmp_path) == "unknown"
    (tmp_path / "license.lic").write_text("x")
    assert topaz.licence_type(tmp_path) == "floating"


def _tiny_video(path: Path) -> Path:
    subprocess.run(
        [tool_paths().ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=96x64:rate=25:duration=0.4",
         "-f", "lavfi", "-i", "sine=f=440:duration=0.4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(path)],
        check=True,
    )
    return path


@pytest.mark.parametrize("engine", ["ncnn", "torch"])
def test_upscale_end_to_end(tmp_path, engine, monkeypatch):
    # the installed models live in the real ~/.grabbr, not the test home
    monkeypatch.setenv("GRABBR_HOME", str(Path("~/.grabbr").expanduser()))
    ready = upscale.ncnn_ready("fast") if engine == "ncnn" else upscale.torch_ready("fast")
    if not ready or not tool_paths().ffmpeg:
        pytest.skip(f"{engine} upscaler not installed")
    src = _tiny_video(tmp_path / "src.mp4")
    dst = tmp_path / "out.mp4"
    stages = []
    notes = upscale.upscale_video(src, dst, scale=2, fmt="mp4", model="fast", engine=engine, work=tmp_path / "work",
                                  cancel=threading.Event(), report=lambda s, f, e: stages.append(f))
    meta = ffprobe.probe_file(str(dst))
    v = ffprobe.video_stream(meta)
    assert (v["width"], v["height"]) == (192, 128)
    assert int(v["nb_frames"]) == 10
    assert ffprobe.audio_stream(meta) is not None
    assert notes["engine"] == engine and stages[-1] == pytest.approx(0.995)


def test_upscale_cancel(tmp_path, monkeypatch):
    monkeypatch.setenv("GRABBR_HOME", str(Path("~/.grabbr").expanduser()))
    if not upscale.ncnn_ready("fast") or not tool_paths().ffmpeg:
        pytest.skip("upscaler not installed")
    src = _tiny_video(tmp_path / "src.mp4")
    cancel = threading.Event()
    cancel.set()
    with pytest.raises(upscale.Cancelled):
        upscale.upscale_video(src, tmp_path / "o.mp4", scale=2, fmt="mp4", model="fast", engine="ncnn", work=tmp_path / "w", cancel=cancel, report=lambda *a: None)
