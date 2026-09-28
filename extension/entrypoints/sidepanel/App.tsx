import { MotionConfig } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { Backdrop } from '@/components/Backdrop';
import { CompanionMissing } from '@/components/CompanionMissing';
import { PrimaryButton } from '@/components/controls';
import { Header } from '@/components/Header';
import { AudioIcon, ClipIcon, DownloadIcon, ToolsIcon } from '@/components/icons';
import { LiquidGlass } from '@/components/LiquidGlass';
import { AUDIO_LABEL, AudioMode } from '@/components/modes/AudioMode';
import { VideoMode } from '@/components/modes/VideoMode';
import { ModeTabs, panelId, tabId, type ModeTab } from '@/components/ModeTabs';
import { NowPlayingCard } from '@/components/NowPlayingCard';
import { QueueDrawer } from '@/components/QueueDrawer';
import { SaveTo } from '@/components/SaveTo';
import { SettingsSheet } from '@/components/SettingsSheet';
import { RequestError, useBridge } from '@/lib/bridge';
import { cleanTabTitle, homeFromLogsDir } from '@/lib/format';
import { useActiveTab, usePrefs, useProbe } from '@/lib/hooks';
import { isActive, type ErrorInfo } from '@/lib/protocol';
import { saveLastGrab } from '@/lib/settings';

const HOST_PROBLEMS = new Set(['missing', 'forbidden', 'failed']);

export function App() {
  const bridge = useBridge();
  const { state } = bridge;
  const tab = useActiveTab();
  const [prefs, setPrefs] = usePrefs();
  const hostKind = state?.host.kind ?? 'connecting';
  const hostReady = hostKind === 'connected';
  const url = tab?.supported?.canonical ?? null;
  const [probe, retryProbe] = useProbe(bridge, url, hostReady);
  const probeData = probe.kind === 'ready' ? probe.data : null;

  const [mode, setMode] = useState<ModeTab>(prefs.mode);
  const [subLang, setSubLang] = useState<string | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorInfo | null>(null);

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
      setError(err instanceof RequestError ? err.info : { message: String(err) });
    }
  };

  const chooseFolder = () =>
    run(async () => {
      const picked = await bridge.request({ type: 'pick_folder' });
      if (picked.path) setPrefs((p) => ({ ...p, dest: { kind: 'folder', path: picked.path! } }));
    });

  const grab = () =>
    run(async () => {
      if (!url || (mode !== 'video' && mode !== 'audio')) return;
      setBusy(true);
      try {
        let dest = prefs.dest.kind === 'folder' ? prefs.dest.path : null;
        if (!dest) {
          dest = (await bridge.request({ type: 'pick_folder' })).path;
          if (!dest) return; // picker cancelled
        }
        const sub = mode === 'video' && prefs.subs !== 'off' ? probeData?.subtitles.find((s) => s.lang === subLang) : undefined;
        const subs = sub ? prefs.subs : 'off';
        await bridge.request({
          type: 'download',
          url,
          dest,
          mode,
          video: prefs.video,
          audio: prefs.audio,
          subs,
          subLang: sub?.lang ?? null,
          subAuto: sub?.auto ?? false,
          range: null,
          title: probeData?.title ?? cleanTabTitle(tab?.title ?? ''),
        });
        await saveLastGrab({
          mode,
          video: prefs.video,
          audio: prefs.audio,
          subs,
          subLang: sub?.lang ?? null,
          subAuto: sub?.auto ?? false,
          dest,
        });
        setQueueOpen(true);
      } finally {
        setBusy(false);
      }
    });

  const grabLabel = useMemo(() => {
    if (mode === 'audio') return `Grab audio · ${AUDIO_LABEL[prefs.audio.format]}`;
    return 'Grab video';
  }, [mode, prefs.audio.format]);

  const hostProblem = state && (HOST_PROBLEMS.has(hostKind) || (hostKind === 'disconnected' && !state.hello));

  return (
    <MotionConfig reducedMotion="user">
      <Backdrop />
      <div className="relative z-10 mx-auto flex min-h-screen max-w-[560px] flex-col gap-3 px-3.5 pt-3.5">
        <Header
          status={hostKind}
          onStatusClick={() => setSettingsOpen(true)}
          onLibrary={() => {}}
          libraryDisabled
        />

        {hostProblem ? (
          <CompanionMissing status={state.host} onRetry={bridge.reconnect} />
        ) : (
          <>
            <NowPlayingCard tab={tab} probe={probe} hostReady={hostReady} onRetry={retryProbe} />
            <ModeTabs value={mode} onChange={changeMode} />

            <LiquidGlass
              variant="glass"
              radius={22}
              className="p-4"
              as="section"
              style={{}}
            >
              <div role="tabpanel" id={panelId(mode)} aria-labelledby={tabId(mode)} className="flex flex-col gap-4">
                {mode === 'video' && (
                  <VideoMode prefs={prefs} probe={probeData} subLang={subLang} onPrefs={setPrefs} onSubLang={setSubLang} />
                )}
                {mode === 'audio' && <AudioMode prefs={prefs} onPrefs={setPrefs} />}
                {mode === 'clip' && (
                  <ComingSoon icon={<ClipIcon size={20} />} text="Clip from the playhead arrives in Phase 2." />
                )}
                {mode === 'tools' && (
                  <ComingSoon icon={<ToolsIcon size={20} />} text="Edit Pack, stems, AE markers and upscaling arrive in Phases 4–5." />
                )}
                {(mode === 'video' || mode === 'audio') && (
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
                )}
              </div>
            </LiquidGlass>

            {(mode === 'video' || mode === 'audio') && (
              <PrimaryButton
                icon={mode === 'audio' ? <AudioIcon size={19} /> : <DownloadIcon size={19} />}
                keycap="⌥⇧Y"
                keycapLabel="Shortcut Option Shift Y"
                disabled={!hostReady || !url}
                busy={busy}
                onClick={() => void grab()}
              >
                {grabLabel}
              </PrimaryButton>
            )}
            {error && (
              <p role="alert" className="px-1 text-[12.5px] leading-snug text-warm-text">
                {error.message}
                {error.hint ? <span className="block text-ink-2">{error.hint}</span> : null}
              </p>
            )}
          </>
        )}

        <QueueDrawer
          jobs={jobs}
          open={queueOpen}
          onToggle={() => setQueueOpen((o) => !o)}
          onCancel={(jobId) => void run(async () => void (await bridge.request({ type: 'cancel', jobId })))}
          onReveal={(path) => void run(async () => void (await bridge.request({ type: 'reveal', path })))}
          onClear={() => void run(async () => void (await bridge.request({ type: 'clear_jobs' })))}
        />
      </div>

      <SettingsSheet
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

function ComingSoon({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div className="flex items-center gap-3 py-2 text-ink-2">
      <span className="grid size-10 place-items-center rounded-xl bg-[rgba(36,88,230,0.1)] text-blue-text">{icon}</span>
      <p className="text-[13px]">{text}</p>
    </div>
  );
}
