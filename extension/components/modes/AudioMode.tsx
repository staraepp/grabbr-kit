import { AnimatePresence, motion } from 'motion/react';
import { AUDIO_FORMAT_LABEL, FADE_MAX, SPEED_MAX, SPEED_MIN, clampNumber, formatSpeed, fxName, hasAudioTools, semitones } from '@/lib/audio';
import { DEFAULT_AUDIO, type AudioFormat, type AudioOptions } from '@/lib/protocol';
import type { GrabPrefs } from '@/lib/settings';
import { Segmented, Slider, Stepper, Switch } from '../controls';
import { EASE_OUT } from '../motion';
import styles from './audio.module.css';

const FORMATS: readonly { value: AudioFormat; label: string; title: string }[] = [
  { value: 'wav', label: AUDIO_FORMAT_LABEL.wav, title: 'Uncompressed 24-bit, editor-ready' },
  { value: 'mp3', label: AUDIO_FORMAT_LABEL.mp3, title: 'MP3 at 320 kbps' },
  { value: 'm4a', label: AUDIO_FORMAT_LABEL.m4a, title: 'AAC. A straight copy of the original when every audio tool is off' },
];

const fadeLabel = (v: number) => (v === 0 ? 'Off' : `${v}s`);

export function AudioMode({
  prefs,
  onPrefs,
  reverbAvailable = true,
}: {
  prefs: GrabPrefs;
  onPrefs: (fn: (p: GrabPrefs) => GrabPrefs) => void;
  reverbAvailable?: boolean;
}) {
  const a = prefs.audio;
  const set = (patch: Partial<AudioOptions>) => onPrefs((p) => ({ ...p, audio: { ...p.audio, ...patch } }));
  const badge = fxName(a);
  const pitchShift = a.speed !== 1 && !a.pitchLock ? semitones(a.speed) : null;

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-2">
        <h3 className="micro-label">Format</h3>
        <Segmented label="Audio format" value={a.format} options={FORMATS} onChange={(format) => set({ format })} />
        {a.format === 'm4a' && hasAudioTools(a) ? (
          <p className="px-1 text-[11.5px] text-ink-2">Audio tools re-encode to AAC 320k. Turn them all off for a straight copy.</p>
        ) : null}
      </section>

      <section className="flex flex-col gap-1">
        <h3 className="micro-label">Clean up</h3>
        <Switch label="Normalize + 48 kHz" description="−14 LUFS, editor-ready" checked={a.normalize} onChange={(normalize) => set({ normalize })} />
        <Switch label="Trim silence" description="Start and end only, pauses stay" checked={a.trimSilence} onChange={(trimSilence) => set({ trimSilence })} />
        <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2 py-1">
          <span className="flex-1 text-[13.5px] font-medium text-ink">Fades</span>
          <Stepper label="Fade in" short="In" value={a.fadeIn} min={0} max={FADE_MAX} step={0.5} format={fadeLabel} onChange={(fadeIn) => set({ fadeIn })} />
          <Stepper label="Fade out" short="Out" value={a.fadeOut} min={0} max={FADE_MAX} step={0.5} format={fadeLabel} onChange={(fadeOut) => set({ fadeOut })} />
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex min-h-7 items-center justify-between gap-2">
          <h3 className="micro-label">Speed &amp; reverb</h3>
          <AnimatePresence initial={false}>
            {badge ? (
              <motion.button
                key="badge"
                type="button"
                className={styles.badge}
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={EASE_OUT}
                onClick={() => set({ speed: DEFAULT_AUDIO.speed, reverb: DEFAULT_AUDIO.reverb })}
                aria-label={`${badge}. Reset speed and reverb`}
                title="Reset speed and reverb"
              >
                {badge}
                <span aria-hidden="true" className={styles.badgeX}>
                  ×
                </span>
              </motion.button>
            ) : null}
          </AnimatePresence>
        </div>
        <Slider
          label="Speed"
          value={a.speed}
          min={SPEED_MIN}
          max={SPEED_MAX}
          step={0.01}
          detent={1}
          format={formatSpeed}
          onChange={(v) => set({ speed: clampNumber(v, SPEED_MIN, SPEED_MAX, 0.01) })}
        />
        <Slider
          label="Reverb"
          value={a.reverb}
          min={0}
          max={1}
          step={0.01}
          tone="warm"
          disabled={!reverbAvailable}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => set({ reverb: clampNumber(v, 0, 1, 0.01) })}
        />
        {!reverbAvailable ? <p className="-mt-1 px-1 text-[11.5px] text-warm-text">Reverb needs pedalboard. Run ./install.sh again.</p> : null}
        <Switch
          label="Pitch lock"
          description={
            a.pitchLock
              ? 'Same pitch at any speed'
              : pitchShift !== null
                ? `Off: classic pitch drop (${pitchShift > 0 ? '+' : '−'}${Math.abs(pitchShift).toFixed(1)} semitones)`
                : 'Off = classic slowed pitch drop'
          }
          checked={a.pitchLock}
          onChange={(pitchLock) => set({ pitchLock })}
        />
      </section>
    </div>
  );
}
