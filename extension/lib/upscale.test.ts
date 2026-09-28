import { describe, expect, it } from 'vitest';
import { formatLongDuration, planUpscale, resolveEngine, sourceSize } from './upscale';

const caps = { ncnn: true, ncnnDetailed: true, torch: true, torchDetailed: false, proresHw: true };

describe('resolveEngine', () => {
  it('prefers ncnn on auto and respects explicit picks', () => {
    expect(resolveEngine({ scale: 2, format: 'mp4', model: 'fast', engine: 'auto' }, caps)).toBe('ncnn');
    expect(resolveEngine({ scale: 2, format: 'mp4', model: 'fast', engine: 'torch' }, caps)).toBe('torch');
    expect(resolveEngine({ scale: 2, format: 'mp4', model: 'detailed', engine: 'torch' }, caps)).toBeNull();
    expect(resolveEngine({ scale: 2, format: 'mp4', model: 'detailed', engine: 'auto' }, { ...caps, ncnnDetailed: false, torchDetailed: true })).toBe('torch');
    expect(resolveEngine({ scale: 2, format: 'mp4', model: 'fast', engine: 'auto' }, undefined)).toBeNull();
  });
});

describe('planUpscale', () => {
  it('computes output size, frames and a time estimate', () => {
    const plan = planUpscale({ scale: 2, format: 'mp4', model: 'fast', engine: 'auto' }, 'ncnn', { width: 1280, height: 720, fps: 25, duration: 15 });
    expect(plan).toMatchObject({ width: 2560, height: 1440, frames: 375, tooBig: false });
    expect(plan.seconds).toBeCloseTo(300, 0);
    expect(planUpscale({ scale: 4, format: 'mp4', model: 'fast', engine: 'auto' }, 'ncnn', { width: 3840, height: 2160, fps: 30, duration: 1 }).tooBig).toBe(true);
  });
  it('formats long durations and guesses source sizes', () => {
    expect(formatLongDuration(40)).toBe('40 s');
    expect(formatLongDuration(300)).toBe('5 min');
    expect(formatLongDuration(3 * 3600 + 5 * 60)).toBe('3 h 05 min');
    expect(sourceSize(720, false)).toEqual({ width: 1280, height: 720 });
    expect(sourceSize(1080, true)).toEqual({ width: 1080, height: 1920 });
  });
});
