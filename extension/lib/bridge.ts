/**
 * Side panel <-> background connection. The panel holds one runtime port; if
 * the worker restarts, the port drops and we reconnect (which wakes it again).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { browser, type Browser } from 'wxt/browser';
import { PANEL_PORT, type BackgroundState, type BackgroundToPanel, type PanelAction, type PanelToBackground } from './messages';
import type { ErrorInfo, HostRequest, ResultDataMap } from './protocol';

type Waiter = { resolve: (d: unknown) => void; reject: (e: ErrorInfo) => void };

export class RequestError extends Error {
  constructor(readonly info: ErrorInfo) {
    super(info.message);
  }
}

export interface Bridge {
  state: BackgroundState | null;
  request: <K extends HostRequest['type']>(
    msg: Extract<HostRequest, { type: K }>,
  ) => Promise<K extends keyof ResultDataMap ? ResultDataMap[K] : unknown>;
  act: (action: PanelAction) => Promise<unknown>;
  reconnect: () => void;
}

export function useBridge(): Bridge {
  const [state, setState] = useState<BackgroundState | null>(null);
  const portRef = useRef<Browser.runtime.Port | null>(null);
  const waiters = useRef(new Map<string, Waiter>());
  const seq = useRef(0);

  useEffect(() => {
    let disposed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      const port = browser.runtime.connect({ name: PANEL_PORT });
      portRef.current = port;
      port.onMessage.addListener((msg: BackgroundToPanel) => {
        if (msg.kind === 'state') {
          setState(msg.state);
          return;
        }
        const waiter = waiters.current.get(msg.rid);
        if (!waiter) return;
        waiters.current.delete(msg.rid);
        if (msg.ok) waiter.resolve(msg.data);
        else waiter.reject(msg.error);
      });
      port.onDisconnect.addListener(() => {
        portRef.current = null;
        for (const w of waiters.current.values()) {
          w.reject({ message: 'Lost connection to the GRABBR background worker.', hint: 'Try again.' });
        }
        waiters.current.clear();
        if (!disposed) retry = setTimeout(connect, 300);
      });
    };
    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      portRef.current?.disconnect();
    };
  }, []);

  const send = (build: (rid: string) => PanelToBackground) =>
    new Promise<unknown>((resolve, reject) => {
      const port = portRef.current;
      if (!port) {
        reject(new RequestError({ message: 'The panel is reconnecting. Try again in a moment.', hint: null }));
        return;
      }
      const rid = `p${(seq.current++).toString(36)}`;
      waiters.current.set(rid, { resolve, reject: (e) => reject(new RequestError(e)) });
      port.postMessage(build(rid));
    });

  return useMemo<Bridge>(
    () => ({
      state,
      request: (msg) => send((rid) => ({ kind: 'request', rid, msg })) as never,
      act: (action) => send((rid) => ({ kind: 'action', rid, action })),
      reconnect: () => portRef.current?.postMessage({ kind: 'reconnect' } satisfies PanelToBackground),
    }),
    [state],
  );
}
