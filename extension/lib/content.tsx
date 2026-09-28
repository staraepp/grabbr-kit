/**
 * Shared content-script controller for YouTube and TikTok: tracks the main
 * video and the page URL (both are SPAs), answers playhead questions from the
 * background/panel, streams the playhead to an open panel, and mounts the
 * on-player pill in a Shadow DOM so the site's CSS can't touch it (and ours
 * can't touch the site).
 */
import { createRoot, type Root } from 'react-dom/client';
import { browser, type Browser } from 'wxt/browser';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { createShadowRootUi, type ShadowRootContentScriptUi } from 'wxt/utils/content-script-ui/shadow-root';
import { PlayerOverlay } from '@/components/player/PlayerOverlay';
import { EMPTY_MARKS, type ClipMarks } from './clip';
import type { SiteAdapter } from './pageplayer';
import { PLAYER_PORT, type FromContent, type PillGrabResult, type PillInfo, type PlayheadInfo, type PlayerPortMessage, type ToContent } from './player';
import { parseSupportedUrl } from './urls';

export interface OverlayState {
  url: string | null;
  marks: ClipMarks;
  duration: number | null;
  toast: { id: number; text: string } | null;
  controlsHidden: boolean;
  info: PillInfo | null;
  scrubber: { left: number; top: number; width: number } | null;
}

type Listener = () => void;

export class OverlayStore {
  private listeners = new Set<Listener>();
  state: OverlayState = { url: null, marks: EMPTY_MARKS, duration: null, toast: null, controlsHidden: false, info: null, scrubber: null };
  private toastSeq = 0;

  subscribe = (fn: Listener) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = () => this.state;

