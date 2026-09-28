import { MotionConfig } from 'motion/react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnalysisChips } from '@/components/AnalysisChips';
import { Backdrop } from '@/components/Backdrop';
import { ClipMode } from '@/components/clip/ClipMode';
import { CompanionMissing } from '@/components/CompanionMissing';
import { PrimaryButton, QuietButton } from '@/components/controls';
import { Header } from '@/components/Header';
import { AudioIcon, ClipIcon, CloseIcon, DownloadIcon, PackIcon } from '@/components/icons';
import { LibraryView } from '@/components/library/LibraryView';
import { LiquidGlass } from '@/components/LiquidGlass';
import { AudioMode } from '@/components/modes/AudioMode';
import { ToolsMode, type ToolKind } from '@/components/modes/ToolsMode';
import { VideoMode } from '@/components/modes/VideoMode';
import { ModeTabs, panelId, tabId as tabElementId, type ModeTab } from '@/components/ModeTabs';
import { NowPlayingCard } from '@/components/NowPlayingCard';
import { QueueDrawer } from '@/components/QueueDrawer';
import { SaveTo } from '@/components/SaveTo';
import { SettingsSheet } from '@/components/SettingsSheet';
import { AUDIO_FORMAT_LABEL } from '@/lib/audio';
import { RequestError, useBridge } from '@/lib/bridge';
import { clipLength, EMPTY_MARKS, rangeForExport } from '@/lib/clip';
import { cleanTabTitle, folderLabel, homeFromLogsDir } from '@/lib/format';
import { buildToolRequest } from '@/lib/grabs';
import { AUTO_ANALYSIS_MAX_SECONDS, useActiveTab, useAnalysis, useLiveStatus, usePlayhead, usePrefs, useProbe, useWaveform, type ActiveTab } from '@/lib/hooks';
import { DEFAULT_AUDIO, isActive, type DownloadOptions, type ErrorInfo, type LibraryItem } from '@/lib/protocol';
import { loadLastGrab, saveLastGrab } from '@/lib/settings';
import { parseSupportedUrl } from '@/lib/urls';

const HOST_PROBLEMS = new Set(['missing', 'forbidden', 'failed']);

