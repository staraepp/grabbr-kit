/**
 * Background service worker: owns the native port, keeps job state, fans
 * events out to open side panels, handles ⌥⇧Y.
 *
 * Listeners are registered synchronously inside main() so a waking event is
 * never missed. Anything that must survive the worker stopping lives in the
 * companion (jobs.json) or chrome.storage, not in these variables.
 */
import { browser, type Browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { HostConnection } from '@/lib/host';
import {
  PANEL_PORT,
  type BackgroundState,
  type BackgroundToPanel,
  type PanelToBackground,
} from '@/lib/messages';
import {
  applyJobEvent,
  isActive,
  type ErrorInfo,
  type HelloData,
  type HostEvent,
  type HostRequest,
  type PickFolderData,
} from '@/lib/protocol';
import { describeGrab, loadLastGrab, STORAGE_KEYS, type LastGrab } from '@/lib/settings';
import { parseSupportedUrl, type SupportedUrl } from '@/lib/urls';

const BADGE_BLUE = '#2458E6';
const BADGE_WARM = '#A34A0C';

export default defineBackground(() => {
  const state: BackgroundState = { host: { kind: 'connecting' }, hello: null, jobs: [], notice: null };
  const panels = new Set<Browser.runtime.Port>();
  let lastGrab: LastGrab | null = null;
  let failedWhileClosed = false;
  let broadcastQueued = false;

  const host = new HostConnection(onHostEvent, (status) => {
    state.host = status;
    broadcast();
  }, (hello) => {
    setHello(hello);
    state.notice = null;
  });

  // ---- side panel: open from the toolbar icon ----
  void browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

  // ---- state fan-out ----
  function broadcast(): void {
    updateBadge();
    if (broadcastQueued) return;
    broadcastQueued = true;
    // coalesce bursts of progress events into one message per tick
    setTimeout(() => {
      broadcastQueued = false;
      const msg: BackgroundToPanel = { kind: 'state', state };
      for (const port of panels) safePost(port, msg);
    }, 0);
  }

  function safePost(port: Browser.runtime.Port, msg: BackgroundToPanel): void {
    try {
      port.postMessage(msg);
    } catch {
      panels.delete(port);
    }
  }

  function setHello(hello: HelloData): void {
    state.hello = { ...hello, jobs: [] };
    state.jobs = hello.jobs;
    broadcast();
  }

  function setRecents(recents: string[]): void {
    if (state.hello) state.hello = { ...state.hello, recents };
  }

  function onHostEvent(event: HostEvent): void {
    if (event.type === 'notice') {
      state.notice = event.message;
    } else {
      state.jobs = applyJobEvent(state.jobs, event);
      if (event.type === 'error' && panels.size === 0) failedWhileClosed = true;
    }
    broadcast();
  }

  function updateBadge(): void {
    const active = state.jobs.filter(isActive).length;
    if (failedWhileClosed) {
      void browser.action.setBadgeBackgroundColor({ color: BADGE_WARM });
      void browser.action.setBadgeText({ text: '!' });
    } else {
      void browser.action.setBadgeBackgroundColor({ color: BADGE_BLUE });
      void browser.action.setBadgeText({ text: active ? String(active) : '' });
    }
  }

  // ---- requests from panels (and quick grab) ----
  async function forward(msg: HostRequest): Promise<unknown> {
    const data = await host.send(msg);
    if (msg.type === 'pick_folder' || msg.type === 'download') {
      setRecents((data as PickFolderData).recents);
    } else if (msg.type === 'clear_jobs') {
      state.jobs = (data as { jobs: HelloData['jobs'] }).jobs;
    } else if (msg.type === 'hello') {
      setHello(data as HelloData);
    }
    broadcast();
    return data;
  }

  function toError(err: unknown): ErrorInfo {
    if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string') {
      return { message: err.message, hint: 'hint' in err && typeof err.hint === 'string' ? err.hint : null };
    }
    return { message: String(err), hint: null };
  }

  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== PANEL_PORT) return;
    panels.add(port);
    failedWhileClosed = false;
    if (!host.connected && state.host.kind !== 'connecting') host.reconnect();
    safePost(port, { kind: 'state', state });
    updateBadge();
    port.onMessage.addListener((msg: PanelToBackground) => {
      if (msg.kind === 'reconnect') {
        host.reconnect();
        return;
      }
      forward(msg.msg).then(
        (data) => safePost(port, { kind: 'response', rid: msg.rid, ok: true, data }),
        (err: unknown) => safePost(port, { kind: 'response', rid: msg.rid, ok: false, error: toError(err) }),
      );
    });
    port.onDisconnect.addListener(() => panels.delete(port));
  });

  // ---- ⌥⇧Y: grab with the last-used settings ----
  void loadLastGrab().then((value) => {
    lastGrab = value;
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && STORAGE_KEYS.lastGrab in changes) {
      lastGrab = (changes[STORAGE_KEYS.lastGrab]?.newValue as LastGrab | undefined) ?? null;
    }
  });

  async function quickGrab(target: SupportedUrl, title: string | undefined, grab: LastGrab): Promise<void> {
    try {
      await forward({
        type: 'download',
        url: target.canonical,
        dest: grab.dest,
        mode: grab.mode,
        video: grab.video,
        audio: grab.audio,
        subs: grab.subs,
        subLang: grab.subLang,
        subAuto: grab.subAuto,
        range: null,
        title: title?.replace(/ - YouTube$|\s*\|\s*TikTok$/, ''),
      });
    } catch (err) {
      if (panels.size === 0) failedWhileClosed = true;
      updateBadge();
      const error = toError(err);
      void host.send({ type: 'notify', title: 'GRABBR couldn’t start', message: error.hint ?? error.message }).catch(() => {});
    }
  }

  browser.commands.onCommand.addListener((command, tab) => {
    if (command !== 'grab-now' || !tab) return;
    const target = parseSupportedUrl(tab.url);
    if (!target || !lastGrab) {
      // Nothing to reuse yet: open the panel (this still counts as the user gesture).
      if (tab.windowId !== undefined) void browser.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
      return;
    }
    void quickGrab(target, tab.title, lastGrab);
  });

  // Connect right away: the open port keeps this worker (and running jobs) alive.
  host.connect();

  // Exposed for debugging from the service worker console.
  Object.assign(globalThis, { grabbr: { state, host, describeGrab } });
});
