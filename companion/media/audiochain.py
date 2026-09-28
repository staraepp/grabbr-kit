"""Runs the audio tools on a downloaded file (see media/audiofx.py for the pure parts).

Intermediates are 32-bit float WAV in the job's temp dir; only the final encode is
lossy (MP3/M4A) or 24-bit (WAV). Every ffmpeg call is cancelable and reports progress.
"""

from __future__ import annotations

import logging
import subprocess
import threading
import time
from collections.abc import Callable
from pathlib import Path

import numpy as np

from media import ffprobe
from media.audiofx import (
    OUTPUT_RATE,
    AudioFx,
    encoder_args,
    fade_filters,
    loudnorm_apply_filter,
    loudnorm_measure_filter,
    measurable,
    parse_loudnorm,
    parse_silence,
    reverb_params,
    silencedetect_filter,
    speed_filter,
)
from media.tools import tool_paths

log = logging.getLogger(__name__)

Report = Callable[[str, float], None]  # (stage, 0..1 within the chain)


class Cancelled(Exception):
    pass


def run_ffmpeg(args: list[str], cancel: threading.Event, *, work: Path, expected: float | None, on_fraction: Callable[[float], None] | None = None) -> str:
    """ffmpeg with argv (never a shell). Polls for cancel; reads -progress for a fraction. Returns stderr."""
    ffmpeg = tool_paths().ffmpeg or "ffmpeg"
    progress = work / "ffmpeg.progress"
    errlog = work / "ffmpeg.stderr"
    progress.unlink(missing_ok=True)
    cmd = [ffmpeg, "-hide_banner", "-nostats", "-nostdin", "-y", "-progress", str(progress), *args]
    with errlog.open("w", encoding="utf-8") as err:
        proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=err)
        try:
            while proc.poll() is None:
                if cancel.is_set():
                    proc.kill()
                    proc.wait()
                    raise Cancelled()
                if on_fraction and expected:
                    t = _progress_seconds(progress)
                    if t is not None:
                        on_fraction(min(1.0, t / expected))
                time.sleep(0.2)
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
    stderr = errlog.read_text("utf-8", errors="replace")
    if proc.returncode != 0:
        tail = "\n".join(stderr.strip().splitlines()[-4:])
        raise RuntimeError(f"ffmpeg failed: {tail or proc.returncode}")
    return stderr


def _progress_seconds(path: Path) -> float | None:
    try:
        text = path.read_text("utf-8", errors="replace")
    except OSError:
        return None
    for line in reversed(text.splitlines()):
        if line.startswith("out_time_us=") or line.startswith("out_time_ms="):  # both are µs
            try:
                return int(line.split("=", 1)[1]) / 1e6
            except ValueError:
                return None
    return None


def _audio_info(path: Path) -> tuple[int, int, float]:
    meta = ffprobe.probe_file(str(path))
    stream = ffprobe.audio_stream(meta) or {}
    rate = int(stream.get("sample_rate") or OUTPUT_RATE)
    channels = int(stream.get("channels") or 2)
    try:
        dur = float(stream.get("duration") or meta["format"]["duration"])
    except (KeyError, TypeError, ValueError):
        dur = 0.0
    return rate, channels, dur


