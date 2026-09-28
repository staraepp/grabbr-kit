import { useEffect, useMemo, useRef, useState } from 'react';
import type { Bridge } from '@/lib/bridge';
import { clipLength, nudge, snapToBeat, snapToFrame, timecode, type ClipMarks, type Nudge } from '@/lib/clip';
import type { PlayheadInfo } from '@/lib/player';
import type { ProbeData } from '@/lib/protocol';
import type { ClipOutput, GrabPrefs } from '@/lib/settings';
import type { WaveformState } from '@/lib/hooks';
import { Segmented, Switch } from '../controls';
import { LiquidGlass } from '../LiquidGlass';
import styles from './clip.module.css';
import { Waveform, type View } from './Waveform';

const NUDGES: Nudge[] = ['-1f', '-1s', '+1s', '+1f'];

export interface ClipModeProps {
  bridge: Bridge;
  url: string;
  tabId: number | null;
  probe: ProbeData | null;
  wave: WaveformState;
  playhead: PlayheadInfo | null;
  marks: ClipMarks;
  prefs: GrabPrefs;
  onPrefs: (fn: (p: GrabPrefs) => GrabPrefs) => void;
  beats: number[];
  downbeats: number[];
  onError: (message: string) => void;
}

export function ClipMode({ bridge, url, tabId, probe, wave, playhead, marks: savedMarks, prefs, onPrefs, beats, downbeats, onError }: ClipModeProps) {
  const [draft, setDraft] = useState<ClipMarks | null>(null);
  const [active, setActive] = useState<'in' | 'out'>('in');
  const [zoom, setZoom] = useState<boolean | null>(null); // null = automatic
  const marks = draft ?? savedMarks;
  const fps = probe?.fps ?? 30;
  const duration = (wave.kind === 'ready' ? wave.data.duration : null) ?? probe?.duration ?? playhead?.duration ?? 0;
  const len = clipLength(marks);
  const seekTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const livePlayhead = playhead && playhead.url === url ? playhead.t : null;

  useEffect(() => setDraft(null), [savedMarks]);
  useEffect(() => setActive(savedMarks.out !== null ? 'out' : 'in'), [savedMarks.in, savedMarks.out]);

  // Automatic zoom: a clip shorter than a tenth of the video gets the zoomed view.
  const autoZoom = len !== null && duration > 0 && len < duration / 10;
  const zoomed = zoom ?? autoZoom;

  const view: View = useMemo(() => {
    if (zoomed && marks.in !== null && marks.out !== null) {
      const pad = Math.max(1, (marks.out - marks.in) * 0.15);
      return { start: Math.max(0, marks.in - pad), end: Math.min(duration, marks.out + pad) };
    }
    return { start: 0, end: duration || 1 };
  }, [zoomed, marks.in, marks.out, duration]);

  const snap = (t: number) => {
    const onBeat = prefs.snapToBeat && beats.length ? snapToBeat(t, beats) : t;
    return snapToFrame(onBeat, fps);
  };

  const save = (next: ClipMarks) => {
    setDraft(next);
    bridge.act({ type: 'set-marks', url, marks: next, tabId }).catch((e: unknown) => onError(String(e)));
  };

  const seek = (t: number) => {
    if (tabId === null) return;
    clearTimeout(seekTimer.current);
    seekTimer.current = setTimeout(() => void bridge.act({ type: 'seek', tabId, t }).catch(() => {}), 40);
  };

  const mark = (which: 'in' | 'out') => {
    if (tabId === null) return;
    setActive(which);
    bridge.act({ type: 'mark', which, tabId, url }).catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  };

  const doNudge = (step: Nudge) => {
    const value = marks[active];
    if (value === null) return;
    const next = nudge(value, step, fps, duration || null);
    const updated = active === 'in' ? { in: next, out: marks.out !== null && marks.out - next < 0.05 ? null : marks.out } : { in: marks.in, out: marks.in !== null && next - marks.in < 0.05 ? marks.out : next };
    save(updated);
    seek(next);
  };

  const waveReady = wave.kind === 'ready';

  return (
    <div className="flex flex-col gap-3">
      <LiquidGlass variant="hero" refract radius={18} className="flex flex-col gap-2 px-3 pt-3.5 pb-3" as="section" aria-label="Clip timeline">
        {wave.kind === 'error' ? (
          <p className="px-1 text-[12px] text-warm-text" role="alert">
            Couldn’t load the waveform: {wave.error.message}
          </p>
        ) : null}
        <div className={waveReady ? '' : styles.loading} aria-busy={!waveReady || undefined}>
          <Waveform
            peaks={waveReady ? wave.data.peaks : null}
            duration={duration || 1}
            marks={marks}
            playhead={livePlayhead}
            beats={beats}
            downbeats={downbeats}
            view={view}
            fps={fps}
            snap={snap}
            onMarks={(next, final) => (final ? save(next) : setDraft(next))}
            onSeek={seek}
            onActive={setActive}
          />
        </div>
        <div className="flex items-end gap-4 px-1">
          <Stat label="In" value={timecode(marks.in)} active={active === 'in'} />
          <Stat label="Out" value={timecode(marks.out)} active={active === 'out'} />
          <div className="ml-auto text-right">
            <p className="micro-label">Length</p>
            <p className="num text-[13px] font-semibold text-blue-text">{len !== null ? `${len.toFixed(2)}s` : '–'}</p>
          </div>
        </div>
        <div className="flex justify-between gap-2 px-1">
          <button type="button" className={styles.link} onClick={() => setZoom(!zoomed)} disabled={len === null} aria-pressed={zoomed}>
            {zoomed ? 'Show whole video' : 'Zoom to clip'}
          </button>
          {livePlayhead !== null ? <span className="num text-[11.5px] text-ink-2">Playhead {timecode(livePlayhead)}</span> : null}
        </div>
      </LiquidGlass>

      <LiquidGlass variant="glass" className="flex flex-col gap-3 p-3.5" as="section" aria-label="Clip controls">
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={styles.mark} onClick={() => mark('in')} disabled={tabId === null}>
            <span className={styles.markDot} aria-hidden="true" />
            Mark in
            <kbd className={styles.kbd} aria-label="Option Shift I">⌥⇧I</kbd>
          </button>
          <button type="button" className={styles.mark} onClick={() => mark('out')} disabled={tabId === null}>
            <span className={styles.markDot} aria-hidden="true" />
            Mark out
            <kbd className={styles.kbd} aria-label="Option Shift O">⌥⇧O</kbd>
          </button>
        </div>
        <div className="grid grid-cols-4 gap-1.5" role="group" aria-label={`Nudge ${active === 'in' ? 'In' : 'Out'}`}>
          {NUDGES.map((n) => (
            <button key={n} type="button" className={styles.nudge} onClick={() => doNudge(n)} disabled={marks[active] === null} aria-label={`Nudge ${active} ${n.replace('f', ' frame').replace('s', ' second')}`}>
              <span className="num">{n.replace('-', '−')}</span>
            </button>
          ))}
        </div>
        <Switch
          label="Snap to beat"
          description={beats.length ? 'Handles lock onto the nearest beat' : 'Available once BPM analysis has run'}
          checked={prefs.snapToBeat && beats.length > 0}
          disabled={!beats.length}
          onChange={(v) => onPrefs((p) => ({ ...p, snapToBeat: v }))}
        />
        <section className="mt-0.5 flex flex-col gap-2 border-t border-[var(--hairline)] pt-3.5">
          <h3 className="micro-label">Output</h3>
          <Segmented<ClipOutput>
            label="Clip output"
            value={prefs.clipOutput}
            options={[
              { value: 'video', label: `Video · ${prefs.video.quality === 'best' ? 'Best' : `${prefs.video.quality}p`}` },
              { value: 'wav', label: 'Audio · WAV' },
            ]}
            onChange={(clipOutput) => onPrefs((p) => ({ ...p, clipOutput }))}
          />
          {prefs.clipOutput === 'wav' ? (
            <p className="px-1 text-[11.5px] text-ink-2">
              {prefs.audio.normalize
                ? '−14 LUFS, 48 kHz. Speed, reverb and trim are skipped so it lines up with the video.'
                : 'Original level (Normalize is off in the Audio tab).'}
            </p>
          ) : null}
        </section>
      </LiquidGlass>
    </div>
  );
}

function Stat({ label, value, active }: { label: string; value: string; active: boolean }) {
  return (
    <div>
      <p className="micro-label" style={active ? { color: 'var(--warm-text)' } : undefined}>
        {label}
      </p>
      <p className="num text-[13px] font-medium text-ink">{value}</p>
    </div>
  );
}
