"""Integration: the real audio chain (ffmpeg + pedalboard) on a synthetic file."""

import re
import subprocess
import threading

import numpy as np
import pytest
import soundfile as sf

from media import ffprobe
from media.audiochain import Cancelled, process_audio
from media.audiofx import AudioFx
from media.tools import tool_paths

pytestmark = pytest.mark.skipif(not tool_paths().ffmpeg, reason="needs ffmpeg")

SR = 44_100


def make_source(path, *, lead=1.0, body=8.0, tail=1.5):
    t = np.arange(int(SR * body)) / SR
    tone = 0.05 * (np.sin(2 * np.pi * 220 * t) + 0.5 * np.sin(2 * np.pi * 330 * t))  # quiet: ~-30 LUFS
    y = np.concatenate([np.zeros(int(SR * lead)), tone, np.zeros(int(SR * tail))]).astype(np.float32)
    sf.write(str(path), np.stack([y, y], axis=1), SR, subtype="PCM_16")
    return path


def integrated_lufs(path):
    out = subprocess.run(
        [tool_paths().ffmpeg, "-hide_banner", "-nostats", "-i", str(path), "-af", "ebur128=framelog=quiet", "-f", "null", "-"],
        capture_output=True, text=True, check=True,
    ).stderr
    return float(re.findall(r"I:\s+(-?[\d.]+) LUFS", out)[-1])


def run(tmp_path, fx, fmt="wav"):
    src = make_source(tmp_path / "src.wav")
    dst = tmp_path / f"out.{fmt}"
    stages = []
    notes = process_audio(src, dst, fmt, fx, tmp_path / "work", threading.Event(), lambda s, f: stages.append((s, f)))
    return dst, notes, stages


def test_full_chain_wav_is_48k_24bit_minus14(tmp_path):
    dst, notes, stages = run(tmp_path, AudioFx(normalize=True, trim_silence=True, fade_in=0.2, fade_out=0.5))
    meta = ffprobe.probe_file(str(dst))
    a = ffprobe.audio_stream(meta)
    assert a["sample_rate"] == "48000"
    assert a["codec_name"] == "pcm_s24le"
    assert notes["trim"] == [pytest.approx(0.95, abs=0.02), pytest.approx(9.05, abs=0.02)]
    assert float(meta["format"]["duration"]) == pytest.approx(8.1, abs=0.05)
    assert integrated_lufs(dst) == pytest.approx(-14.0, abs=0.5)
    fractions = [f for _, f in stages]
    assert fractions == sorted(fractions) and fractions[-1] == 1.0


def test_slowed_reverb_is_longer_and_keeps_tail(tmp_path):
    dst, _, stages = run(tmp_path, AudioFx(normalize=True, trim_silence=True, speed=0.85, reverb=0.4), fmt="mp3")
    dur = float(ffprobe.probe_file(str(dst))["format"]["duration"])
    # 8.1 s trimmed / 0.85 = 9.53 s, plus a reverb tail (> 0.3 s, < 8 s)
    assert 9.8 < dur < 17.6
    assert {s for s, _ in stages} >= {"Changing speed", "Adding reverb", "Measuring loudness", "Normalizing"}
    assert integrated_lufs(dst) == pytest.approx(-14.0, abs=0.7)


def test_pitch_lock_keeps_sample_rate_path(tmp_path):
    dst, _, _ = run(tmp_path, AudioFx(normalize=False, trim_silence=False, speed=1.25, pitch_lock=True), fmt="m4a")
    meta = ffprobe.probe_file(str(dst))
    assert ffprobe.audio_stream(meta)["codec_name"] == "aac"
    assert float(meta["format"]["duration"]) == pytest.approx(10.5 / 1.25, abs=0.1)


def test_cancel_stops_and_raises(tmp_path):
    src = make_source(tmp_path / "src.wav", body=60)
    cancel = threading.Event()
    cancel.set()
    with pytest.raises(Cancelled):
        process_audio(src, tmp_path / "o.wav", "wav", AudioFx(), tmp_path / "work", cancel, lambda s, f: None)
    assert not (tmp_path / "o.wav").exists()