def apply_reverb(src: Path, dst: Path, amount: float, cancel: threading.Event, on_fraction: Callable[[float], None]) -> None:
    """pedalboard Reverb, streamed in blocks (constant memory), with the tail let ring out.

    pedalboard returns exactly as many samples as it gets, so the tail is produced by
    feeding silence until the output drops below -70 dBFS (max 8 s).
    """
    import soundfile as sf
    from pedalboard import Pedalboard, Reverb

    board = Pedalboard([Reverb(**reverb_params(amount))])
    with sf.SoundFile(str(src)) as fin, sf.SoundFile(str(dst), "w", samplerate=fin.samplerate, channels=fin.channels, subtype="FLOAT") as fout:
        sr, ch, total = fin.samplerate, fin.channels, max(1, fin.frames)
        block = sr * 2
        done = 0
        for chunk in fin.blocks(blocksize=block, dtype="float32", always_2d=True):
            if cancel.is_set():
                raise Cancelled()
            out = board(chunk.T.copy(), sr, reset=False)
            fout.write(out.T)
            done += chunk.shape[0]
            on_fraction(done / total)
        quiet = 10 ** (-70 / 20)
        silence = np.zeros((ch, sr // 2), dtype=np.float32)
        for _ in range(16):  # up to 8 s of tail
            out = board(silence, sr, reset=False)
            fout.write(out.T)
            if float(np.max(np.abs(out))) < quiet:
                break


def process_audio(src: Path, dst: Path, fmt: str, fx: AudioFx, work: Path, cancel: threading.Event, report: Report) -> dict[str, object]:
    """Decode -> trim -> speed -> reverb -> fades -> loudnorm (2-pass) + 48 kHz -> encode to `dst`.

    Returns what happened (for logs and tests): trim points, loudness stats, normalization type.
    """
    work.mkdir(parents=True, exist_ok=True)
    notes: dict[str, object] = {}
    src_rate, src_channels, src_dur = _audio_info(src)
    channels = min(2, max(1, src_channels))

    # Weights of each step in the chain's share of the progress bar.
    steps = ["decode"]
    if fx.trim_silence or fx.retimes:
        steps.append("shape")
    if fx.reverb > 0:
        steps.append("reverb")
    if fx.normalize:
        steps.append("measure")
    steps.append("encode")
    share = 1.0 / len(steps)

    def reporter(step: str, stage: str) -> Callable[[float], None]:
        base = steps.index(step) * share

        def on_fraction(f: float) -> None:
            report(stage, base + share * max(0.0, min(1.0, f)))

        on_fraction(0.0)
        return on_fraction

    # 1. decode to float WAV (and find silence while we're at it)
    decoded = work / "decoded.wav"
    af = [silencedetect_filter()] if fx.trim_silence else []
    stderr = run_ffmpeg(
        ["-i", str(src), "-vn", "-ac", str(channels), *(["-af", ",".join(af)] if af else []), "-c:a", "pcm_f32le", str(decoded)],
        cancel, work=work, expected=src_dur or None, on_fraction=reporter("decode", "Decoding audio"),
    )
    rate, _, dur = _audio_info(decoded)
    current = decoded

    # 2. trim + speed
    if "shape" in steps:
        filters: list[str] = []
        if fx.trim_silence:
            start, end = parse_silence(stderr, dur)
            notes["trim"] = [start, end]
            if start > 0 or end < dur:
                filters += [f"atrim=start={start}:end={end}", "asetpts=PTS-STARTPTS"]
                dur = end - start
        sf_ = speed_filter(fx.speed, fx.pitch_lock, rate)
        if sf_:
            filters.append(sf_)
            dur = dur / fx.speed
        stage = "Changing speed" if fx.retimes else "Trimming silence"
        on_fraction = reporter("shape", stage)
        if filters:
            shaped = work / "shaped.wav"
            run_ffmpeg(["-i", str(current), "-af", ",".join(filters), "-c:a", "pcm_f32le", str(shaped)], cancel, work=work, expected=dur, on_fraction=on_fraction)
            current = shaped

    # 3. reverb
    if fx.reverb > 0:
        reverbed = work / "reverb.wav"
        apply_reverb(current, reverbed, fx.reverb, cancel, reporter("reverb", "Adding reverb"))
        current = reverbed

    _, _, dur = _audio_info(current)
    fades = fade_filters(fx.fade_in, fx.fade_out, dur)

    # 4. loudness: measure (with the fades in place, so they count), then apply linearly
    final_filters = list(fades)
    stats: dict[str, str] = {}
    if fx.normalize:
        measured = run_ffmpeg(
            ["-i", str(current), "-af", ",".join([*fades, loudnorm_measure_filter()]), "-f", "null", "-"],
            cancel, work=work, expected=dur, on_fraction=reporter("measure", "Measuring loudness"),
        )
        stats = parse_loudnorm(measured)
        notes["measured"] = stats
        if measurable(stats):
            final_filters.append(loudnorm_apply_filter(stats))
        else:
            log.warning("loudnorm: input is silent (%s); skipping normalization", stats.get("input_i"))
        final_filters.append(f"aresample={OUTPUT_RATE}")  # loudnorm upsamples to 192 kHz internally
    elif fx.reverb > 0:
        final_filters.append("alimiter=limit=0.98:level=false")  # reverb can push float past 0 dBFS

    # 5. encode
    enc = run_ffmpeg(
        ["-i", str(current), *(["-af", ",".join(final_filters)] if final_filters else []),
         *(["-ar", str(OUTPUT_RATE)] if fx.normalize else []), *encoder_args(fmt), "-map_metadata", "-1", str(dst)],
        cancel, work=work, expected=dur, on_fraction=reporter("encode", "Normalizing" if fx.normalize else "Encoding"),
    )
    if fx.normalize and measurable(stats):
        try:
            applied = parse_loudnorm(enc)
            notes["normalization"] = applied.get("normalization_type")
            notes["output_i"] = applied.get("output_i")
        except ValueError:
            pass
    report("Saving", 1.0)
    log.info("audio chain %s: %s", fx, notes)
    return notes
