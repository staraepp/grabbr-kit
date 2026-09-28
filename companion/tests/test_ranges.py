import pytest

from media.ranges import InvalidRange, clip_suffix, frames_between, parse_range, snap_to_frame, stamp, within_one_frame


def test_none_means_whole_video():
    assert parse_range(None) is None


def test_valid_range_rounds_to_ms():
    r = parse_range({"start": 10.00049, "end": 20.0})
    assert (r.start, r.end, r.duration) == (10.0, 20.0, 10.0)


@pytest.mark.parametrize(
    "raw",
    [{"start": 3, "end": 3}, {"start": 4, "end": 3}, {"start": -0.5, "end": 3}, {"start": None, "end": 3},
     {"start": True, "end": 3}, {"start": float("nan"), "end": 3}, {"start": 0, "end": 7 * 3600}, "10-20"],
)
def test_invalid(raw):
    with pytest.raises(InvalidRange):
        parse_range(raw)


def test_out_past_duration():
    with pytest.raises(InvalidRange):
        parse_range({"start": 0, "end": 30}, duration=19)
    assert parse_range({"start": 0, "end": 19.3}, duration=19)  # small slack for rounding


def test_snap_to_frame():
    assert snap_to_frame(10.01, 30) == pytest.approx(10.0)
    assert snap_to_frame(10.02, 30) == pytest.approx(10.033333, abs=1e-6)
    assert snap_to_frame(1.0, 30000 / 1001) == pytest.approx(1.001, abs=1e-3)
    assert snap_to_frame(5.5, 0) == 5.5


def test_frame_math_for_10s_at_60fps():
    assert frames_between(10, 20, 60) == 600
    assert within_one_frame(10.016, 10.0, 60)
    assert not within_one_frame(10.05, 10.0, 60)


def test_stamps_and_suffix():
    assert stamp(12.5) == "0m12.50s"
    assert stamp(3723.4) == "1h02m03.40s"
    assert clip_suffix(parse_range({"start": 48.2, "end": 72.6})) == "(clip 0m48.20s-1m12.60s)"
