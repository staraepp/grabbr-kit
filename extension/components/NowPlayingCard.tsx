import type { ReactNode } from 'react';
import { cleanTabTitle, formatDuration, shortError } from '@/lib/format';
import type { ProbeState } from '@/lib/hooks';
import type { ActiveTab } from '@/lib/hooks';
import { PLATFORM_LABEL } from '@/lib/urls';
import { GhostRound } from './controls';
import { RefreshIcon, VideoIcon } from './icons';
import { LiquidGlass } from './LiquidGlass';
import styles from './nowplaying.module.css';

export function NowPlayingCard({
  tab,
  probe,
  hostReady,
  onRetry,
  chips,
}: {
  tab: ActiveTab | null;
  probe: ProbeState;
  hostReady: boolean;
  onRetry: () => void;
  /** BPM / key chips (Phase 3). */
  chips?: ReactNode;
}) {
  if (!tab?.supported) {
    return (
      <LiquidGlass variant="hero" refract radius={24} className="p-3">
        <div className="flex items-center gap-3">
          <div className={`${styles.thumb} ${styles.thumbEmpty}`} aria-hidden="true">
            <VideoIcon size={26} />
          </div>
          <div className="min-w-0">
            <p className="text-[14px] font-semibold text-ink">Open a YouTube or TikTok video</p>
            <p className="mt-1 text-[12.5px] text-ink-2">Works on watch pages, Shorts, youtu.be links and single TikTok videos.</p>
          </div>
        </div>
      </LiquidGlass>
    );
  }

  const platform = PLATFORM_LABEL[tab.supported.platform];
  const data = probe.kind === 'ready' ? probe.data : null;
  const title = data?.title ?? (cleanTabTitle(tab.title) || 'Reading video…');
  const loading = probe.kind === 'loading' || (!data && probe.kind !== 'error');

  return (
    <LiquidGlass variant="hero" refract fringe radius={24} className="p-3" as="section">
      <div className="flex gap-3" aria-busy={loading || undefined}>
        <div className={styles.thumb}>
          {data?.thumbnail ? (
            <img src={data.thumbnail} alt="" className={styles.thumbImg} />
          ) : (
            <div className={`${styles.thumbFill} ${loading ? styles.shimmer : ''}`} aria-hidden="true" />
          )}
          {data?.duration ? <span className={`${styles.duration} num`}>{formatDuration(data.duration)}</span> : null}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className={`${styles.title} text-[14px] leading-[1.28] font-semibold text-ink`} title={title}>
            {title}
          </h2>
          <p className="mt-1 truncate text-[12.5px] text-ink-2">
            {data?.uploader ? `@${data.uploader.replace(/^@/, '')} · ${platform}` : platform}
          </p>
          {probe.kind === 'error' ? (
            <div className="mt-1.5 flex items-start gap-2">
              <p className="flex-1 text-[12px] leading-snug text-warm-text" role="alert" title={probe.error.message}>
                {probe.error.hint ?? shortError(probe.error.message)}
                {probe.error.hint ? <span className="mt-0.5 block text-[11px] text-ink-2">{shortError(probe.error.message)}</span> : null}
              </p>
              <GhostRound label="Try reading the video again" onClick={onRetry}>
                <RefreshIcon size={16} />
              </GhostRound>
            </div>
          ) : !hostReady && !data ? (
            <p className="mt-1.5 text-[12px] text-ink-2">Waiting for the companion…</p>
          ) : loading ? (
            <p className="mt-1.5 text-[12px] text-ink-2">Reading video…</p>
          ) : (
            chips && <div className="mt-auto flex flex-wrap gap-1.5 pt-1.5">{chips}</div>
          )}
        </div>
      </div>
    </LiquidGlass>
  );
}
