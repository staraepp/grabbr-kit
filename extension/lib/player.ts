/**
 * Messages between the page (content scripts on YouTube/TikTok), the background
 * worker and the side panel. The native port stays in the background worker.
 */
import type { ClipMarks } from './clip';
import type { LiveStatus } from './live/upscaler';

export const PLAYER_PORT = 'grabbr-player';

export interface PlayheadInfo {
  url: string;
  t: number;
  duration: number | null;
  paused: boolean;
  /** Live in-tab upscale state for this page. */
  live: LiveStatus;
}

/** To a content script (tabs.sendMessage). */
export type ToContent =
  | { type: 'player:get' }
  | { type: 'player:seek'; t: number }
  | { type: 'clip:update'; url: string; marks: ClipMarks; toast?: string }
  /** Answered with the resulting LiveStatus. */
  | { type: 'live:set'; on: boolean };

/** From a content script (runtime.sendMessage). */
export type FromContent =
  | { type: 'pill:info'; url: string }
  | { type: 'pill:grab'; url: string; title: string; kind: 'last' | 'video' | 'audio' | 'clip' | 'pack' }
  | { type: 'pill:open-panel' };

export interface PillInfo {
  /** e.g. "1080p" or "WAV"; null when nothing has been grabbed yet */
  last: string | null;
  video: string;
  audio: string;
  clip: ClipMarks;
  clipLength: number | null;
  /** Edit Pack detail, e.g. "24.4s · 4 files" */
  pack: string;
  canGrab: boolean;
}

export type PillGrabResult = { ok: true; message: string } | { ok: false; message: string; openPanel?: boolean };

/** Live playhead stream from content script to the side panel (runtime Port via tabs.connect). */
export type PlayerPortMessage = { type: 'tick'; info: PlayheadInfo } | { type: 'gone' };
