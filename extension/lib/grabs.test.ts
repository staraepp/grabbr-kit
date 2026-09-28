import { describe, expect, it } from 'vitest';
import { buildQuickRequest, pillInfo, quickDest } from './grabs';
import { DEFAULT_AUDIO } from './protocol';
import { DEFAULT_PREFS, type LastGrab } from './settings';

const last: LastGrab = {
  mode: 'audio',
  video: { quality: '720', format: 'mp4_h264' },
  audio: { ...DEFAULT_AUDIO, format: 'mp3' },
  subs: 'off',
  subLang: null,
  subAuto: false,
  dest: '/Users/me/Movies',
};
const url = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';

describe('quick grabs', () => {
  it('prefers the last used folder, then a fixed folder, else nothing', () => {
    expect(quickDest(last, DEFAULT_PREFS)).toBe('/Users/me/Movies');
    expect(quickDest(null, { ...DEFAULT_PREFS, dest: { kind: 'folder', path: '/x' } })).toBe('/x');
    expect(quickDest(null, DEFAULT_PREFS)).toBeNull();
  });

  it('repeats the last grab', () => {
    const req = buildQuickRequest('last', { url, dest: '/d', last, prefs: DEFAULT_PREFS, marks: { in: null, out: null } });
    expect(req).toMatchObject({ mode: 'audio', audio: { format: 'mp3' }, dest: '/d', range: null });
  });

  it('needs marks for a clip and exports a frame-snapped range', () => {
    expect(buildQuickRequest('clip', { url, dest: '/d', last, prefs: DEFAULT_PREFS, marks: { in: 3, out: null } })).toHaveProperty('error');
    const req = buildQuickRequest('clip', {
      url, dest: '/d', last, prefs: { ...DEFAULT_PREFS, clipOutput: 'wav' }, marks: { in: 10.004, out: 20.001 }, fps: 30,
    });
    expect(req).toMatchObject({ mode: 'audio', audio: { format: 'wav' } });
    if ('range' in req && req.range) expect(req.range.end - req.range.start).toBeCloseTo(10, 6);
  });

  it('describes itself for the pill', () => {
    const info = pillInfo(last, DEFAULT_PREFS, { in: 48.2, out: 72.6 });
    expect(info).toMatchObject({ last: 'MP3 320', video: '1080p MP4', audio: 'WAV 48k', canGrab: true });
    expect(info.clipLength).toBeCloseTo(24.4, 6);
  });
});
