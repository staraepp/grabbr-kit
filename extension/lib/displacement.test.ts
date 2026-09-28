import { describe, expect, it } from 'vitest';
import { bezelHeight, displacementPixels, displacementScale, mapKey, safeId } from './displacement';

const at = (d: Uint8ClampedArray, w: number, x: number, y: number): [number, number, number, number] => {
  const i = (y * w + x) * 4;
  return [d[i]!, d[i + 1]!, d[i + 2]!, d[i + 3]!];
};

describe('displacement map', () => {
  const spec = { width: 120, height: 60, radius: 20, bezel: 12 };
  const d = displacementPixels(spec);

  it('is neutral (128,128) in the flat middle and outside the shape', () => {
    expect(at(d, 120, 60, 30)).toEqual([128, 128, 128, 255]);
    expect(at(d, 120, 0, 0)).toEqual([128, 128, 128, 255]); // outside the rounded corner
  });

  it('pushes along the outward normal on the rim, strongest at the edge', () => {
    const [rLeft] = at(d, 120, 1, 30);
    const [rRight] = at(d, 120, 118, 30);
    const [, gTop] = at(d, 120, 60, 1);
    const [, gBottom] = at(d, 120, 60, 58);
    expect(rLeft).toBeLessThan(128);
    expect(rRight).toBeGreaterThan(128);
    expect(gTop).toBeLessThan(128);
    expect(gBottom).toBeGreaterThan(128);
    const [rEdge] = at(d, 120, 118, 30);
    const [rInner] = at(d, 120, 110, 30);
    expect(Math.abs(rEdge - 128)).toBeGreaterThan(Math.abs(rInner - 128));
  });

  it('is symmetric', () => {
    const [rl] = at(d, 120, 3, 30);
    const [rr] = at(d, 120, 116, 30);
    expect(rl - 128).toBe(-(rr - 128));
  });

  it('has a squircle bezel and sane helpers', () => {
    expect(bezelHeight(0)).toBe(0);
    expect(bezelHeight(1)).toBe(1);
    expect(bezelHeight(0.5)).toBeGreaterThan(0.9);
    expect(displacementScale(12)).toBeLessThan(0);
    expect(mapKey(spec)).toBe('120x60r20b12');
    expect(safeId(':r1a:')).toBe('r1a');
  });
});
