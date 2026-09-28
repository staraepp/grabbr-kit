/** Build download requests for quick grabs (⌥⇧Y, player pill). Pure. */
import { audioShortLabel } from './audio';
import { clipLength, rangeForExport, type ClipMarks } from './clip';
import type { PillInfo } from './player';
import type { DownloadOptions, ToolOptions } from './protocol';
import { describeGrab, type GrabPrefs, type LastGrab } from './settings';

export type QuickKind = 'last' | 'video' | 'audio' | 'clip';

/** Where a quick grab saves: the last folder actually used, else a fixed folder from prefs. */
export function quickDest(last: LastGrab | null, prefs: GrabPrefs): string | null {
  return last?.dest ?? (prefs.dest.kind === 'folder' ? prefs.dest.path : null);
}

export function videoLabel(prefs: GrabPrefs): string {
  const q = prefs.video.quality === 'best' ? 'Best' : `${prefs.video.quality}p`;
  return `${q} ${prefs.video.format === 'mp4_h264' ? 'MP4' : 'best codec'}`;
}

export function audioLabel(prefs: GrabPrefs): string {
  return audioShortLabel(prefs.audio);
}

export function buildQuickRequest(
  kind: QuickKind,
  opts: { url: string; title?: string; dest: string; last: LastGrab | null; prefs: GrabPrefs; marks: ClipMarks; fps?: number; duration?: number | null },
): DownloadOptions | { error: string } {
  const { url, title, dest, last, prefs, marks } = opts;
  const base = { url, dest, title, video: prefs.video, audio: prefs.audio, subs: 'off' as const, subLang: null, subAuto: false, range: null };
  switch (kind) {
    case 'last':
      if (!last) return { error: 'Grab something from the panel once; the pill then repeats it.' };
      return { ...base, mode: last.mode, video: last.video, audio: last.audio, subs: last.subs, subLang: last.subLang, subAuto: last.subAuto };
    case 'video':
      return { ...base, mode: 'video' };
    case 'audio':
      return { ...base, mode: 'audio' };
    case 'clip': {
      const range = rangeForExport(marks, opts.fps ?? 0, opts.duration ?? null); // fps unknown -> exact times
      if (!range) return { error: 'Set In and Out first (⌥⇧I / ⌥⇧O).' };
      return prefs.clipOutput === 'wav'
        ? { ...base, mode: 'audio', audio: { ...prefs.audio, format: 'wav' }, range } // the companion only normalizes clip audio
        : { ...base, mode: 'video', range };
    }
  }
}

/** The range the Tools work on: the clip when In/Out are set and the source is "clip", else the whole video. */
export function toolRange(prefs: GrabPrefs, marks: ClipMarks, fps = 0, duration: number | null = null): { start: number; end: number } | null {
  return prefs.tools.source === 'clip' ? rangeForExport(marks, fps, duration) : null;
}

export function buildToolRequest(opts: {
  url: string;
  title?: string;
  dest: string;
  prefs: GrabPrefs;
  marks: ClipMarks;
  fps?: number;
  duration?: number | null;
}): ToolOptions {
  const { prefs } = opts;
  return {
    url: opts.url,
    dest: opts.dest,
    title: opts.title,
    range: toolRange(prefs, opts.marks, opts.fps ?? 0, opts.duration ?? null),
    density: prefs.tools.density,
    sceneCuts: prefs.tools.sceneCuts,
    video: prefs.video,
    normalize: prefs.audio.normalize,
    upscale: prefs.tools.upscale,
  };
}

export function packLabel(prefs: GrabPrefs, marks: ClipMarks): string {
  const len = prefs.tools.source === 'clip' ? clipLength(marks) : null;
  return len !== null ? `${len.toFixed(1)}s · 4 files` : 'whole · 4 files';
}

export function pillInfo(last: LastGrab | null, prefs: GrabPrefs, marks: ClipMarks): PillInfo {
  return {
    last: last ? describeGrab(last) : null,
    video: videoLabel(prefs),
    audio: audioLabel(prefs),
    clip: marks,
    clipLength: clipLength(marks),
    pack: packLabel(prefs, marks),
    canGrab: quickDest(last, prefs) !== null,
  };
}
