/**
 * Settings persisted in chrome.storage.local (never file contents or secrets).
 */
import { browser } from 'wxt/browser';
import { audioShortLabel } from './audio';
import { DEFAULT_AUDIO, type AudioOptions, type MarkerDensity, type Mode, type UpscaleOptions, type SubsMode, type VideoFormat, type VideoQuality } from './protocol';

export type DestChoice = { kind: 'ask' } | { kind: 'folder'; path: string };

export type ClipOutput = 'video' | 'wav';

export interface GrabPrefs {
  mode: Mode;
  video: { quality: VideoQuality; format: VideoFormat };
  audio: AudioOptions;
  subs: SubsMode;
  dest: DestChoice;
  clipOutput: ClipOutput;
  snapToBeat: boolean;
  tools: ToolPrefs;
}

export interface ToolPrefs {
  density: MarkerDensity;
  sceneCuts: boolean;
  /** Tools work on the clip (when In/Out are set) or the whole video */
  source: 'clip' | 'video';
  upscale: UpscaleOptions;
}

export const DEFAULT_UPSCALE: UpscaleOptions = { scale: 2, format: 'mp4', model: 'fast', engine: 'auto', topazModel: null };
export const DEFAULT_TOOLS: ToolPrefs = { density: 'every', sceneCuts: true, source: 'clip', upscale: DEFAULT_UPSCALE };

/** What ⌥⇧Y and the player pill reuse: the last grab that actually started. */
export interface LastGrab {
  mode: Mode;
  video: { quality: VideoQuality; format: VideoFormat };
  audio: AudioOptions;
  subs: SubsMode;
  subLang: string | null;
  subAuto: boolean;
  dest: string;
}

export const DEFAULT_PREFS: GrabPrefs = {
  mode: 'video',
  video: { quality: '1080', format: 'mp4_h264' },
  audio: DEFAULT_AUDIO,
  subs: 'off',
  dest: { kind: 'ask' },
  clipOutput: 'video',
  snapToBeat: false,
  tools: DEFAULT_TOOLS,
};

export const STORAGE_KEYS = {
  prefs: 'grabPrefs',
  lastGrab: 'lastGrab',
} as const;

// `audio` gained fields in Phase 3: fill in whatever an older save lacks.
export function normalizePrefs(saved: Partial<GrabPrefs> | undefined): GrabPrefs {
  return { ...DEFAULT_PREFS, ...saved, audio: { ...DEFAULT_AUDIO, ...saved?.audio }, tools: { ...DEFAULT_TOOLS, ...saved?.tools, upscale: { ...DEFAULT_UPSCALE, ...saved?.tools?.upscale } } };
}

export function normalizeLastGrab(saved: LastGrab | undefined | null): LastGrab | null {
  return saved ? { ...saved, audio: { ...DEFAULT_AUDIO, ...saved.audio } } : null;
}

export async function loadPrefs(): Promise<GrabPrefs> {
  const got = await browser.storage.local.get(STORAGE_KEYS.prefs);
  return normalizePrefs(got[STORAGE_KEYS.prefs] as Partial<GrabPrefs> | undefined);
}

export async function savePrefs(prefs: GrabPrefs): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEYS.prefs]: prefs });
}

export async function loadLastGrab(): Promise<LastGrab | null> {
  const got = await browser.storage.local.get(STORAGE_KEYS.lastGrab);
  return normalizeLastGrab(got[STORAGE_KEYS.lastGrab] as LastGrab | undefined);
}

export async function saveLastGrab(last: LastGrab): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEYS.lastGrab]: last });
}

export function describeGrab(g: Pick<LastGrab, 'mode' | 'video' | 'audio'>): string {
  if (g.mode === 'audio') return audioShortLabel(g.audio);
  return g.video.quality === 'best' ? 'Best' : `${g.video.quality}p`;
}
