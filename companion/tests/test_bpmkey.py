"""BPM + key on synthetic fixtures (real librosa)."""

import numpy as np
import pytest
import soundfile as sf

from analysis.bpmkey import RATE, analyse_file, analyse_samples, rank_keys
from media.tools import tool_paths

NOTE_HZ = {"C": 261.63, "E": 329.63, "G": 392.00, "A": 220.00, "F": 174.61, "Ab": 207.65, "D": 293.66, "B": 246.94}


def chord_with_clicks(notes, bpm=120.0, seconds=24.0, sr=RATE):
    t = np.arange(int(sr * seconds)) / sr
    y = sum(0.12 * np.sin(2 * np.pi * NOTE_HZ[n] * t) for n in notes)
    click = np.exp(-np.arange(int(0.03 * sr)) / (0.004 * sr)) * np.random.default_rng(0).standard_normal(int(0.03 * sr))
    period = 60.0 / bpm
    for k in range(int(seconds / period)):
        i = int(k * period * sr)
        y[i:i + click.size] += 0.8 * click[: max(0, min(click.size, y.size - i))]
    return y.astype(np.float32)


def test_rank_keys_on_pure_profiles():
    c_major = np.zeros(12)
    c_major[[0, 4, 7]] = 1.0
    assert rank_keys(c_major)[0][1] == "C major"
    a_minor = np.zeros(12)
    a_minor[[9, 0, 4]] = 1.0
    a_minor[9] = 1.5  # tonic weight
    assert rank_keys(a_minor)[0][1] == "A minor"


def test_bpm_and_key_c_major_120():
    result = analyse_samples(chord_with_clicks(["C", "E", "G"], bpm=120))
    assert result["bpm"] == pytest.approx(120, abs=2)
    assert result["key"] == "C major"
    beats = np.diff(result["beats"])
    assert np.median(beats) == pytest.approx(0.5, abs=0.02)


def test_bpm_and_key_f_minor_95():
    result = analyse_samples(chord_with_clicks(["F", "Ab", "C"], bpm=95))
    assert result["bpm"] == pytest.approx(95, abs=2) or result["bpm"] == pytest.approx(190, abs=4)
    assert result["key"] == "F minor"
    assert result["altKey"] is not None


def test_silence_has_no_bpm():
    result = analyse_samples(np.zeros(RATE * 5, dtype=np.float32))
    assert result["bpm"] is None and result["beats"] == []


@pytest.mark.skipif(not tool_paths().ffmpeg, reason="needs ffmpeg")
def test_analyse_file_decodes_any_container(tmp_path):
    path = tmp_path / "fixture.wav"
    sf.write(str(path), chord_with_clicks(["C", "E", "G"], seconds=12), RATE)
    result = analyse_file(path)
    assert result["v"] == 1
    assert result["key"] == "C major"
    assert result["bpm"] == pytest.approx(120, abs=2)


def test_bpm_from_beats_ignores_a_dropped_beat():
    from analysis.bpmkey import bpm_from_beats

    beats = np.arange(0, 20, 0.5)
    beats = np.delete(beats, 10)  # one missed beat = one double-length interval
    assert bpm_from_beats(beats) == pytest.approx(120, abs=0.01)
    assert bpm_from_beats(np.array([0.0, 0.5])) is None


def test_beat_cleanup_merges_double_detections():
    from analysis.beats import clean, merge_close

    assert merge_close([0.58, 0.66, 1.10, 1.18, 1.70], 0.18) == [0.62, 1.14, 1.7]
    beats = [0.12, 0.58, 0.66, 1.1, 1.18, 1.7, 2.24, 2.76, 3.22, 3.3, 3.74, 3.82]
    b, d = clean(beats, [1.7, 3.74, 3.82])
    gaps = [round(y - x, 2) for x, y in zip(b, b[1:])]
    assert all(0.4 < g < 0.6 for g in gaps), gaps
    assert d == [1.7, 3.78]
