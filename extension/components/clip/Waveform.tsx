/**
 * Waveform timeline: peaks on a canvas, In/Out handles as real DOM sliders
 * (keyboard + touch), the video's playhead, and beat ticks when known.
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { beatStride, clamp, snapToFrame, timecode, type ClipMarks } from '@/lib/clip';
import styles from './waveform.module.css';

const HEIGHT = 92;
const BAR = 2;
const GAP = 1;

export interface View {
  start: number;
  end: number;
}

interface WaveformProps {
  peaks: number[] | null;
  duration: number;
  marks: ClipMarks;
  playhead: number | null;
  beats: number[];
  downbeats?: number[];
  view: View;
  fps: number;
  /** Maps a raw time to where a handle may land (frame + optional beat snapping). */
  snap: (t: number) => number;
  onMarks: (marks: ClipMarks, final: boolean) => void;
  onSeek: (t: number) => void;
  onActive: (which: 'in' | 'out') => void;
}

export function Waveform({ peaks, duration, marks, playhead, beats, downbeats = [], view, fps, snap, onMarks, onSeek, onActive }: WaveformProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const drag = useRef<'in' | 'out' | null>(null);
  const span = Math.max(0.001, view.end - view.start);
  const toX = (t: number) => ((t - view.start) / span) * width;
  const toT = (x: number) => clamp(view.start + (x / Math.max(1, width)) * span, 0, duration);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Draw peaks for the current view.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !width) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = HEIGHT * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, HEIGHT);
    const mid = HEIGHT / 2;
    const inside = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    inside.addColorStop(0, '#3f74ff');
    inside.addColorStop(1, '#2458e6');
    const bars = Math.floor(width / (BAR + GAP));
    for (let i = 0; i < bars; i++) {
      const x = i * (BAR + GAP);
      const t0 = view.start + (x / width) * span;
      const t1 = view.start + ((x + BAR + GAP) / width) * span;
      let peak = 0.04;
      if (peaks && peaks.length && duration > 0) {
        const a = Math.floor((t0 / duration) * peaks.length);
        const b = Math.max(a + 1, Math.ceil((t1 / duration) * peaks.length));
        for (let k = Math.max(0, a); k < Math.min(peaks.length, b); k++) peak = Math.max(peak, peaks[k]! / 255);
      }
      const h = Math.max(2, peak * (HEIGHT - 10));
      const tm = (t0 + t1) / 2;
      const within = marks.in !== null && marks.out !== null && tm >= marks.in && tm <= marks.out;
      ctx.fillStyle = within ? inside : peaks ? 'rgba(36, 88, 230, 0.26)' : 'rgba(36, 88, 230, 0.12)';
      ctx.beginPath();
      ctx.roundRect(x, mid - h / 2, BAR, h, 1);
      ctx.fill();
    }
  }, [peaks, width, view.start, view.end, span, duration, marks.in, marks.out]);

  const commit = (which: 'in' | 'out', t: number, final: boolean) => {
    const v = snap(t);
    if (which === 'in') {
      const out = marks.out !== null && marks.out - v < 0.05 ? null : marks.out;
      onMarks({ in: v, out }, final);
    } else {
      if (marks.in !== null && v - marks.in < 0.05) return;
      onMarks({ in: marks.in ?? 0, out: v }, final);
    }
  };

  const onHandleDown = (which: 'in' | 'out') => (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = which;
    onActive(which);
  };

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || !wrapRef.current) return;
    const rect = wrapRef.current.getBoundingClientRect();
    commit(drag.current, toT(e.clientX - rect.left), false);
  };

  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || !wrapRef.current) return;
    const rect = wrapRef.current.getBoundingClientRect();
    const which = drag.current;
    drag.current = null;
    const t = snap(toT(e.clientX - rect.left));
    commit(which, t, true);
    onSeek(t);
  };

  const onBackgroundDown = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current || !wrapRef.current) return;
    const rect = wrapRef.current.getBoundingClientRect();
    onSeek(snapToFrame(toT(e.clientX - rect.left), fps));
  };

  const onHandleKey = (which: 'in' | 'out') => (e: KeyboardEvent<HTMLDivElement>) => {
    const value = marks[which];
    if (value === null) return;
    const frame = fps > 0 ? 1 / fps : 1 / 30;
    const step = e.shiftKey ? 1 : frame;
    const next = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? value - step : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? value + step : null;
    if (next === null) return;
    e.preventDefault();
    onActive(which);
    commit(which, snapToFrame(clamp(next, 0, duration), fps), true);
    onSeek(snapToFrame(clamp(next, 0, duration), fps));
  };

  const handle = (which: 'in' | 'out') => {
    const value = marks[which];
    if (value === null || value < view.start || value > view.end) return null;
    return (
      <div
        role="slider"
        tabIndex={0}
        aria-label={which === 'in' ? 'Clip In' : 'Clip Out'}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration * 100) / 100}
        aria-valuenow={Math.round(value * 100) / 100}
        aria-valuetext={timecode(value)}
        className={`${styles.handle} ${which === 'in' ? styles.handleIn : styles.handleOut}`}
        style={{ left: toX(value) }}
        onPointerDown={onHandleDown(which)}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => (drag.current = null)}
        onKeyDown={onHandleKey(which)}
        onFocus={() => onActive(which)}
      >
        <span className={styles.grip} />
        <span className={styles.line} />
      </div>
    );
  };

  const region =
    marks.in !== null && marks.out !== null ? (
      <div className={styles.region} style={{ left: toX(Math.max(marks.in, view.start)), width: Math.max(0, toX(Math.min(marks.out, view.end)) - toX(Math.max(marks.in, view.start))) }} />
    ) : null;

  const visibleBeats = beats.filter((b) => b >= view.start && b <= view.end);
  // Thin to every 2nd/4th/8th/16th… beat so ticks stay ≥ 8 px apart and land on bars/phrases.
  const tickEvery = beatStride(visibleBeats.length, width);
  const downSet = new Set(downbeats.map((d) => d.toFixed(2)));

  return (
    <div className={styles.wrap}>
      <div ref={wrapRef} className={styles.stage} onPointerDown={onBackgroundDown} onPointerMove={onMove} onPointerUp={onUp}>
        {region}
        <canvas ref={canvasRef} className={styles.canvas} style={{ height: HEIGHT }} aria-hidden="true" />
        {playhead !== null && playhead >= view.start && playhead <= view.end ? (
          <div className={styles.playhead} style={{ left: toX(playhead) }} aria-hidden="true" />
        ) : null}
        {handle('in')}
        {handle('out')}
      </div>
      <div className={styles.beats} aria-hidden="true">
        {visibleBeats
          .filter((_, i) => i % tickEvery === 0)
          .map((b) => (
            <span key={b} className={`${styles.beat} ${downSet.has(b.toFixed(2)) ? styles.downbeat : ''}`} style={{ left: toX(b) }} />
          ))}
      </div>
    </div>
  );
}
