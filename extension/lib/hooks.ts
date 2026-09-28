import { useCallback, useEffect, useRef, useState } from 'react';
import { browser, type Browser } from 'wxt/browser';
import type { Bridge } from './bridge';
import type { LiveStatus } from './live/upscaler';
import { RequestError } from './bridge';
import { PLAYER_PORT, type PlayerPortMessage, type PlayheadInfo } from './player';
import type { AnalysisData, ErrorInfo, ProbeData, WaveformData } from './protocol';
import { DEFAULT_PREFS, loadPrefs, savePrefs, type GrabPrefs } from './settings';
import { parseSupportedUrl, type SupportedUrl } from './urls';

export interface ActiveTab {
  tabId: number;
  title: string;
  url: string | undefined;
  supported: SupportedUrl | null;
}

/**
 * The active tab of the window this side panel belongs to. (If the panel page
 * is opened in a non-normal window, e.g. while testing, fall back to the last
 * focused normal window.)
 */
export function useActiveTab(): ActiveTab | null {
  const [tab, setTab] = useState<ActiveTab | null>(null);

  useEffect(() => {
    let windowId: number | undefined;
    let cancelled = false;

    const refresh = async () => {
      const current = await browser.windows.getCurrent();
      windowId = current.type === 'normal' ? current.id : (await browser.windows.getLastFocused({ windowTypes: ['normal'] })).id;
      const [active] = await browser.tabs.query({ active: true, windowId });
      if (cancelled) return;
      setTab(
        active?.id === undefined
          ? null
          : { tabId: active.id, title: active.title ?? '', url: active.url, supported: parseSupportedUrl(active.url) },
      );
    };

    void refresh();
    const onActivated = (info: { windowId: number }) => {
      if (info.windowId === windowId) void refresh();
    };
    const onUpdated = (_id: number, change: { url?: string; title?: string; status?: string }, t: { active: boolean; windowId: number }) => {
      if (t.active && t.windowId === windowId && (change.url || change.title)) void refresh();
    };
    const onFocus = () => void refresh();
    browser.tabs.onActivated.addListener(onActivated);
    browser.tabs.onUpdated.addListener(onUpdated);
    browser.windows.onFocusChanged.addListener(onFocus);
    return () => {
      cancelled = true;
      browser.tabs.onActivated.removeListener(onActivated);
      browser.tabs.onUpdated.removeListener(onUpdated);
      browser.windows.onFocusChanged.removeListener(onFocus);
    };
  }, []);

  return tab;
}

export type ProbeState =
  | { kind: 'idle' }
  | { kind: 'loading'; url: string }
  | { kind: 'ready'; url: string; data: ProbeData }
  | { kind: 'error'; url: string; error: ErrorInfo };

const probeCache = new Map<string, ProbeData>();

/** Probe the tab's video through the companion; cached per canonical URL for this panel session. */
export function useProbe(bridge: Bridge, url: string | null, enabled: boolean): [ProbeState, () => void] {
  const [state, setState] = useState<ProbeState>({ kind: 'idle' });
  const [nonce, setNonce] = useState(0);
  const request = bridge.request;
  const requestRef = useRef(request);
  requestRef.current = request;

  useEffect(() => {
    if (!url) {
      setState({ kind: 'idle' });
      return;
    }
    const cached = probeCache.get(url);
    if (cached) {
      setState({ kind: 'ready', url, data: cached });
      return;
    }
    if (!enabled) {
      setState({ kind: 'loading', url });
      return;
    }
    let stale = false;
    setState({ kind: 'loading', url });
    requestRef.current({ type: 'probe', url }).then(
      (data) => {
        probeCache.set(url, data);
        if (!stale) setState({ kind: 'ready', url, data });
      },
      (err: unknown) => {
        if (!stale) setState({ kind: 'error', url, error: err instanceof RequestError ? err.info : { message: String(err) } });
      },
    );
    return () => {
      stale = true;
    };
  }, [url, enabled, nonce]);

  const retry = useCallback(() => {
    if (url) probeCache.delete(url);
    setNonce((n) => n + 1);
  }, [url]);

  return [state, retry];
}

/** Grab preferences, persisted to chrome.storage.local. */
export function usePrefs(): [GrabPrefs, (update: (p: GrabPrefs) => GrabPrefs) => void, boolean] {
  const [prefs, setPrefs] = useState<GrabPrefs>(DEFAULT_PREFS);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    void loadPrefs().then((p) => {
      setPrefs(p);
      setLoaded(true);
    });
  }, []);
  const update = useCallback((fn: (p: GrabPrefs) => GrabPrefs) => {
    setPrefs((prev) => {
      const next = fn(prev);
      void savePrefs(next);
      return next;
    });
  }, []);
  return [prefs, update, loaded];
}

