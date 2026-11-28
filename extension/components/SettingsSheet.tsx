import { useEffect, useRef, useState, type ReactNode } from 'react';
import { browser } from 'wxt/browser';
import { RequestError, type Bridge } from '@/lib/bridge';
import type { BackgroundState } from '@/lib/messages';
import type { SettingsData } from '@/lib/protocol';
import { ChipGroup, GhostRound, QuietButton, Switch } from './controls';
import { AlertIcon, CloseIcon, LogsIcon, RefreshIcon } from './icons';
import styles from './sheet.module.css';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className="text-[12.5px] text-ink-2">{label}</dt>
      <dd className="num m-0 truncate text-right text-[12px] text-ink">{children}</dd>
    </div>
  );
}

const errorText = (e: unknown) => (e instanceof RequestError ? e.info.message : e instanceof Error ? e.message : String(e));

/**
 * Opt-in YouTube cookies. Off by default; the companion validates the profile and only ever
 * sends the cookies to YouTube. The warning stays visible while they're on.
 */
function YoutubeCookies({ bridge, open, connected }: { bridge: Bridge; open: boolean; connected: boolean }) {
  const [data, setData] = useState<SettingsData | null>(null);
  const [profile, setProfile] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // the bridge object changes with every background broadcast; fetch only when the sheet opens
  const bridgeRef = useRef(bridge);
  useEffect(() => {
    bridgeRef.current = bridge;
  });

  useEffect(() => {
    if (!open || !connected) return;
    let live = true;
    bridgeRef.current.request({ type: 'get_settings' }).then(
      (d) => {
        if (!live) return;
        setData(d);
        setProfile(d.settings.youtubeCookies.profile ?? '');
      },
      (e: unknown) => live && setError(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [open, connected]);

  const save = async (enabled: boolean, dir: string) => {
    setSaving(true);
    setError(null);
    try {
      setData(await bridgeRef.current.request({ type: 'set_settings', youtubeCookies: { enabled, profile: dir || null } }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  const on = !!data?.settings.youtubeCookies.enabled;
  const profiles = data?.chromeProfiles ?? [];

  return (
    <section className="mt-4" aria-labelledby="yt-cookies-title">
      <h3 id="yt-cookies-title" className="micro-label">
        YouTube
      </h3>
      <div className="mt-1.5 flex flex-col gap-2.5">
        <Switch
          label="Use browser cookies for YouTube"
          description={profile ? 'Off by default. Only for when YouTube keeps asking for a bot check.' : 'Pick the Chrome profile first.'}
          checked={on}
          disabled={!connected || saving || !profile}
          onChange={(v) => void save(v, profile)}
        />
        {profiles.length ? (
          <ChipGroup<string>
            label="Chrome profile for YouTube cookies"
            value={profile}
            options={profiles.map((p) => ({ value: p.dir, label: p.name, title: p.dir }))}
            disabled={!connected || saving}
            onChange={(dir) => {
              setProfile(dir);
              if (on) void save(true, dir);
            }}
          />
        ) : data ? (
          <p className="text-[12px] text-ink-2">{data.chromeProfilesProblem ?? 'No Chrome profiles found.'}</p>
        ) : null}
        {on ? (
          <div role="note" className="flex gap-2 rounded-2xl bg-[rgba(255,138,61,0.14)] px-3 py-2.5 text-[12px] leading-relaxed text-warm-text">
            <span className="mt-0.5 flex-none">
              <AlertIcon size={16} />
            </span>
            <p>
              Use a <strong>throwaway Google account</strong> in a <strong>separate Chrome profile</strong>, never your main one. YouTube can flag or limit
              accounts used with download tools. The cookies stay on this computer and are sent to YouTube only (never TikTok). Your operating system may ask to let the
              companion read Chrome’s cookie key.
            </p>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-[12px] text-warm-text">
            {error}
          </p>
        ) : null}
      </div>
    </section>
  );
}

export function SettingsSheet({
  bridge,
  open,
  state,
  onClose,
  onUpdateYtdlp,
  onOpenLogs,
  onReconnect,
  updating,
}: {
  bridge: Bridge;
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
          <Row label="Topaz Video">{topaz?.detected ? `${topaz.app} ${topaz.usable ? '· opt-in engine' : 'found, off'}` : 'not installed (optional)'}</Row>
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

      <YoutubeCookies bridge={bridge} open={open} connected={connected} />

      <section className="mt-4">
        <h3 className="micro-label">Privacy</h3>
        <p className="mt-1.5 text-[12px] leading-relaxed text-ink-2">
          Everything runs on this computer. No analytics, no servers. The only network traffic is yt-dlp talking to YouTube or TikTok, and YouTube requests are
          spaced 5–10 s apart so this computer never hammers it. Topaz Video, if you pick it, runs with networking blocked.
        </p>
      </section>
    </dialog>
  );
}
