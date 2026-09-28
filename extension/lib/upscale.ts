/** Upscale size / time estimates for the Tools tab (pure). */
import type { Capabilities, UpscaleOptions } from './protocol';

/**
 * Seconds per frame for a 1280×720 source, measured on the M2 Pro this was built on
 * (Phase 5 notes in HANDOFF.md). Time scales roughly with source pixels.
 */
const SECONDS_PER_720P_FRAME: Record<'ncnn' | 'torch', Record<UpscaleOptions['model'], number>> = {
  ncnn: { fast: 0.8, detailed: 17.5 },
  torch: { fast: 0.45, detailed: 7.8 },
};

export const MAX_OUTPUT_PIXELS = 7680 * 4320;

export type ResolvedEngine = 'ncnn' | 'torch' | null;

export function resolveEngine(o: UpscaleOptions, caps: Capabilities['upscale'] | undefined): ResolvedEngine {
  if (!caps) return null;
  const ncnn = o.model === 'fast' ? caps.ncnn : caps.ncnnDetailed;
  const torch = o.model === 'fast' ? caps.torch : caps.torchDetailed;
  if (o.engine === 'ncnn') return ncnn ? 'ncnn' : null;
  if (o.engine === 'torch') return torch ? 'torch' : null;
  return ncnn ? 'ncnn' : torch ? 'torch' : null;
}

export interface UpscalePlan {
  width: number;
  height: number;
  frames: number;
  seconds: number;
  tooBig: boolean;
}

export function planUpscale(o: UpscaleOptions, engine: 'ncnn' | 'torch', src: { width: number; height: number; fps: number; duration: number }): UpscalePlan {
  const width = Math.floor((src.width * o.scale) / 2) * 2;
  const height = Math.floor((src.height * o.scale) / 2) * 2;
  const frames = Math.max(1, Math.round(src.duration * (src.fps || 30)));
  const perFrame = SECONDS_PER_720P_FRAME[engine][o.model] * ((src.width * src.height) / (1280 * 720));
  return { width, height, frames, seconds: frames * perFrame, tooBig: width * height > MAX_OUTPUT_PIXELS };
}

/** Source size from its short side (what "1080p" means for yt-dlp), 16:9 or 9:16 when `vertical`. */
export function sourceSize(shortSide: number, vertical: boolean): { width: number; height: number } {
  const long = Math.round((shortSide * 16) / 9);
  return vertical ? { width: shortSide, height: long } : { width: long, height: shortSide };
}

export function formatLongDuration(seconds: number): string {
  if (seconds < 90) return `${Math.max(1, Math.round(seconds))} s`;
  const m = Math.round(seconds / 60);
  if (m < 90) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${String(m % 60).padStart(2, '0')} min`;
}
