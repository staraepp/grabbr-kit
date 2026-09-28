import { describe, expect, it } from 'vitest';
import { audioShortLabel, clampNumber, formatBpm, formatKey, fxName, hasAudioTools, semitones } from './audio';
import { DEFAULT_AUDIO } from './protocol';

describe('fxName', () => {
  it('names the mockup combos', () => {
    expect(fxName({ speed: 0.85, reverb: 0.3 })).toBe('Slowed + reverb');
    expect(fxName({ speed: 0.85, reverb: 0 })).toBe('Slowed');
    expect(fxName({ speed: 1.2, reverb: 0 })).toBe('Sped up');
    expect(fxName({ speed: 1, reverb: 0.5 })).toBe('Reverb');
    expect(fxName({ speed: 1, reverb: 0 })).toBeNull();
  });
});

describe('labels', () => {
  it('keeps the pill detail short', () => {
    expect(audioShortLabel(DEFAULT_AUDIO)).toBe('WAV 48k');
    expect(audioShortLabel({ ...DEFAULT_AUDIO, format: 'mp3', speed: 0.85, reverb: 0.3 })).toBe('MP3 320 · 0.85× rev');
    expect(audioShortLabel({ ...DEFAULT_AUDIO, format: 'm4a' })).toBe('M4A');
  });
  it('knows when M4A stays a remux', () => {
    expect(hasAudioTools(DEFAULT_AUDIO)).toBe(true);
    expect(hasAudioTools({ ...DEFAULT_AUDIO, normalize: false, trimSilence: false })).toBe(false);
  });
});

describe('formatKey / formatBpm', () => {
  it('spells keys the way musicians do', () => {
    expect(formatKey('G# major')).toBe('A♭ maj');
    expect(formatKey('C# minor')).toBe('C♯ min');
    expect(formatKey('F# minor')).toBe('F♯ min');
    expect(formatKey('C major')).toBe('C maj');
    expect(formatKey(null)).toBeNull();
  });
  it('rounds BPM', () => {
    expect(formatBpm(113.6)).toBe('114 BPM');
    expect(formatBpm(null)).toBeNull();
    expect(formatBpm(0)).toBeNull();
  });
});

describe('numbers', () => {
  it('computes the slowed pitch drop', () => {
    expect(semitones(0.85)).toBeCloseTo(-2.81, 2);
  });
  it('snaps and clamps slider values', () => {
    expect(clampNumber(0.847, 0.5, 1.5, 0.01)).toBe(0.85);
    expect(clampNumber(3, 0.5, 1.5, 0.01)).toBe(1.5);
    expect(clampNumber(0.25, 0, 10, 0.5)).toBe(0.5);
  });
});