  set(patch: Partial<OverlayState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  toast(text: string): void {
    this.set({ toast: { id: ++this.toastSeq, text } });
  }
}

export interface OverlayActions {
  grab: (kind: Extract<FromContent, { type: 'pill:grab' }>['kind']) => Promise<void>;
  refreshInfo: () => Promise<void>;
  openPanel: () => void;
}

export function runPlayerContentScript(ctx: ContentScriptContext, adapter: SiteAdapter): void {
  const store = new OverlayStore();
  let video: HTMLVideoElement | null = null;
  let container: HTMLElement | null = null;
  let ui: ShadowRootContentScriptUi<Root> | null = null;
  const ports = new Set<Browser.runtime.Port>();
  let controlsObserver: MutationObserver | null = null;

  const pageUrl = () => parseSupportedUrl(location.href)?.canonical ?? null;

  const actions: OverlayActions = {
    async grab(kind) {
      const url = pageUrl();
      if (!url) return;
      try {
        const res = (await browser.runtime.sendMessage({ type: 'pill:grab', url, title: document.title, kind } satisfies FromContent)) as PillGrabResult;
        store.toast(res.message);
      } catch {
        store.toast('GRABBR was updated: reload this tab');
      }
    },
    async refreshInfo() {
      const url = pageUrl();
      if (!url) return;
      try {
        const info = (await browser.runtime.sendMessage({ type: 'pill:info', url } satisfies FromContent)) as PillInfo;
        store.set({ info, marks: info.clip });
      } catch {
        /* extension reloaded; ctx invalidation will clean up */
      }
    },
    openPanel() {
      void browser.runtime.sendMessage({ type: 'pill:open-panel' } satisfies FromContent).catch(() => {});
    },
  };

  const playhead = (): PlayheadInfo | null => {
    const url = pageUrl();
    if (!video || !url) return null;
    return { url, t: video.currentTime, duration: Number.isFinite(video.duration) ? video.duration : null, paused: video.paused };
  };

  const measureScrubber = () => {
    const bar = container ? adapter.scrubber(container) : null;
    if (!bar || !container) return store.set({ scrubber: null });
    const c = container.getBoundingClientRect();
    const r = bar.getBoundingClientRect();
    if (r.width < 40) return store.set({ scrubber: null });
    store.set({ scrubber: { left: r.left - c.left, top: r.top - c.top, width: r.width } });
  };

  let mountToken = 0;
  let mounting = false;

  const unmount = () => {
    mountToken++;
    mounting = false;
    ui?.remove();
    ui = null;
    controlsObserver?.disconnect();
    controlsObserver = null;
  };

  const mount = async (anchor: HTMLElement) => {
    unmount();
    const token = mountToken;
    mounting = true;
    const created = await createShadowRootUi(ctx, {
      name: 'grabbr-player',
      position: 'inline',
      anchor,
      append: 'last',
      isolateEvents: ['keydown', 'keyup', 'keypress', 'click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'wheel'],
      onMount(uiContainer) {
        const el = document.createElement('div');
        uiContainer.append(el);
        const root = createRoot(el);
        root.render(<PlayerOverlay store={store} actions={actions} site={adapter.site} />);
        return root;
      },
      onRemove(root) {
        root?.unmount();
      },
    });
    if (token !== mountToken) return; // superseded by a newer attach()
    mounting = false;
    ui = created;
    ui.mount();
    controlsObserver = new MutationObserver(() => store.set({ controlsHidden: adapter.controlsHidden(anchor) }));
    controlsObserver.observe(anchor, { attributes: true, attributeFilter: ['class'] });
    store.set({ controlsHidden: adapter.controlsHidden(anchor) });
  };

  const attach = () => {
    const url = pageUrl();
    const nextVideo = url ? adapter.findVideo() : null;
    const nextContainer = nextVideo ? adapter.container(nextVideo) : null;
    if (url !== store.state.url) {
      store.set({ url, marks: EMPTY_MARKS, info: null });
      if (url) void actions.refreshInfo();
    }
    video = nextVideo;
    if (!nextContainer) {
      if (ui) unmount();
      container = null;
      return;
    }
    const stale = ui ? !nextContainer.contains(ui.shadowHost) : !mounting;
    if (nextContainer !== container || stale) {
      container = nextContainer;
      void mount(nextContainer);
    }
    store.set({ duration: video && Number.isFinite(video.duration) ? video.duration : null });
    measureScrubber();
  };

  // SPA navigation: YouTube's own event, WXT's generic location watcher, and a slow poll as a net.
  ctx.addEventListener(document, 'yt-navigate-finish', () => setTimeout(attach, 50));
  ctx.addEventListener(window, 'wxt:locationchange', () => setTimeout(attach, 300));
  ctx.addEventListener(window, 'resize', () => measureScrubber());
  ctx.setInterval(attach, 1000);
  attach();

  // Background / panel -> page
  const onMessage = (raw: unknown, _sender: Browser.runtime.MessageSender, sendResponse: (r: unknown) => void) => {
    const msg = raw as ToContent;
    if (msg.type === 'player:get') {
      if (!video) attach();
      sendResponse(playhead());
      return false;
    }
    if (msg.type === 'player:seek') {
      if (video && Number.isFinite(msg.t)) video.currentTime = Math.max(0, msg.t);
      sendResponse(playhead());
      return false;
    }
    if (msg.type === 'clip:update') {
      if (msg.url === pageUrl()) {
        store.set({ marks: msg.marks });
        if (msg.toast) store.toast(msg.toast);
        void actions.refreshInfo();
      }
      return false;
    }
    return false;
  };
  browser.runtime.onMessage.addListener(onMessage);

  // Live playhead for an open side panel (tabs.connect from the panel).
  const onConnect = (port: Browser.runtime.Port) => {
    if (port.name !== PLAYER_PORT) return;
    ports.add(port);
    port.onDisconnect.addListener(() => ports.delete(port));
  };
  browser.runtime.onConnect.addListener(onConnect);
  let lastSent = '';
  ctx.setInterval(() => {
    if (!ports.size) return;
    const info = playhead();
    const key = info ? `${info.url}|${info.t.toFixed(2)}|${info.paused}|${info.duration}` : 'none';
    if (key === lastSent) return;
    lastSent = key;
    const msg: PlayerPortMessage = info ? { type: 'tick', info } : { type: 'gone' };
    for (const p of ports) {
      try {
        p.postMessage(msg);
      } catch {
        ports.delete(p);
      }
    }
  }, 100);

  ctx.onInvalidated(() => {
    browser.runtime.onMessage.removeListener(onMessage);
    browser.runtime.onConnect.removeListener(onConnect);
    unmount();
  });
}
