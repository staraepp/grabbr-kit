/**
 * The native port to the Mac companion. Lives in the background worker only.
 *
 * An open connectNative() port keeps the MV3 service worker alive, so jobs keep
 * running (and progress keeps flowing) after the side panel closes. When the
 * port drops we classify why, and retry with backoff when it's worth retrying.
 */
import { browser, type Browser } from 'wxt/browser';
import type { HostStatus } from './messages';
import { HOST_NAME, type ErrorInfo, type HelloData, type HostEvent, type HostRequest } from './protocol';

type Pending = {
  resolve: (data: unknown) => void;
  reject: (error: ErrorInfo) => void;
  timer: ReturnType<typeof setTimeout>;
};

const TIMEOUTS: Partial<Record<HostRequest['type'], number>> = {
  pick_folder: 15 * 60_000,
  probe: 120_000,
  update_ytdlp: 60_000,
  waveform: 240_000,
  analyze: 600_000, // queued behind other analyses on the companion's single analysis worker
};
const DEFAULT_TIMEOUT = 30_000;
const BACKOFF_MS = [1_000, 2_000, 5_000, 10_000, 30_000];

export function classifyDisconnect(message: string | undefined): HostStatus {
  const text = message ?? 'The companion stopped.';
  if (/not found/i.test(text)) return { kind: 'missing', message: text };
  if (/forbidden/i.test(text)) return { kind: 'forbidden', message: text };
  if (/failed to start/i.test(text)) return { kind: 'failed', message: text };
  return { kind: 'disconnected', message: text, retryInMs: null };
}

export class HostConnection {
  private port: Browser.runtime.Port | null = null;
  private pending = new Map<string, Pending>();
  private seq = 0;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  status: HostStatus = { kind: 'connecting' };

  constructor(
    private readonly onEvent: (event: HostEvent) => void,
    private readonly onStatus: (status: HostStatus) => void,
    private readonly onConnected: (hello: HelloData) => void,
  ) {}

  get connected(): boolean {
    return this.port !== null && this.status.kind === 'connected';
  }

  connect(): void {
    if (this.port) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.setStatus({ kind: 'connecting' });
    let port: Browser.runtime.Port;
    try {
      port = browser.runtime.connectNative(HOST_NAME);
    } catch (err) {
      this.setStatus(classifyDisconnect(err instanceof Error ? err.message : String(err)));
      return;
    }
    this.port = port;
    port.onMessage.addListener((msg: HostEvent) => this.handle(msg));
    port.onDisconnect.addListener(() => {
      const reason = browser.runtime.lastError?.message;
      this.port = null;
      this.failPending({ message: reason ?? 'The companion stopped.', hint: 'It will reconnect automatically.' });
      const status = classifyDisconnect(reason);
      if (status.kind === 'disconnected') {
        const delay = BACKOFF_MS[Math.min(this.attempt, BACKOFF_MS.length - 1)]!;
        this.attempt += 1;
        this.retryTimer = setTimeout(() => this.connect(), delay);
        this.setStatus({ ...status, retryInMs: delay });
      } else {
        this.setStatus(status);
      }
    });
    // The first successful reply proves the host actually started.
    this.request<HelloData>('hello')
      .then((hello) => {
        this.attempt = 0;
        this.onConnected(hello);
        this.setStatus({ kind: 'connected' });
      })
      .catch(() => {
        /* onDisconnect reports the reason */
      });
  }

  /** Retry now (from the panel's "Try again" button). */
  reconnect(): void {
    this.attempt = 0;
    if (this.port) {
      this.port.disconnect();
      this.port = null;
    }
    this.connect();
  }

  request<T = unknown>(type: HostRequest['type'], fields: Record<string, unknown> = {}): Promise<T> {
    return this.send({ type, ...fields } as HostRequest) as Promise<T>;
  }

  send(msg: HostRequest): Promise<unknown> {
    if (!this.port) this.connect();
    const port = this.port;
    if (!port) {
      return Promise.reject({ message: 'The GRABBR companion is not running.', hint: null } satisfies ErrorInfo);
    }
    const id = `r${Date.now().toString(36)}${(this.seq++).toString(36)}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject({ message: 'The companion took too long to answer.', hint: 'Try again.' } satisfies ErrorInfo);
      }, TIMEOUTS[msg.type] ?? DEFAULT_TIMEOUT);
      this.pending.set(id, { resolve, reject, timer });
      try {
        port.postMessage({ ...msg, id });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject({ message: err instanceof Error ? err.message : String(err), hint: null } satisfies ErrorInfo);
      }
    });
  }

  private handle(msg: HostEvent): void {
    if (msg.type === 'result') {
      const pending = msg.id ? this.pending.get(msg.id) : undefined;
      if (!pending || !msg.id) return;
      clearTimeout(pending.timer);
      this.pending.delete(msg.id);
      if (msg.ok) pending.resolve(msg.data);
      else pending.reject(msg.error);
      return;
    }
    this.onEvent(msg);
  }

  private failPending(error: ErrorInfo): void {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(error);
      this.pending.delete(id);
    }
  }

  private setStatus(status: HostStatus): void {
    this.status = status;
    this.onStatus(status);
  }
}
