/** Pure sizing for the live upscale overlay (tested without a GPU). */

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Where a vw×vh frame lands inside the video element's box for its `object-fit` (centred, the
 * default `object-position`). With `cover` the picture overflows the box; the caller clips.
 */
export function fitRect(box: { width: number; height: number }, vw: number, vh: number, fit = 'contain'): Rect {
  if (!vw || !vh || !box.width || !box.height || fit === 'fill') return { left: 0, top: 0, width: box.width, height: box.height };
  const contain = Math.min(box.width / vw, box.height / vh);
  const scale = fit === 'cover' ? Math.max(box.width / vw, box.height / vh) : fit === 'none' ? 1 : fit === 'scale-down' ? Math.min(1, contain) : contain;
  const width = vw * scale;
  const height = vh * scale;
  return { left: (box.width - width) / 2, top: (box.height - height) / 2, width, height };
}

/** Largest output we render: 4K area. Bigger panels are drawn at 4K and stretched by CSS. */
export const MAX_OUTPUT_PIXELS = 3840 * 2160;

/**
 * Canvas pixel size: the picture's on-screen size in device pixels, capped at 4K area and
 * never below the source (then there's nothing to upscale, only refine).
 */
export function outputSize(css: { width: number; height: number }, dpr: number, source: { width: number; height: number }) {
  let w = Math.round(css.width * dpr);
  let h = Math.round(css.height * dpr);
  const area = w * h;
  if (area > MAX_OUTPUT_PIXELS) {
    const k = Math.sqrt(MAX_OUTPUT_PIXELS / area);
    w = Math.floor(w * k);
    h = Math.floor(h * k);
  }
  if (w < source.width || h < source.height) {
    w = source.width;
    h = source.height;
  }
  return { width: Math.max(1, w), height: Math.max(1, h), scale: source.width ? w / source.width : 1 };
}

/** Anime4K 0.9 strengths grow with the upscale factor: thin lines gently, refine edges firmly. */
export function strengths(scale: number): { push: number; refine: number } {
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  return { push: clamp(scale / 6, 0.1, 0.35), refine: clamp(scale / 2, 0.5, 1) };
}

/** Short side as a "p" label: 1280×720 → "720p", 1080×1920 → "1080p". */
export const pLabel = (w: number, h: number) => `${Math.min(w, h)}p`;