export function App() {
  const bridge = useBridge();
  const { state } = bridge;
  const activeTab = useActiveTab();
  const [prefs, setPrefs] = usePrefs();
  const hostKind = state?.host.kind ?? 'connecting';
  const hostReady = hostKind === 'connected';

  const [view, setView] = useState<'main' | 'library'>('main');
  const [reexport, setReexport] = useState<LibraryItem | null>(null);

  // What we're grabbing from: the tab's video, or a library item being re-exported.
  const tab: ActiveTab | null = useMemo(() => {
    if (!reexport?.url) return activeTab;
    return { tabId: -1, title: reexport.title, url: reexport.url, supported: parseSupportedUrl(reexport.url) };
  }, [activeTab, reexport]);
  const url = tab?.supported?.canonical ?? null;
  const pageTabId = !reexport && activeTab?.supported ? activeTab.tabId : null;

  const [probe, retryProbe] = useProbe(bridge, url, hostReady);
  const probeData = probe.kind === 'ready' ? probe.data : null;

  const [mode, setMode] = useState<ModeTab>(prefs.mode);
  const [subLang, setSubLang] = useState<string | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toolBusy, setToolBusy] = useState<ToolKind | null>(null);
  const [error, setError] = useState<ErrorInfo | null>(null);

  const wave = useWaveform(bridge, url, hostReady && mode === 'clip');

  // BPM/key: automatic for song-length videos once the probe is in, on demand for long ones.
  const caps = state?.hello?.capabilities;
  const canAnalyze = hostReady && caps?.analysis !== false && !!probeData && !probeData.isLive;
  const [analysis, runAnalysis] = useAnalysis(bridge, canAnalyze ? url : null, (probeData?.duration ?? Infinity) <= AUTO_ANALYSIS_MAX_SECONDS);
  const beats = analysis.kind === 'ready' ? analysis.data.beats : [];
  const downbeats = analysis.kind === 'ready' ? analysis.data.downbeats : [];
  const playhead = usePlayhead(mode === 'clip' ? pageTabId : null);
  const live = useLiveStatus(mode === 'tools' ? pageTabId : null);
  const marks = (url && state?.clips[url]) || EMPTY_MARKS;

  useEffect(() => setMode(prefs.mode), [prefs.mode]);
  useEffect(() => setSubLang(probeData?.defaultSubtitle ?? null), [probeData]);
  useEffect(() => setError(null), [url, mode]);

  const jobs = state?.jobs ?? [];
  const recents = state?.hello?.recents ?? [];
  const home = homeFromLogsDir(state?.hello?.logsDir);
  const updating = jobs.some((j) => j.kind === 'update_ytdlp' && isActive(j));

  const changeMode = (next: ModeTab) => {
    setMode(next);
    if (next === 'video' || next === 'audio') setPrefs((p) => ({ ...p, mode: next }));
  };

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof RequestError ? err.info : { message: err instanceof Error ? err.message : String(err) });
    }
  };

  const setLive = (on: boolean) =>
    run(async () => {
      if (pageTabId !== null) await bridge.act({ type: 'live-upscale', tabId: pageTabId, on });
    });

  const chooseFolder = () =>
    run(async () => {
      const picked = await bridge.request({ type: 'pick_folder' });
      if (picked.path) setPrefs((p) => ({ ...p, dest: { kind: 'folder', path: picked.path! } }));
    });

  const resolveDest = async (): Promise<string | null> => {
    if (prefs.dest.kind === 'folder') return prefs.dest.path;
    return (await bridge.request({ type: 'pick_folder' })).path;
  };

  const grab = () =>
    run(async () => {
      if (!url) return;
      setBusy(true);
      try {
        const dest = await resolveDest();
        if (!dest) return; // picker cancelled
        const title = probeData?.title ?? cleanTabTitle(tab?.title ?? '');
        let req: DownloadOptions;
        if (mode === 'clip') {
          const range = rangeForExport(marks, probeData?.fps ?? 30, probeData?.duration ?? null);
          if (!range) throw new Error('Set In and Out first.');
          req = {
            url, dest, title, range, subs: 'off', subLang: null, subAuto: false,
            mode: prefs.clipOutput === 'wav' ? 'audio' : 'video',
            video: prefs.video,
            audio: prefs.clipOutput === 'wav' ? { ...prefs.audio, format: 'wav' } : prefs.audio, // clip audio: loudness only
          };
        } else if (mode === 'video' || mode === 'audio') {
          const sub = mode === 'video' && prefs.subs !== 'off' ? probeData?.subtitles.find((s) => s.lang === subLang) : undefined;
          req = {
            url, dest, title, mode, range: null,
            video: prefs.video,
            audio: prefs.audio,
            subs: sub ? prefs.subs : 'off',
            subLang: sub?.lang ?? null,
            subAuto: sub?.auto ?? false,
          };
        } else {
          return;
        }
        await bridge.request({ type: 'download', ...req });
        if (req.range) {
          const last = await loadLastGrab();
          if (last) await saveLastGrab({ ...last, dest });
        } else {
          await saveLastGrab({ mode: req.mode, video: req.video, audio: req.audio, subs: req.subs, subLang: req.subLang, subAuto: req.subAuto, dest });
        }
        setQueueOpen(true);
        setReexport(null);
      } finally {
        setBusy(false);
      }
    });

  const runTool = (kind: ToolKind) =>
    run(async () => {
      if (!url) return;
      setToolBusy(kind);
      try {
        const dest = await resolveDest();
        if (!dest) return;
        const req = buildToolRequest({
          url,
          dest,
          title: probeData?.title ?? cleanTabTitle(tab?.title ?? ''),
          prefs,
          marks,
          fps: probeData?.fps ?? 30,
          duration: probeData?.duration ?? null,
        });
        await bridge.request({ type: kind, ...req });
        setQueueOpen(true);
      } finally {
        setToolBusy(null);
      }
    });

  const saveLine = (
    <p className="-mt-1 px-1 text-center text-[11.5px] text-ink-2">
      Saves to {prefs.dest.kind === 'folder' ? folderLabel(prefs.dest.path, home) : 'a folder you pick'} ·{' '}
      <button type="button" className="font-semibold text-blue-text" onClick={() => void chooseFolder()}>
        Change
      </button>
    </p>
  );

  const startReexport = (item: LibraryItem) => {
    const s = item.settings;
    setReexport(item);
    setView('main');
    setPrefs((p) => ({
      ...p,
      video: s.video ?? p.video,
      audio: s.audio ? { ...DEFAULT_AUDIO, ...s.audio } : p.audio,
      subs: s.subs ?? p.subs,
      clipOutput: item.kind === 'clip' && s.mode === 'audio' ? 'wav' : item.kind === 'clip' ? 'video' : p.clipOutput,
    }));
    if (item.kind === 'clip' && s.range && item.url) {
      void bridge.act({ type: 'set-marks', url: item.url, marks: { in: s.range.start, out: s.range.end }, tabId: null });
      setMode('clip');
    } else if (s.mode === 'audio' || s.mode === 'video') {
      changeMode(s.mode);
    }
  };

  const grabLabel = useMemo(() => {
    if (mode === 'audio') return `Grab audio · ${AUDIO_FORMAT_LABEL[prefs.audio.format]}`;
    if (mode === 'clip') {
      const len = clipLength(marks);
      return len !== null ? `Grab clip · ${len.toFixed(1)}s` : 'Grab clip';
    }
    return 'Grab video';
  }, [mode, prefs.audio.format, marks]);

  const hostProblem = state && (HOST_PROBLEMS.has(hostKind) || (hostKind === 'disconnected' && !state.hello));
  const grabIcon = mode === 'audio' ? <AudioIcon size={19} /> : mode === 'clip' ? <ClipIcon size={19} /> : <DownloadIcon size={19} />;
  const canGrab = hostReady && !!url && (mode !== 'clip' || clipLength(marks) !== null);

  return (
    <MotionConfig reducedMotion="user">
      <Backdrop />
      <div className="relative z-10 mx-auto flex min-h-screen max-w-[560px] flex-col gap-3 px-3.5 pt-3.5">
        {view === 'library' ? (
          <LibraryView bridge={bridge} connected={hostReady} onBack={() => setView('main')} onReexport={startReexport} />
        ) : (
          <>
            <Header status={hostKind} onStatusClick={() => setSettingsOpen(true)} onLibrary={() => setView('library')} libraryDisabled={!hostReady} />

            {hostProblem ? (
              <CompanionMissing status={state.host} onRetry={bridge.reconnect} />
            ) : (
              <>
                {reexport ? (
                  <div className="flex items-center gap-2 rounded-2xl bg-[rgba(255,138,61,0.14)] py-1 pr-1 pl-3.5">
                    <p className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-warm-text">Re-exporting from your library</p>
                    <QuietButton onClick={() => setReexport(null)} aria-label="Stop re-exporting and go back to the current tab">
                      <CloseIcon size={14} />
                      Back to tab
                    </QuietButton>
                  </div>
                ) : null}
                <NowPlayingCard
                  tab={tab}
                  probe={probe}
                  hostReady={hostReady}
                  onRetry={retryProbe}
                  chips={canAnalyze ? <AnalysisChips state={analysis} onRun={runAnalysis} /> : undefined}
                />
                <ModeTabs value={mode} onChange={changeMode} />

                <div role="tabpanel" id={panelId(mode)} aria-labelledby={tabElementId(mode)} className="flex flex-col gap-3">
                  {mode === 'clip' && url ? (
                    <ClipMode
                      bridge={bridge}
                      url={url}
                      tabId={pageTabId}
                      probe={probeData}
                      wave={wave}
                      playhead={playhead}
                      marks={marks}
                      prefs={prefs}
                      onPrefs={setPrefs}
                      beats={beats}
                      downbeats={downbeats}
                      onError={(message) => setError({ message })}
                    />
                  ) : mode === 'clip' ? (
                    <Placeholder icon={<ClipIcon size={20} />} text="Open a YouTube or TikTok video to clip it." />
                  ) : mode === 'tools' && url ? (
                    <ToolsMode
                      prefs={prefs}
                      onPrefs={setPrefs}
                      marks={marks}
                      caps={caps}
                      disabled={!hostReady}
                      busy={toolBusy}
                      onRun={(kind) => void runTool(kind)}
                      saveLine={saveLine}
                      probe={probeData}
                      live={live}
                      onLive={(on) => void setLive(on)}
                    />
                  ) : mode === 'tools' ? (
                    <Placeholder icon={<PackIcon size={20} />} text="Open a YouTube or TikTok video to use the tools." />
                  ) : (
                    <LiquidGlass variant="glass" radius={22} className="flex flex-col gap-4 p-4" as="section">
                      {mode === 'video' ? (
                        <VideoMode prefs={prefs} probe={probeData} subLang={subLang} onPrefs={setPrefs} onSubLang={setSubLang} />
                      ) : (
                        <AudioMode prefs={prefs} onPrefs={setPrefs} reverbAvailable={caps?.reverb !== false} />
                      )}
                      <section className="flex flex-col gap-2">
                        <h3 className="micro-label">Save to</h3>
                        <SaveTo
                          dest={prefs.dest}
                          recents={recents}
                          home={home}
                          onChange={(dest) => setPrefs((p) => ({ ...p, dest }))}
                          onChoose={() => void chooseFolder()}
                          disabled={!hostReady}
                        />
                      </section>
                    </LiquidGlass>
                  )}
                </div>

                {mode !== 'tools' && (
                  <>
                    <PrimaryButton icon={grabIcon} keycap={mode === 'clip' ? undefined : '⌥⇧Y'} keycapLabel="Shortcut Option Shift Y" disabled={!canGrab} busy={busy} onClick={() => void grab()}>
                      {grabLabel}
                    </PrimaryButton>
                    {mode === 'clip' ? saveLine : null}
                  </>
                )}
                {error && (
                  <p role="alert" className="px-1 text-[12.5px] leading-snug text-warm-text">
                    {error.message}
                    {error.hint ? <span className="block text-ink-2">{error.hint}</span> : null}
                  </p>
                )}
              </>
            )}
          </>
        )}

        {view === 'main' && (
          <QueueDrawer
            jobs={jobs}
            open={queueOpen}
            onToggle={() => setQueueOpen((o) => !o)}
            onCancel={(jobId) => void run(async () => void (await bridge.request({ type: 'cancel', jobId })))}
            onReveal={(path) => void run(async () => void (await bridge.request({ type: 'reveal', path })))}
            onClear={() => void run(async () => void (await bridge.request({ type: 'clear_jobs' })))}
          />
        )}
      </div>

      <SettingsSheet
        bridge={bridge}
        open={settingsOpen}
        state={state}
        updating={updating}
        onClose={() => setSettingsOpen(false)}
        onUpdateYtdlp={() =>
          void run(async () => {
            await bridge.request({ type: 'update_ytdlp' });
            setQueueOpen(true);
          })
        }
        onOpenLogs={() => void run(async () => void (await bridge.request({ type: 'open_logs' })))}
        onReconnect={bridge.reconnect}
      />
    </MotionConfig>
  );
}

function Placeholder({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <LiquidGlass variant="glass" radius={22} className="p-4">
      <div className="flex items-center gap-3 py-1 text-ink-2">
        <span className="grid size-10 flex-none place-items-center rounded-xl bg-[rgba(36,88,230,0.1)] text-blue-text">{icon}</span>
        <p className="text-[13px]">{text}</p>
      </div>
    </LiquidGlass>
  );
}
