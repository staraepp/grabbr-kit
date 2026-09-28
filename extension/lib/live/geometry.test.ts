import { describe, expect, it } from 'vitest';
import { fitRect, MAX_OUTPUT_PIXELS, outputSize, pLabel, strengths } from './geometry';

describe('live upscale geometry', () => {
  it('letterboxes like object-fit: contain', () => {
    const r = fitRect({ width: 1000, height: 1000 }, 1920, 1080);
    expect(r.left).toBeCloseTo(0);
    expect(r.top).toBeCloseTo(218.75);
    expect(r.width).toBeCloseTo(1000);
    expect(r.height).toBeCloseTo(562.5);
    expect(fitRect({ width: 1000, height: 500 }, 1080, 1920).width).toBeCloseTo(281.25);
    expect(fitRect({ width: 400, height: 300 }, 0, 0)).toEqual({ left: 0, top: 0, width: 400, height: 300 });
  });

  it('handles the other object-fit modes', () => {
    const cover = fitRect({ width: 432, height: 768 }, 1024, 576, 'cover');
    expect(cover.height).toBeCloseTo(768);
    expect(cover.width).toBeCloseTo(1365.33, 1);
    expect(cover.left).toBeCloseTo((432 - 1365.33) / 2, 1);
    expect(fitRect({ width: 400, height: 300 }, 100, 100, 'fill')).toEqual({ left: 0, top: 0, width: 400, height: 300 });
    expect(fitRect({ width: 400, height: 300 }, 100, 100, 'none')).toEqual({ left: 150, top: 100, width: 100, height: 100 });
    expect(fitRect({ width: 400, height: 300 }, 100, 100, 'scale-down').width).toBe(100);
    expect(fitRect({ width: 400, height: 300 }, 800, 800, 'scale-down').width).toBe(300);
  });

  it('renders at device pixels, capped at 4K area, never below the source', () => {
    expect(outputSize({ width: 1280, height: 720 }, 2, { width: 1280, height: 720 })).toEqual({ width: 2560, height: 1440, scale: 2 });
    const big = outputSize({ width: 3000, height: 1688 }, 2, { width: 1920, height: 1080 });
    expect(big.width * big.height).toBeLessThanOrEqual(MAX_OUTPUT_PIXELS);
    expect(outputSize({ width: 320, height: 180 }, 1, { width: 1920, height: 1080 })).toEqual({ width: 1920, height: 1080, scale: 1 });
  });

  it('scales strengths with the factor and labels sizes', () => {
    expect(strengths(1).push).toBeCloseTo(1 / 6);
    expect(strengths(4)).toEqual({ push: 0.35, refine: 1 });
    expect(pLabel(1280, 720)).toBe('720p');
    expect(pLabel(1080, 1920)).toBe('1080p');
  });
});
