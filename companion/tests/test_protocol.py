import io
import struct

import pytest

from protocol import MAX_TO_EXTENSION, FrameTooLarge, encode_frame, read_frame


def test_round_trip_unicode():
    msg = {"type": "result", "id": "1", "data": {"title": "Café 🎧"}}
    assert read_frame(io.BytesIO(encode_frame(msg))) == msg


def test_header_is_native_little_endian_length():
    frame = encode_frame({"a": 1})
    (length,) = struct.unpack("<I", frame[:4])
    assert length == len(frame) - 4


def test_multiple_frames_in_one_stream():
    stream = io.BytesIO(encode_frame({"n": 1}) + encode_frame({"n": 2}))
    assert read_frame(stream) == {"n": 1}
    assert read_frame(stream) == {"n": 2}
    assert read_frame(stream) is None


def test_eof_and_truncated_frame_return_none():
    assert read_frame(io.BytesIO(b"")) is None
    assert read_frame(io.BytesIO(b"\x10\x00")) is None
    assert read_frame(io.BytesIO(struct.pack("=I", 50) + b'{"a":')) is None


def test_outgoing_cap_is_enforced():
    with pytest.raises(FrameTooLarge):
        encode_frame({"blob": "x" * MAX_TO_EXTENSION})


def test_non_object_frame_rejected():
    with pytest.raises(ValueError):
        read_frame(io.BytesIO(struct.pack("=I", 2) + b"[]"))


def test_live_pipe_reads_use_single_raw_read():
    class LivePipe(io.BytesIO):
        def read(self, n=-1):
            raise AssertionError('Buffered read would wait for more pipe input')
        def read1(self, n=-1):
            return super().read(n)
    msg = {'id': '1', 'type': 'hello'}
    assert read_frame(LivePipe(encode_frame(msg))) == msg
