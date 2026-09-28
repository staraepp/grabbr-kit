import { describe, expect, it } from 'vitest';
import { beatStride, clipLength, markIn, markOut, nudge, rangeForExport, snapToBeat, snapToFrame, timecode } from './clip';

describe('snapToFrame', () => {
  it('snaps to integer and fractional frame rates', () => {
    expect(snapToFrame(10.01, 30)).toBeCloseTo(10, 6);
    expect(snapToFrame(10.02, 30)).toBeCloseTo(10.033333, 5);
    expect(snapToFrame(1.0, 30000 / 1001)).toBeCloseTo(1.001, 3);
    expect(snapToFrame(5.5, 0)).toBe(5.5);
  });
});

describe('nudge', () => {
  it('moves by one frame or one second and clamps', () => {
    expect(nudge(10, '+1f', 60, 100)).toBeCloseTo(10 + 1 / 60, 6);
    expect(nudge(10, '-1s', 60, 100)).toBeCloseTo(9, 6);
    expect(nudge(0.2, '-1s', 30, 100)).toBe(0);
    expect(nudge(99.9, '+1s', 30, 100)).toBe(100);
  });
});

describe('snapToBeat', () => {
  const beats = [0.5, 1.0, 1.5, 2.0];
  it('snaps within tolerance only', () => {
    expect(snapToBeat(1.1, beats)).toBe(1.0);
    expect(snapToBeat(1.3, beats, 0.1)).toBe(1.3);
    expect(snapToBeat(1.26, beats)).toBe(1.5);
  });
});

describe('marks', () => {
  it('clears an Out that ends up before In', () => {
    expect(markIn({ in: null, out: 5 }, 8)).toEqual({ in: 8, out: null });
    expect(markIn({ in: null, out: 12 }, 8)).toEqual({ in: 8, out: 12 });
  });
  it('refuses an Out before In and defaults In to 0', () => {
    expect(markOut({ in: 10, out: null }, 9)).toBeNull();
    expect(markOut({ in: null, out: null }, 9)).toEqual({ in: 0, out: 9 });
  });
  it('computes length', () => {
    expect(clipLength({ in: 48.2, out: 72.6 })).toBeCloseTo(24.4, 6);
    expect(clipLength({ in: 48.2, out: null })).toBeNull();
  });
});

describe('rangeForExport', () => {
  it('puts a 0:10-0:20 clip exactly on frame boundaries', () => {
    const r = rangeForExport({ in: 10.004, out: 20.007 }, 60, 600);
    expect(r).not.toBeNull();
    expect(r!.end - r!.start).toBeCloseTo(10, 6);
  });
  it('uses the frame on screen: 10.009s at 60fps is frame 600 (10.000s)', () => {
    expect(rangeForExport({ in: 10.009, out: 20.012 }, 60, 600)).toEqual({ start: 10, end: 20 });
  });
  it('rejects incomplete or inverted marks', () => {
    expect(rangeForExport({ in: null, out: 3 }, 30, null)).toBeNull();
    expect(rangeForExport({ in: 3, out: 3.01 }, 30, null)).toBeNull();
  });
});

describe('timecode', () => {
  it('formats m:ss.cc and h:mm:ss.cc', () => {
    expect(timecode(72.6)).toBe('1:12.60');
    expect(timecode(48.2)).toBe('0:48.20');
    expect(timecode(3723.4)).toBe('1:02:03.40');
    expect(timecode(null)).toBe('–:––.––');
  });
});

describe('beatStride', () => {
  it('thins beats to powers of two', () => {
    expect(beatStride(20, 345)).toBe(1);
    expect(beatStride(400, 345)).toBe(16);
    expect(beatStride(60, 345)).toBe(2);
  });
});
