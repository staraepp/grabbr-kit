/**
 * Messages between the side panel and the background worker (runtime.connect).
 * The panel never talks to the companion directly: it asks the background,
 * which owns the one native port.
 */
import type { ClipMarks } from './clip';
import type { ErrorInfo, HelloData, HostRequest, JobSnapshot } from './protocol';

export const PANEL_PORT = 'grabbr-panel';

export type HostStatus =
  | { kind: 'connecting' }
  | { kind: 'connected' }
  /** Manifest missing: companion not installed. */
  | { kind: 'missing'; message: string }
  /** Manifest exists but doesn't list this extension ID. */
  | { kind: 'forbidden'; message: string }
  /** Manifest points at something that won't start. */
  | { kind: 'failed'; message: string }
  /** It was running and stopped; the background retries on its own. */
  | { kind: 'disconnected'; message: string; retryInMs: number | null };

export interface BackgroundState {
  host: HostStatus;
  hello: HelloData | null;
  jobs: JobSnapshot[];
  notice: string | null;
  /** In/Out marks per canonical video URL (kept in storage.session). */
  clips: Record<string, ClipMarks>;
}

/** Things the panel asks the background to do that aren't companion requests. */
export type PanelAction =
  | { type: 'mark'; which: 'in' | 'out'; tabId: number; url: string }
  | { type: 'set-marks'; url: string; marks: ClipMarks; tabId: number | null }
  | { type: 'seek'; tabId: number; t: number }
  | { type: 'live-upscale'; tabId: number; on: boolean };

export type PanelToBackground =
  | { kind: 'request'; rid: string; msg: HostRequest }
  | { kind: 'action'; rid: string; action: PanelAction }
  | { kind: 'reconnect' };

export type BackgroundToPanel =
  | { kind: 'state'; state: BackgroundState }
  | { kind: 'response'; rid: string; ok: true; data: unknown }
  | { kind: 'response'; rid: string; ok: false; error: ErrorInfo };
