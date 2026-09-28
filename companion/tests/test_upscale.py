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
    for bad in ({"scale": 3}, {"scale": True}, {"format": "gif"}, {"engine": "topaz"}, {"engine": "topaz", "topazModel": "prob-4:download=1"},
                {"engine": "topaz", "topazModel": "prob-4,scale=1"}, {"model": "x"}, {"engine": "cloud"}):
        with pytest.raises(ValueError):
            parse_tool_request({"url": "https://youtu.be/dQw4w9WgXcQ", "upscale": bad})
    tz = parse_tool_request({"url": "https://youtu.be/dQw4w9WgXcQ", "upscale": {"engine": "topaz", "topazModel": "prob-4"}})
    assert (tz.engine, tz.topaz_model) == ("topaz", "prob-4") and tz.describe("upscale").startswith("Upscale 2× · Topaz prob-4")
    # a Topaz model id sent with another engine is dropped
    assert parse_tool_request({"url": "https://youtu.be/dQw4w9WgXcQ", "upscale": {"engine": "auto", "topazModel": "prob-4"}}).topaz_model is None


def test_auto_engine_order(monkeypatch):
    monkeypatch.setattr(upscale, "ncnn_ready", lambda model="fast": True)
    monkeypatch.setattr(upscale, "torch_ready", lambda model="fast": True)
    monkeypatch.setattr(topaz, "detect", lambda: {"usable": True, "upscalers": [{"id": "prob-4", "label": "Proteus"}]})
    assert upscale.pick_engine("auto", "fast") == "ncnn"
    assert upscale.pick_engine("auto", "detailed") == "torch"  # MPS is ~2x faster for Detailed
    assert upscale.pick_engine("ncnn", "detailed") == "ncnn"
    assert upscale.pick_engine("topaz", "fast") == "topaz"  # only when asked for
    monkeypatch.setattr(upscale, "torch_ready", lambda model="fast": False)
    assert upscale.pick_engine("auto", "detailed") == "ncnn"
    monkeypatch.setattr(topaz, "detect", lambda: {"usable": False, "reason": "nope"})
    with pytest.raises(upscale.UpscaleError, match="nope"):
        upscale.pick_engine("topaz", "fast")


def test_topaz_command_is_sandboxed_and_strict(tmp_path):
    cmd = topaz.upscale_command(Path("/x/ffmpeg"), tmp_path / "in.mp4", rate="30000/1001", model="prob-4", scale=2, out_w=1920, out_h=1080)
    assert cmd[:3] == [str(topaz.SANDBOX), "-p", topaz.NO_NETWORK] and "deny network" in cmd[2]
    assert cmd[cmd.index("-vf") + 1] == "fps=30000/1001,tvai_up=model=prob-4:scale=2:download=0,scale=1920:1080:flags=area"
    with pytest.raises(ValueError):
        topaz.upscale_command(Path("/x/ffmpeg"), tmp_path / "in.mp4", rate="30", model="prob-4:download=1", scale=2, out_w=2, out_h=2)
    assert "log in" in topaz.failure_hint("Error: license check failed")
    assert "log in" not in topaz.failure_hint("Conversion failed!")


def test_topaz_farm(tmp_path, monkeypatch):
    monkeypatch.setenv("GRABBR_HOME", str(tmp_path / "home"))
    app = tmp_path / "models"
    (app / "coreMLCache").mkdir(parents=True)
    (app / "prob-4.json").write_text("{}")
    farm = topaz.ensure_farm(app)
    assert (farm / "prob-4.json").is_symlink() and (farm / "prob-4.json").resolve() == (app / "prob-4.json").resolve()
    assert (farm / "coreMLCache").is_dir() and not (farm / "coreMLCache").is_symlink()  # must be writable, not the app's
    (app / "prob-4.json").unlink()
    topaz.ensure_farm(app)
    assert not (farm / "prob-4.json").is_symlink()  # dangling links from app updates are pruned


def test_topaz_upscalers(tmp_path):
    defs = {
        "prob-4": {"modelType": 1, "displayName": "Proteus", "gui": {"maxScale": 6}},
        "nyx-3": {"modelType": 1, "displayName": "Nyx", "gui": None},  # denoise, can't upscale
        "apo-8": {"modelType": 2, "displayName": "Apollo", "gui": {"maxScale": 1}},  # frame interpolation
        "thm-2": {"modelType": 1, "displayName": "Themis", "gui": {"maxScale": 6}},  # no weights on disk
    }
    import json

    for mid, d in defs.items():
        (tmp_path / f"{mid}.json").write_text(json.dumps(d))
    for w in ("prob-v4-fgnet-fp16-288x288-2x-13-mlp.tz", "nyx-v3-x.tz", "apo-v8-x.tz"):
        (tmp_path / w).write_bytes(b"")
    assert topaz.upscalers(tmp_path) == [{"id": "prob-4", "label": "Proteus (prob-4)"}]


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


def test_topaz_end_to_end(tmp_path, monkeypatch):
    """Real Topaz render, inside the no-network sandbox (skipped when Topaz isn't usable)."""
    monkeypatch.setenv("GRABBR_HOME", str(Path("~/.grabbr").expanduser()))
    info = topaz.detect()
    if not info.get("usable") or not tool_paths().ffmpeg:
        pytest.skip("Topaz Video not usable here")
    src = _tiny_video(tmp_path / "src.mp4")
    dst = tmp_path / "out.mp4"
    model = info["upscalers"][0]["id"]
    notes = upscale.upscale_video(src, dst, scale=2, fmt="mp4", model="fast", engine="topaz", work=tmp_path / "work",
                                  cancel=threading.Event(), report=lambda s, f, e: None, topaz_model=model)
    v = ffprobe.video_stream(ffprobe.probe_file(str(dst)))
    assert (v["width"], v["height"]) == (192, 128) and int(v["nb_frames"]) == 10
    assert notes["engine"] == "topaz" and notes["engineLabel"] == f"Topaz {model}"
    with pytest.raises(upscale.UpscaleError, match="Topaz model"):
        upscale.upscale_video(src, dst, scale=2, fmt="mp4", model="fast", engine="topaz", work=tmp_path / "w2",
                              cancel=threading.Event(), report=lambda s, f, e: None, topaz_model="zzz-9")


def test_upscale_cancel(tmp_path, monkeypatch):
    monkeypatch.setenv("GRABBR_HOME", str(Path("~/.grabbr").expanduser()))
    if not upscale.ncnn_ready("fast") or not tool_paths().ffmpeg:
        pytest.skip("upscaler not installed")
    src = _tiny_video(tmp_path / "src.mp4")
    cancel = threading.Event()
    cancel.set()
    with pytest.raises(upscale.Cancelled):
        upscale.upscale_video(src, tmp_path / "o.mp4", scale=2, fmt="mp4", model="fast", engine="ncnn", work=tmp_path / "w", cancel=cancel, report=lambda *a: None)
