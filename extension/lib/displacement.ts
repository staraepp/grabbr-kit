/**
 * Displacement maps for real liquid-glass refraction (refs/1.txt §1, after kube.io).
 *
 * The glass is a rounded rect whose rim is a "bezel": height 0 at the edge rising to 1 where
 * the flat interior starts (squircle profile, Apple-like). Refraction pushes backdrop pixels
 * along the edge normal in proportion to the bezel's slope, so the middle stays sharp and only
 * the rim bends. The vector field is stored in R (x) and G (y), 128 = no shift.
 */

export interface MapSpec {
  width: number;
  height: number;
  radius: number;
  /** rim width in px */
  bezel: number;
}

/** Squircle height profile: 0 at the outer edge (t = 0), 1 at the interior (t = 1). */
export function bezelHeight(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return Math.pow(1 - Math.pow(1 - c, 4), 0.25);
}

/** The squircle's slope is infinite at the very edge; the push plateaus over the outer 12%. */
const PEAK_T = 0.12;

function slope(t: number): number {
  const d = 0.01;
  return (bezelHeight(Math.min(1, t + d)) - bezelHeight(t)) / d;
}

/** RGBA pixels (width × height × 4) of the displacement map. Pure, so it's testable without a canvas. */
export function displacementPixels({ width: w, height: h, radius, bezel }: MapSpec): Uint8ClampedArray<ArrayBuffer> {
  const data = new Uint8ClampedArray(w * h * 4);
  const r = Math.min(radius, w / 2, h / 2);
  const hw = w / 2 - r;
  const hh = h / 2 - r;
  const peak = slope(PEAK_T);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x + 0.5 - w / 2;
      const dy = y + 0.5 - h / 2;
      const px = Math.abs(dx) - hw;
      const py = Math.abs(dy) - hh;
      const qx = Math.max(px, 0);
      const qy = Math.max(py, 0);
      // signed distance to the rounded rect (negative inside)
      const sdf = Math.hypot(qx, qy) + Math.min(Math.max(px, py), 0) - r;
      const inside = -sdf;
      let vx = 0;
      let vy = 0;
      if (inside > 0 && inside < bezel) {
        let nx: number;
        let ny: number;
        if (qx > 0 && qy > 0) {
          const l = Math.hypot(qx, qy);
          nx = qx / l;
          ny = qy / l;
        } else if (px > py) {
          nx = 1;
          ny = 0;
        } else {
          nx = 0;
          ny = 1;
        }
        nx *= Math.sign(dx) || 1;
        ny *= Math.sign(dy) || 1;
        const m = Math.min(1, slope(inside / bezel) / peak);
        vx = nx * m;
        vy = ny * m;
      }
      const i = (y * w + x) * 4;
      data[i] = Math.round(128 + vx * 127);
      data[i + 1] = Math.round(128 + vy * 127);
      data[i + 2] = 128;
      data[i + 3] = 255;
    }
  }
  return data;
}

/** feDisplacementMap scale for a bezel: negative = magnifying lens (content pulled inward at the rim). */
export function displacementScale(bezel: number, strength = 1): number {
  return -Math.round(bezel * 1.4 * strength);
}

export const mapKey = (s: MapSpec) => `${s.width}x${s.height}r${s.radius}b${s.bezel}`;

const cache = new Map<string, string>();
const CACHE_MAX = 24;

/** PNG data URL of the map, cached by size (maps only change when geometry does). */
export function displacementMapUrl(spec: MapSpec): string {
  const key = mapKey(spec);
  const hit = cache.get(key);
  if (hit) return hit;
  const canvas = document.createElement('canvas');
  canvas.width = spec.width;
  canvas.height = spec.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.putImageData(new ImageData(displacementPixels(spec), spec.width, spec.height), 0, 0);
  const url = canvas.toDataURL('image/png'); // lossless: lossy noise would move the 128 neutral
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, url);
  return url;
}

/** `useId()` returns ":r1:"; colons break `url(#…)`. */
export function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '');
}