/** Streams the content script's ticks for a tab while mounted; reconnects if the page reloads. */
function usePlayerPort(tabId: number | null, onMessage: (msg: PlayerPortMessage) => void): void {
  const handler = useRef(onMessage);
  useEffect(() => {
    handler.current = onMessage;
  });
  useEffect(() => {
    if (tabId === null) return;
    let port: Browser.runtime.Port | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    const connect = () => {
      try {
        port = browser.tabs.connect(tabId, { name: PLAYER_PORT });
      } catch {
        return;
      }
      port.onMessage.addListener((msg: PlayerPortMessage) => handler.current(msg));
      port.onDisconnect.addListener(() => {
        void browser.runtime.lastError; // no content script (yet): try again shortly
        port = null;
        if (!disposed) retry = setTimeout(connect, 1500);
      });
    };
    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      port?.disconnect();
    };
  }, [tabId]);
}

/** Live playhead of the page's video, streamed by the content script while this panel is open. */
export function usePlayhead(tabId: number | null): PlayheadInfo | null {
  const [info, setInfo] = useState<PlayheadInfo | null>(null);
  useEffect(() => setInfo(null), [tabId]);
  usePlayerPort(tabId, (msg) => setInfo(msg.type === 'tick' ? msg.info : null));
  return info;
}

/** Only the page's live-upscale state: re-renders when it changes, not on every playhead tick. */
export function useLiveStatus(tabId: number | null): LiveStatus | null {
  const [live, setLive] = useState<LiveStatus | null>(null);
  useEffect(() => setLive(null), [tabId]);
  usePlayerPort(tabId, (msg) => {
    const next = msg.type === 'tick' ? msg.info.live : null;
    setLive((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
  });
  return live;
}

const waveformCache = new Map<string, WaveformData>();

export type WaveformState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; data: WaveformData }
  | { kind: 'error'; error: ErrorInfo };

export function useWaveform(bridge: Bridge, url: string | null, enabled: boolean): WaveformState {
  const [state, setState] = useState<WaveformState>({ kind: 'idle' });
  const requestRef = useRef(bridge.request);
  requestRef.current = bridge.request;
  useEffect(() => {
    if (!url || !enabled) {
      setState({ kind: 'idle' });
      return;
    }
    const cached = waveformCache.get(url);
    if (cached) {
      setState({ kind: 'ready', data: cached });
      return;
    }
    let stale = false;
    setState({ kind: 'loading' });
    requestRef.current({ type: 'waveform', url }).then(
      (data) => {
        waveformCache.set(url, data);
        if (!stale) setState({ kind: 'ready', data });
      },
      (err: unknown) => {
        if (!stale) setState({ kind: 'error', error: err instanceof RequestError ? err.info : { message: String(err) } });
      },
    );
    return () => {
      stale = true;
    };
  }, [url, enabled]);
  return state;
}

const analysisCache = new Map<string, AnalysisData>();
/** Auto-analysis only for song-length videos; longer ones get a button (it fetches the whole audio). */
export const AUTO_ANALYSIS_MAX_SECONDS = 20 * 60;

export type AnalysisState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; data: AnalysisData }
  | { kind: 'error'; error: ErrorInfo };

/**
 * BPM/key/beats for a video, computed by the companion from its low-bitrate preview audio
 * and cached per video there (and per panel session here). Runs automatically when `auto`.
 */
export function useAnalysis(bridge: Bridge, url: string | null, auto: boolean): [AnalysisState, () => void] {
  const [state, setState] = useState<AnalysisState>({ kind: 'idle' });
  const [manual, setManual] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const requestRef = useRef(bridge.request);
  requestRef.current = bridge.request;
  const wanted = !!url && (auto || manual === url);

  useEffect(() => {
    if (!url) {
      setState({ kind: 'idle' });
      return;
    }
    const cached = analysisCache.get(url);
    if (cached) {
      setState({ kind: 'ready', data: cached });
      return;
    }
    if (!wanted) {
      setState({ kind: 'idle' });
      return;
    }
    let stale = false;
    setState({ kind: 'loading' });
    requestRef.current({ type: 'analyze', url }).then(
      (data) => {
        analysisCache.set(url, data);
        if (!stale) setState({ kind: 'ready', data });
      },
      (err: unknown) => {
        if (!stale) setState({ kind: 'error', error: err instanceof RequestError ? err.info : { message: String(err) } });
      },
    );
    return () => {
      stale = true;
    };
  }, [url, wanted, attempt]);

  /** Start (long videos) or retry (after an error). */
  const run = useCallback(() => {
    if (!url) return;
    setManual(url);
    setAttempt((n) => n + 1);
  }, [url]);

  return [state, run];
}

/** Live `matchMedia` result (e.g. reduced transparency), false where unsupported. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return;
    const mq = matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return matches;
}
