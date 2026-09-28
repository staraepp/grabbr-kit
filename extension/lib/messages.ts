/**
 * Messages between the side panel and the background worker (runtime.connect).
 * The panel never talks to the companion directly: it asks the background,
 * which owns the one native port.
 */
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
}

export type PanelToBackground =
  | { kind: 'request'; rid: string; msg: HostRequest }
  | { kind: 'reconnect' };

export type BackgroundToPanel =
  | { kind: 'state'; state: BackgroundState }
  | { kind: 'response'; rid: string; ok: true; data: unknown }
  | { kind: 'response'; rid: string; ok: false; error: ErrorInfo };
