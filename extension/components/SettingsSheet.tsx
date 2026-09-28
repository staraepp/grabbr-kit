import { useEffect, useRef, type ReactNode } from 'react';
import { browser } from 'wxt/browser';
import type { BackgroundState } from '@/lib/messages';
import { GhostRound, QuietButton } from './controls';
import { CloseIcon, LogsIcon, RefreshIcon } from './icons';
import styles from './sheet.module.css';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className="text-[12.5px] text-ink-2">{label}</dt>
      <dd className="num m-0 truncate text-right text-[12px] text-ink">{children}</dd>
    </div>
  );
}

export function SettingsSheet({
  open,
  state,
  onClose,
  onUpdateYtdlp,
  onOpenLogs,
  onReconnect,
  updating,
}: {
  open: boolean;
  state: BackgroundState | null;
  onClose: () => void;
  onUpdateYtdlp: () => void;
  onOpenLogs: () => void;
  onReconnect: () => void;
  updating: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const caps = state?.hello?.capabilities;
  const connected = state?.host.kind === 'connected';
  const topaz = caps?.topaz;

  return (
    <dialog ref={ref} className={styles.sheet} aria-labelledby="settings-title" onClose={onClose} onCancel={onClose}>
      <div className="flex items-center justify-between gap-2">
        <h2 id="settings-title" className="font-display text-[16px] font-bold text-ink">
          Settings
        </h2>
        <GhostRound label="Close settings" onClick={onClose}>
          <CloseIcon size={16} />
        </GhostRound>
      </div>

      <section className="mt-3">
        <h3 className="micro-label">Companion</h3>
        <dl className="mt-1">
          <Row label="Status">{connected ? 'Running' : (state?.host.kind ?? 'unknown')}</Row>
          <Row label="Version">{state?.hello?.hostVersion ?? '–'}</Row>
          <Row label="yt-dlp">{caps?.ytdlp ?? '–'}</Row>
          <Row label="ffmpeg">{caps?.ffmpeg?.version ?? 'missing'}</Row>
          <Row label="deno (JS challenges)">{caps?.deno?.version ?? 'missing'}</Row>
          <Row label="Python">{caps ? `${caps.python} · ${caps.arch}` : '–'}</Row>
          <Row label="Topaz Video">{topaz?.detected ? `${topaz.app} found (optional)` : 'not installed (optional)'}</Row>
          <Row label="Extension ID">{browser.runtime.id}</Row>
        </dl>
        {state?.notice ? <p className="mt-2 text-[12px] text-blue-text">{state.notice}</p> : null}
        <div className="mt-3 flex flex-wrap gap-2">
          <QuietButton onClick={onUpdateYtdlp} disabled={!connected || updating}>
            <RefreshIcon size={15} />
            {updating ? 'Updating yt-dlp…' : 'Update yt-dlp'}
          </QuietButton>
          <QuietButton onClick={onOpenLogs} disabled={!connected}>
            <LogsIcon size={15} />
            Open logs folder
          </QuietButton>
          {!connected && (
            <QuietButton onClick={onReconnect}>
              <RefreshIcon size={15} />
              Reconnect
            </QuietButton>
          )}
        </div>
        <p className="mt-3 text-[12px] leading-relaxed text-ink-2">
          When YouTube or TikTok change something and grabs start failing, update yt-dlp first. The companion restarts itself afterwards.
        </p>
      </section>

      <section className="mt-4">
        <h3 className="micro-label">Privacy</h3>
        <p className="mt-1.5 text-[12px] leading-relaxed text-ink-2">
          Everything runs on this Mac. No analytics, no servers. The only network traffic is yt-dlp talking to YouTube or TikTok.
        </p>
      </section>
    </dialog>
  );
}
