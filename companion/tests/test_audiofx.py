import math

import pytest

from media.audiofx import (
    AudioFx,
    encoder_args,
    fade_filters,
    loudnorm_apply_filter,
    measurable,
    parse_audio_fx,
    parse_loudnorm,
    parse_silence,
    reverb_params,
    speed_filter,
)

# Real ffmpeg 8.0.1 output for 1 s silence + 2 s tone + 1.5 s silence
SILENCE_LOG = """\
[silencedetect @ 0x79cd40c420] silence_start: 0
[silencedetect @ 0x79cd40c420] silence_end: 1.000042 | silence_duration: 1.000042
[silencedetect @ 0x79cd40c420] silence_start: 3
[silencedetect @ 0x79cd40c420] silence_end: 4.5 | silence_duration: 1.5
"""


def test_parse_silence_trims_both_ends_with_margin():
    assert parse_silence(SILENCE_LOG, 4.5) == (0.95, 3.05)


def test_parse_silence_keeps_mid_song_pauses():
    log = SILENCE_LOG.replace("silence_start: 3", "silence_start: 2").replace("silence_end: 4.5 | silence_duration: 1.5", "silence_end: 2.6 | silence_duration: 0.6")
    # the pause at 2.0-2.6 ends before EOF, so nothing is trimmed at the tail
    assert parse_silence(log, 4.5) == (0.95, 4.5)


def test_parse_silence_open_run_at_eof_older_ffmpeg():
    log = "[silencedetect @ x] silence_start: 3.2\n"
    assert parse_silence(log, 5.0) == (0.0, 3.25)


def test_parse_silence_all_silent_is_left_alone():
    log = "[silencedetect @ x] silence_start: 0\n[silencedetect @ x] silence_end: 5 | silence_duration: 5\n"
    assert parse_silence(log, 5.0) == (0.0, 5.0)


def test_parse_silence_nothing_to_trim():
    assert parse_silence("", 12.0) == (0.0, 12.0)


def test_speed_filter_pitch_lock_vs_classic_slowed():
    assert speed_filter(1.0, False, 48000) is None
    assert speed_filter(0.85, True, 48000) == "atempo=0.85"
    assert speed_filter(0.85, False, 48000) == "asetrate=40800,aresample=48000"
    assert speed_filter(1.25, False, 44100) == "asetrate=55125,aresample=44100"


def test_reverb_mapping_is_monotonic_and_bounded():
    lo, mid, hi = reverb_params(0.0), reverb_params(0.35), reverb_params(1.0)
    assert lo["wet_level"] == 0 and lo["dry_level"] == 1
    assert lo["room_size"] < mid["room_size"] < hi["room_size"] <= 1
    assert 0.15 <= mid["wet_level"] <= 0.35
    assert reverb_params(7)["room_size"] == hi["room_size"]


def test_fades_never_overlap():
    assert fade_filters(0.5, 1.0, 10.0) == ["afade=t=in:st=0:d=0.500", "afade=t=out:st=9.000:d=1.000"]
    assert fade_filters(0, 0, 10.0) == []
    both = fade_filters(3, 3, 4.0)
    assert both == ["afade=t=in:st=0:d=2.000", "afade=t=out:st=2.000:d=2.000"]


LOUDNORM_LOG = """[Parsed_loudnorm_0 @ 0x1]
{
	"input_i" : "-23.54",
	"input_tp" : "-4.61",
	"input_lra" : "6.30",
	"input_thresh" : "-33.77",
	"output_i" : "-14.02",
	"output_tp" : "-1.00",
	"output_lra" : "5.90",
	"output_thresh" : "-24.20",
	"normalization_type" : "linear",
	"target_offset" : "0.02"
}
"""


def test_loudnorm_two_pass_filter():
    stats = parse_loudnorm("junk {not json}\n" + LOUDNORM_LOG)
    assert stats["input_i"] == "-23.54"
    assert measurable(stats)
    f = loudnorm_apply_filter(stats)
    assert f.startswith("loudnorm=I=-14:TP=-1:LRA=11:linear=true")
    assert ":measured_I=-23.54:measured_TP=-4.61:measured_LRA=6.30:measured_thresh=-33.77:offset=0.02" in f


def test_silent_input_is_not_measurable():
    stats = parse_loudnorm(LOUDNORM_LOG.replace('"-23.54"', '"-inf"'))
    assert not measurable(stats)
    with pytest.raises(ValueError):
        parse_loudnorm("no stats here")


def test_parse_defaults_and_labels():
    fx = parse_audio_fx({"format": "wav"})
    assert fx == AudioFx()
    assert fx.active
    assert not AudioFx(normalize=False, trim_silence=False).active
    slowed = parse_audio_fx({"speed": 0.85, "reverb": 0.35})
    assert slowed.suffix() == "(slowed 0.85x + reverb 35%)"
    assert AudioFx(speed=1.2, pitch_lock=True, normalize=False).label() == "1.2× pitch-locked"
    assert AudioFx().suffix() == ""


def test_encoder_args():
    assert encoder_args("wav") == ["-c:a", "pcm_s24le"]
    assert encoder_args("mp3")[-1] == "320k"
    assert "aac" in encoder_args("m4a")
    with pytest.raises(ValueError):
        encoder_args("flac")


def test_neutral_and_clip():
    fx = AudioFx(speed=0.8, reverb=0.3, fade_in=1.0)
    assert not fx.neutral().active
    assert fx.for_clip() == AudioFx(normalize=True, trim_silence=False)
    assert math.isclose(AudioFx(speed=0.5).speed, 0.5)
