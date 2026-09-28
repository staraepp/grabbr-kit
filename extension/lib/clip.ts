/** Clip range math (pure). Mirror of companion/media/ranges.py where they overlap. */

export interface ClipMarks {
  in: number | null;
  out: number | null;
}

export const EMPTY_MARKS: ClipMarks = { in: null, out: null };
export const MIN_CLIP = 0.05;

export function clamp(t: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, t));
}

/** Nearest frame boundary; fps may be fractional (29.97). */
export function snapToFrame(t: number, fps: number): number {
  if (!(fps > 0)) return t;
  return Math.round(Math.round(t * fps) / fps * 1e6) / 1e6;
}

/** Nearest beat within `tolerance` seconds (else unchanged). */
export function snapToBeat(t: number, beats: readonly number[], tolerance = 0.25): number {
  let best = t;
  let dist = tolerance;
  for (const b of beats) {
    const d = Math.abs(b - t);
    if (d <= dist) {
      dist = d;
      best = b;
    }
  }
  return best;
}

/**
 * Start of the frame that is on screen at time t. A video element reports a
 * time somewhere inside the displayed frame (e.g. 10.009 s at 60 fps shows the
 * frame that starts at 10.000), so marks round down, not to nearest.
 */
export function frameFloor(t: number, fps: number): number {
  if (!(fps > 0)) return t;
  return Math.round((Math.floor(t * fps + 1e-3) / fps) * 1e6) / 1e6;
}

export type Nudge = '-1f' | '-1s' | '+1s' | '+1f';

export function nudge(t: number, step: Nudge, fps: number, duration: number | null): number {
  const frame = fps > 0 ? 1 / fps : 1 / 30;
  const delta = { '-1f': -frame, '+1f': frame, '-1s': -1, '+1s': 1 }[step];
  const next = snapToFrame(t + delta, fps);
  return clamp(next, 0, duration ?? Number.POSITIVE_INFINITY);
}

/** Apply "mark In at t": an Out that would end up before In is cleared. */
export function markIn(marks: ClipMarks, t: number): ClipMarks {
  const out = marks.out !== null && marks.out - t >= MIN_CLIP ? marks.out : null;
  return { in: t, out };
}

/** Apply "mark Out at t". Returns null when t isn't after In (caller shows a message). */
export function markOut(marks: ClipMarks, t: number): ClipMarks | null {
  if (marks.in !== null && t - marks.in < MIN_CLIP) return null;
  return { in: marks.in ?? 0, out: t };
}

export function isComplete(m: ClipMarks): m is { in: number; out: number } {
  return m.in !== null && m.out !== null && m.out - m.in >= MIN_CLIP;
}

export function clipLength(m: ClipMarks): number | null {
  return isComplete(m) ? m.out - m.in : null;
}

/** Final range sent to the companion: both ends on frame boundaries. */
export function rangeForExport(m: ClipMarks, fps: number, duration: number | null): { start: number; end: number } | null {
  if (!isComplete(m)) return null;
  const start = clamp(frameFloor(m.in, fps), 0, duration ?? Number.POSITIVE_INFINITY);
  const end = clamp(frameFloor(m.out, fps), 0, duration ?? Number.POSITIVE_INFINITY);
  return end - start >= MIN_CLIP ? { start, end } : null;
}

/** 72.6 -> "1:12.60", 3723.4 -> "1:02:03.40" */
export function timecode(t: number | null | undefined): string {
  if (t === null || t === undefined || !Number.isFinite(t)) return '–:––.––';
  const total = Math.max(0, t);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total - h * 3600 - m * 60;
  const ss = s.toFixed(2).padStart(5, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Smallest power-of-two stride that keeps `count` beat ticks at least `minGap` px apart across `width`. */
export function beatStride(count: number, width: number, minGap = 8): number {
  const fits = Math.max(1, Math.floor(width / minGap));
  let stride = 1;
  while (count / stride > fits) stride *= 2;
  return stride;
}
