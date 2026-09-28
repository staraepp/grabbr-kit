import { describe, expect, it } from 'vitest';
import { formatLongDuration, planUpscale, resolveEngine, sourceSize } from './upscale';

import type { UpscaleOptions } from './protocol';

const caps = { ncnn: true, ncnnDetailed: true, torch: true, torchDetailed: false, proresHw: true };
const all = { ...caps, torchDetailed: true };
const o = (patch: Partial<UpscaleOptions>): UpscaleOptions => ({ scale: 2, format: 'mp4', model: 'fast', engine: 'auto', topazModel: null, ...patch });
const topaz = { detected: true, app: 'Topaz Video.app', usable: true, upscalers: [{ id: 'prob-4', label: 'Proteus (prob-4)' }] };

describe('resolveEngine', () => {
  it('auto: Fast on ncnn, Detailed on MPS, each falling back to the other', () => {
    expect(resolveEngine(o({}), all)).toBe('ncnn');
    expect(resolveEngine(o({ model: 'detailed' }), all)).toBe('torch');
    expect(resolveEngine(o({ model: 'detailed' }), caps)).toBe('ncnn'); // no MPS weights for Detailed
    expect(resolveEngine(o({}), { ...all, ncnn: false })).toBe('torch');
    expect(resolveEngine(o({}), undefined)).toBeNull();
  });
  it('respects explicit picks', () => {
    expect(resolveEngine(o({ engine: 'torch' }), caps)).toBe('torch');
    expect(resolveEngine(o({ model: 'detailed', engine: 'torch' }), caps)).toBeNull();
  });
  it('never picks Topaz on its own; needs a usable install and a listed model', () => {
    expect(resolveEngine(o({}), all, topaz)).toBe('ncnn');
    expect(resolveEngine(o({ engine: 'topaz', topazModel: 'prob-4' }), all, topaz)).toBe('topaz');
    expect(resolveEngine(o({ engine: 'topaz', topazModel: null }), all, topaz)).toBeNull();
    expect(resolveEngine(o({ engine: 'topaz', topazModel: 'zzz-1' }), all, topaz)).toBeNull();
    expect(resolveEngine(o({ engine: 'topaz', topazModel: 'prob-4' }), all, { ...topaz, usable: false })).toBeNull();
  });
});

describe('planUpscale', () => {
  it('computes output size, frames and a time estimate', () => {
    const plan = planUpscale(o({}), 'ncnn', { width: 1280, height: 720, fps: 25, duration: 15 });
    expect(plan).toMatchObject({ width: 2560, height: 1440, frames: 375, tooBig: false });
    expect(plan.seconds).toBeCloseTo(300, 0);
    expect(planUpscale(o({ scale: 4 }), 'ncnn', { width: 3840, height: 2160, fps: 30, duration: 1 }).tooBig).toBe(true);
    // Detailed on MPS: 7.8 s/frame at 720p, so 15 s of video is well over the 10-minute warning
    expect(planUpscale(o({ model: 'detailed' }), 'torch', { width: 1280, height: 720, fps: 25, duration: 15 }).seconds).toBeCloseTo(2925, 0);
    // Topaz: load time + per-frame, and 4× is much slower than 2×
    expect(planUpscale(o({ engine: 'topaz' }), 'topaz', { width: 1280, height: 720, fps: 25, duration: 15 }).seconds).toBeCloseTo(40.5, 1);
    expect(planUpscale(o({ engine: 'topaz', scale: 4 }), 'topaz', { width: 1280, height: 720, fps: 25, duration: 15 }).seconds).toBeGreaterThan(1000);
  });
  it('formats long durations and guesses source sizes', () => {
    expect(formatLongDuration(40)).toBe('40 s');
    expect(formatLongDuration(300)).toBe('5 min');
    expect(formatLongDuration(3 * 3600 + 5 * 60)).toBe('3 h 05 min');
    expect(sourceSize(720, false)).toEqual({ width: 1280, height: 720 });
    expect(sourceSize(1080, true)).toEqual({ width: 1080, height: 1920 });
  });
});
