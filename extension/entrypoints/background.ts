/**
 * Background service worker: owns the native port, keeps job and clip state,
 * fans events out to side panels and player pills, handles the shortcuts.
 *
 * Listeners are registered synchronously inside main() so a waking event is
 * never missed. Anything that must survive the worker stopping lives in the
 * companion (jobs.json) or chrome.storage, not in these variables.
 */
import { browser, type Browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { EMPTY_MARKS, markIn, markOut, timecode, type ClipMarks } from '@/lib/clip';
import { buildQuickRequest, buildToolRequest, pillInfo, quickDest, type QuickKind } from '@/lib/grabs';
import { HostConnection } from '@/lib/host';
import {
  PANEL_PORT,
  type BackgroundState,
  type BackgroundToPanel,
  type PanelAction,
  type PanelToBackground,
} from '@/lib/messages';
import type { FromContent, PillGrabResult, PlayheadInfo, ToContent } from '@/lib/player';
import {
  applyJobEvent,
  isActive,
  type DownloadOptions,
  type ErrorInfo,
  type HelloData,
  type HostEvent,
  type HostRequest,
  type PickFolderData,
} from '@/lib/protocol';
import { DEFAULT_PREFS, loadLastGrab, loadPrefs, normalizeLastGrab, normalizePrefs, STORAGE_KEYS, type GrabPrefs, type LastGrab } from '@/lib/settings';
import { parseSupportedUrl } from '@/lib/urls';

const BADGE_BLUE = '#2458E6';
const BADGE_WARM = '#A34A0C';

class UserFacingError extends Error {
  constructor(
    message: string,
    readonly hint: string | null = null,
  ) {
    super(message);
  }
}

export default defineBackground(() => {
  const state: BackgroundState = { host: { kind: 'connecting' }, hello: null, jobs: [], notice: null, clips: {} };
  const panels = new Set<Browser.runtime.Port>();
  let lastGrab: LastGrab | null = null;
  let prefs: GrabPrefs = DEFAULT_PREFS;
  let failedWhileClosed = false;
  let broadcastQueued = false;

  const host = new HostConnection(
    onHostEvent,
    (status) => {
      state.host = status;
      broadcast();
    },
    (hello) => {
      setHello(hello);
      state.notice = null;
    },
  );

  void browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

  // ---- state fan-out ----
  function broadcast(): void {
    updateBadge();
    if (broadcastQueued) return;
    broadcastQueued = true;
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

  function onHostEvent(event: HostEvent): void {
    if (event.type === 'notice') state.notice = event.message;
    else {
      state.jobs = applyJobEvent(state.jobs, event);
      if (event.type === 'error' && panels.size === 0) failedWhileClosed = true;
    }
    broadcast();
  }

  function updateBadge(): void {
    const active = state.jobs.filter(isActive).length;
    void browser.action.setBadgeBackgroundColor({ color: failedWhileClosed ? BADGE_WARM : BADGE_BLUE });
    void browser.action.setBadgeText({ text: failedWhileClosed ? '!' : active ? String(active) : '' });
  }

  // ---- companion requests ----
  async function forward(msg: HostRequest): Promise<unknown> {
    const data = await host.send(msg);
    if (state.hello && data && typeof data === 'object' && 'recents' in data && Array.isArray(data.recents)) {
      // pick_folder, download and the Tools jobs all return the updated recent folders
      state.hello = { ...state.hello, recents: (data as PickFolderData).recents };
    } else if (msg.type === 'clear_jobs') {
      state.jobs = (data as { jobs: HelloData['jobs'] }).jobs;
    } else if (msg.type === 'hello') {
      setHello(data as HelloData);
    }
    broadcast();
    return data;
  }

  function toError(err: unknown): ErrorInfo {
    if (err instanceof UserFacingError) return { message: err.message, hint: err.hint };
    if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string') {
      return { message: err.message, hint: 'hint' in err && typeof err.hint === 'string' ? err.hint : null };
    }
    return { message: String(err), hint: null };
  }

  // ---- clip marks (per video URL, survive worker restarts via storage.session) ----
  const clipsReady = browser.storage.session.get('clips').then((got) => {
    state.clips = { ...(got.clips as Record<string, ClipMarks> | undefined), ...state.clips };
  });

  function sendToTab(tabId: number, msg: ToContent): Promise<unknown> {
    return browser.tabs.sendMessage(tabId, msg);
  }

  async function setMarks(url: string, marks: ClipMarks, tabId: number | null, toast?: string): Promise<void> {
    await clipsReady;
    state.clips = { ...state.clips, [url]: marks };
    void browser.storage.session.set({ clips: state.clips });
    broadcast();
    if (tabId !== null) void sendToTab(tabId, { type: 'clip:update', url, marks, toast }).catch(() => {});
  }

  async function playhead(tabId: number): Promise<PlayheadInfo> {
    try {
      const info = (await sendToTab(tabId, { type: 'player:get' })) as PlayheadInfo | undefined;
      if (info && Number.isFinite(info.t)) return info;
    } catch {
      /* no content script in this tab */
    }
    throw new UserFacingError('GRABBR can’t see the video player in this tab.', 'Reload the tab once, then try again.');
  }

  async function mark(which: 'in' | 'out', tabId: number, url: string): Promise<ClipMarks> {
    await clipsReady;
    const { t } = await playhead(tabId);
    const current = state.clips[url] ?? EMPTY_MARKS;
    const next = which === 'in' ? markIn(current, t) : markOut(current, t);
    if (!next) {
      void sendToTab(tabId, { type: 'clip:update', url, marks: current, toast: 'Out has to be after In' }).catch(() => {});
      throw new UserFacingError('Out has to be after In.');
    }
    await setMarks(url, next, tabId, `${which === 'in' ? 'In' : 'Out'} set at ${timecode(t)}`);
    return next;
  }

  async function runAction(action: PanelAction): Promise<unknown> {
    switch (action.type) {
      case 'mark':
        return mark(action.which, action.tabId, action.url);
      case 'set-marks':
        await setMarks(action.url, action.marks, action.tabId);
        return action.marks;
      case 'seek':
        return sendToTab(action.tabId, { type: 'player:seek', t: action.t });
      case 'live-upscale':
        try {
          return await sendToTab(action.tabId, { type: 'live:set', on: action.on });
        } catch {
          throw new UserFacingError('GRABBR can’t see the video player in this tab.', 'Reload the tab once, then try again.');
        }
    }
  }

  // ---- side panels ----
  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== PANEL_PORT) return;
    panels.add(port);
    failedWhileClosed = false;
    if (!host.connected && state.host.kind !== 'connecting') host.reconnect();
    void clipsReady.then(() => safePost(port, { kind: 'state', state }));
    updateBadge();
    port.onMessage.addListener((msg: PanelToBackground) => {
      if (msg.kind === 'reconnect') {
        host.reconnect();
        return;
      }
      const work = msg.kind === 'request' ? forward(msg.msg) : runAction(msg.action);
      work.then(
        (data) => safePost(port, { kind: 'response', rid: msg.rid, ok: true, data }),
        (err: unknown) => safePost(port, { kind: 'response', rid: msg.rid, ok: false, error: toError(err) }),
      );
    });
    port.onDisconnect.addListener(() => panels.delete(port));
  });

  // ---- prefs mirrors (read synchronously inside user-gesture handlers) ----
  void loadLastGrab().then((v) => (lastGrab = v));
  void loadPrefs().then((v) => (prefs = v));
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (STORAGE_KEYS.lastGrab in changes) lastGrab = normalizeLastGrab(changes[STORAGE_KEYS.lastGrab]?.newValue as LastGrab | undefined);
    if (STORAGE_KEYS.prefs in changes) prefs = normalizePrefs(changes[STORAGE_KEYS.prefs]?.newValue as Partial<GrabPrefs> | undefined);
  });

  // ---- quick grabs: ⌥⇧Y and the player pill ----
  /** Edit Pack from the pill: the clip if In/Out are set, else the whole video. */
  async function quickPack(url: string, title: string | undefined, tabId: number | null): Promise<string> {
    const target = parseSupportedUrl(url);
    const dest = quickDest(lastGrab, prefs);
    if (!target) throw new UserFacingError('Open a YouTube or TikTok video first.');
    if (!dest) throw new UserFacingError('Choose a save folder in the GRABBR panel first.');
    await clipsReady;
    const duration = tabId !== null ? ((await playhead(tabId).catch(() => null))?.duration ?? null) : null;
    const req = buildToolRequest({
      url: target.canonical,
      title: title?.replace(/ - YouTube$|\s*\|\s*TikTok$/, ''),
      dest,
      prefs,
      marks: state.clips[target.canonical] ?? EMPTY_MARKS,
      duration,
    });
    await forward({ type: 'edit_pack', ...req });
    return req.range ? `Building Edit Pack · ${(req.range.end - req.range.start).toFixed(1)}s` : 'Building Edit Pack';
  }

  async function quickGrab(kind: QuickKind, url: string, title: string | undefined, tabId: number | null): Promise<string> {
    const target = parseSupportedUrl(url);
    const dest = quickDest(lastGrab, prefs);
    if (!target) throw new UserFacingError('Open a YouTube or TikTok video first.');
    if (!dest) throw new UserFacingError('Choose a save folder in the GRABBR panel first.');
    await clipsReady;
    let duration: number | null = null;
    if (kind === 'clip' && tabId !== null) duration = (await playhead(tabId).catch(() => null))?.duration ?? null;
    const req = buildQuickRequest(kind, {
      url: target.canonical,
      title: title?.replace(/ - YouTube$|\s*\|\s*TikTok$/, ''),
      dest,
      last: lastGrab,
      prefs,
      marks: state.clips[target.canonical] ?? EMPTY_MARKS,
      duration,
    });
    if ('error' in req) throw new UserFacingError(req.error);
    await forward({ type: 'download', ...(req satisfies DownloadOptions) });
    return req.range ? `Grabbing clip · ${(req.range.end - req.range.start).toFixed(1)}s` : `Grabbing ${req.mode}`;
  }

  function reportQuickError(err: unknown): void {
    if (panels.size === 0) failedWhileClosed = true;
    updateBadge();
    const e = toError(err);
    void host.send({ type: 'notify', title: 'GRABBR couldn’t start', message: e.hint ?? e.message }).catch(() => {});
  }

  browser.commands.onCommand.addListener((command, tab) => {
    if (!tab?.id) return;
    const target = parseSupportedUrl(tab.url);
    if (command === 'grab-now') {
      if (!target || !lastGrab) {
        // Nothing to reuse yet: open the panel (still inside the shortcut's user gesture).
        if (tab.windowId !== undefined) void browser.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
        return;
      }
      quickGrab('last', target.canonical, tab.title, tab.id).catch(reportQuickError);
    } else if ((command === 'mark-in' || command === 'mark-out') && target) {
      mark(command === 'mark-in' ? 'in' : 'out', tab.id, target.canonical).catch(() => {});
    }
  });

  // ---- messages from the player pill ----
  browser.runtime.onMessage.addListener((raw, sender, sendResponse) => {
    const msg = raw as FromContent;
    const tabId = sender.tab?.id ?? null;
    if (msg.type === 'pill:info') {
      void clipsReady.then(() => {
        const url = parseSupportedUrl(msg.url)?.canonical;
        sendResponse(pillInfo(lastGrab, prefs, (url && state.clips[url]) || EMPTY_MARKS));
      });
      return true;
    }
    if (msg.type === 'pill:open-panel') {
      if (sender.tab?.windowId !== undefined) void browser.sidePanel.open({ windowId: sender.tab.windowId }).catch(() => {});
      return false;
    }
    if (msg.type === 'pill:grab') {
      if (!quickDest(lastGrab, prefs) || (msg.kind === 'last' && !lastGrab)) {
        // Needs a folder / first grab: open the panel while we still have the click's user gesture.
        if (sender.tab?.windowId !== undefined) void browser.sidePanel.open({ windowId: sender.tab.windowId }).catch(() => {});
        sendResponse({ ok: false, message: 'Pick a folder in the GRABBR panel', openPanel: true } satisfies PillGrabResult);
        return false;
      }
      (msg.kind === 'pack' ? quickPack(msg.url, msg.title, tabId) : quickGrab(msg.kind, msg.url, msg.title, tabId)).then(
        (message) => sendResponse({ ok: true, message } satisfies PillGrabResult),
        (err: unknown) => sendResponse({ ok: false, message: toError(err).message } satisfies PillGrabResult),
      );
      return true;
    }
    return false;
  });

  // Connect right away: the open port keeps this worker (and running jobs) alive.
  host.connect();

  // Exposed for debugging from the service worker console.
  Object.assign(globalThis, { grabbr: { state, host } });
});
