/** Audio tool labels and BPM/key formatting (pure). */
import type { AudioFormat, AudioOptions } from './protocol';

export const AUDIO_FORMAT_LABEL = { wav: 'WAV', mp3: 'MP3 320', m4a: 'M4A' } as const satisfies Record<AudioFormat, string>;

export const SPEED_MIN = 0.5;
export const SPEED_MAX = 1.5;
export const FADE_MAX = 10;

/** The badge over the speed/reverb section, e.g. "Slowed + reverb". Null when both are neutral. */
export function fxName(a: Pick<AudioOptions, 'speed' | 'reverb'>): string | null {
  const pace = a.speed < 1 ? 'Slowed' : a.speed > 1 ? 'Sped up' : null;
  if (pace && a.reverb > 0) return `${pace} + reverb`;
  if (pace) return pace;
  return a.reverb > 0 ? 'Reverb' : null;
}

/** Compact detail for the pill menu / shortcut, e.g. "WAV 48k", "MP3 320 · 0.85× rev". */
export function audioShortLabel(a: AudioOptions): string {
  const fmt = AUDIO_FORMAT_LABEL[a.format];
  const fx = [a.speed !== 1 ? `${formatSpeed(a.speed)}` : '', a.reverb > 0 ? 'rev' : ''].filter(Boolean).join(' ');
  if (fx) return `${fmt} · ${fx}`;
  return a.format === 'wav' && a.normalize ? 'WAV 48k' : fmt;
}

/** Does anything re-encode? (M4A is a straight remux only when every tool is off.) */
export function hasAudioTools(a: AudioOptions): boolean {
  return a.normalize || a.trimSilence || a.fadeIn > 0 || a.fadeOut > 0 || a.speed !== 1 || a.reverb > 0;
}

export function formatSpeed(speed: number): string {
  return `${Number(speed.toFixed(2))}×`;
}

/** Semitones a non-pitch-locked speed change shifts by (0.85× ≈ −2.8). */
export function semitones(speed: number): number {
  return 12 * Math.log2(speed);
}

// The analyser names every key with sharps; musicians spell most of these with flats.
const MAJOR_SPELLING: Record<string, string> = { 'C#': 'D♭', 'D#': 'E♭', 'F#': 'F♯', 'G#': 'A♭', 'A#': 'B♭' };
const MINOR_SPELLING: Record<string, string> = { 'C#': 'C♯', 'D#': 'E♭', 'F#': 'F♯', 'G#': 'G♯', 'A#': 'B♭' };

/** "G# major" -> "A♭ maj", "C# minor" -> "C♯ min", "C major" -> "C maj". */
export function formatKey(key: string | null | undefined): string | null {
  if (!key) return null;
  const [note = '', mode = ''] = key.split(' ');
  const minor = mode === 'minor';
  const name = (minor ? MINOR_SPELLING : MAJOR_SPELLING)[note] ?? note;
  return `${name} ${minor ? 'min' : 'maj'}`;
}

export function formatBpm(bpm: number | null | undefined): string | null {
  if (bpm === null || bpm === undefined || !(bpm > 0)) return null;
  return `${Math.round(bpm)} BPM`;
}

export function clampNumber(v: number, lo: number, hi: number, step: number): number {
  const snapped = Math.round(v / step) * step;
  return Math.min(hi, Math.max(lo, Number(snapped.toFixed(4))));
}
