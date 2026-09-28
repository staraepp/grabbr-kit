import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { safeId } from '@/lib/displacement';
import { fileName, formatEta } from '@/lib/format';
import { isActive, type JobSnapshot } from '@/lib/protocol';
import { GhostRound, ProgressBar, QuietButton } from './controls';
import { AlertIcon, AudioIcon, CheckIcon, ChevronIcon, CloseIcon, DownloadIcon, MarkersIcon, PackIcon, RefreshIcon, RevealIcon, StemsIcon, UpscaleIcon } from './icons';
import { LiquidGlass } from './LiquidGlass';
import { GooFilter } from './Goo';
import { EASE_OUT, SPRING_MORPH } from './motion';
import styles from './queue.module.css';

const AUDIO_EXT = /\.(wav|mp3|m4a|aac|flac|opus)$/i;

function overall(jobs: JobSnapshot[]): number | null {
  const active = jobs.filter(isActive);
  if (!active.length) return null;
  const known = active.filter((j) => j.percent !== null);
  if (!known.length) return null;
  return known.reduce((sum, j) => sum + (j.percent ?? 0), 0) / active.length;
}

function statusLine(job: JobSnapshot): string {
  switch (job.status) {
    case 'queued':
      return 'Waiting…';
    case 'running': {
      const pct = job.percent !== null ? `${Math.round(job.percent)}%` : null;
      return [job.stage, pct, formatEta(job.eta)].filter(Boolean).join(' · ');
    }
    case 'done':
      return `Done · ${job.detail}`;
    case 'cancelled':
      return 'Cancelled';
    case 'interrupted':
      return 'Interrupted';
    case 'error':
      return job.error?.message ?? 'Failed';
  }
}

function JobTile({ job }: { job: JobSnapshot }) {
  if (job.status === 'done')
    return (
      <span className={`${styles.tile} ${styles.tileDone}`}>
        <CheckIcon size={18} />
      </span>
    );
  if (job.status === 'error' || job.status === 'interrupted')
    return (
      <span className={`${styles.tile} ${styles.tileWarn}`}>
        <AlertIcon size={18} />
      </span>
    );
  if (job.status === 'cancelled')
    return (
      <span className={styles.tile}>
        <CloseIcon size={18} />
      </span>
    );
  if (job.kind === 'update_ytdlp')
    return (
      <span className={styles.tile}>
        <RefreshIcon size={18} />
      </span>
    );
  const icon =
    job.kind === 'edit_pack' ? <PackIcon size={18} />
    : job.kind === 'stems' ? <StemsIcon size={18} />
    : job.kind === 'markers' ? <MarkersIcon size={18} />
    : job.kind === 'upscale' ? <UpscaleIcon size={18} />
    : /audio|wav|mp3|m4a/i.test(job.detail) ? <AudioIcon size={18} />
    : <DownloadIcon size={18} />;
  return <span className={styles.tile}>{icon}</span>;
}

const MELT_MS = 1300;

/** The progress bar melts into a round check pill: the bar drains left while a drop runs ahead
 *  of it and swells into the pill; the goo filter keeps them joined while they're close. */
function MeltCheck() {
  const id = safeId(`melt-${useId()}`);
  const [width, setWidth] = useState<number | null>(null);
  const measure = useCallback((el: HTMLDivElement | null) => {
    if (el) setWidth(el.offsetWidth);
  }, []);
  return (
    <div ref={measure} className={styles.melt} aria-hidden="true" data-melt="">
      {width ? (
        <>
          <GooFilter id={id} blur={3} />
          <div className={styles.meltGoo} style={{ filter: `url(#${id})` }}>
            <motion.span className={styles.meltBar} initial={{ scaleX: 1 }} animate={{ scaleX: 0 }} transition={{ duration: 0.5, ease: [0.55, 0, 0.45, 1] }} />
            <motion.span
              className={styles.meltDrop}
              initial={{ x: width - 14, top: 7, width: 14, height: 6 }}
              animate={{ x: 0, top: 0, width: 62, height: 20 }}
              transition={SPRING_MORPH}
            />
          </div>
          <motion.span className={styles.meltLabel} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3, duration: 0.2 }}>
            <CheckIcon size={12} />
            Done
          </motion.span>
        </>
      ) : null}
    </div>
  );
}

/** True for a moment after this row's job finishes while on screen (never for history rows). */
function useJustFinished(job: JobSnapshot): boolean {
  const reduce = useReducedMotion();
  const wasActive = useRef(isActive(job));
  const [melting, setMelting] = useState(false);
  useEffect(() => {
    if (wasActive.current && job.status === 'done' && !reduce) setMelting(true);
    wasActive.current = isActive(job);
  }, [job, reduce]);
  useEffect(() => {
    if (!melting) return;
    const t = window.setTimeout(() => setMelting(false), MELT_MS);
    return () => window.clearTimeout(t);
  }, [melting]);
  return melting;
}

function JobRow({ job, onCancel, onReveal }: { job: JobSnapshot; onCancel: (id: string) => void; onReveal: (path: string) => void }) {
  const name = job.status === 'done' && job.paths[0] ? fileName(job.paths[0]) : job.title;
  const active = isActive(job);
  const failed = job.status === 'error' || job.status === 'interrupted';
  const melting = useJustFinished(job);
  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={EASE_OUT}
      className={styles.row}
    >
      <JobTile job={melting ? { ...job, status: 'running' } : job} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-ink" title={job.paths[0] ?? job.title}>
          {name}
        </p>
        {active ? (
          <div className="mt-1.5 flex h-5 items-center gap-2">
            <div className="flex-1">
              <ProgressBar percent={job.percent} label={`${name} progress`} />
            </div>
          </div>
        ) : melting ? (
          <div className="mt-1.5">
            <MeltCheck />
          </div>
        ) : null}
        <p className={`mt-1 truncate text-[11.5px] ${failed ? 'text-warm-text' : 'text-ink-2'}`} title={statusLine(job)}>
          {active && job.percent !== null ? <span className="num">{statusLine(job)}</span> : statusLine(job)}
        </p>
        {failed && job.error?.hint ? <p className="mt-0.5 text-[11.5px] leading-snug text-ink-2">{job.error.hint}</p> : null}
      </div>
      {active ? (
        <GhostRound label={`Cancel ${name}`} onClick={() => onCancel(job.id)}>
          <CloseIcon size={16} />
        </GhostRound>
      ) : job.status === 'done' && job.paths[0] ? (
        <QuietButton onClick={() => onReveal(job.paths[0]!)} aria-label={`Reveal ${name} in Finder`}>
          Reveal
          <RevealIcon size={14} />
        </QuietButton>
      ) : null}
    </motion.li>
  );
}

export function QueueDrawer({
  jobs,
  open,
  onToggle,
  onCancel,
  onReveal,
  onClear,
}: {
  jobs: JobSnapshot[];
  open: boolean;
  onToggle: () => void;
  onCancel: (id: string) => void;
  onReveal: (path: string) => void;
  onClear: () => void;
}) {
  const listId = useId();
  const active = jobs.filter(isActive);
  const finished = jobs.length - active.length;
  const pct = overall(jobs);

  return (
    <div className={styles.dock}>
      <LiquidGlass variant="glass" radius={22} className={styles.drawer}>
        <div className="flex items-center gap-2 px-3.5 py-1.5">
          <button
            type="button"
            className={styles.toggle}
            aria-expanded={open}
            aria-controls={listId}
            onClick={onToggle}
          >
            <span className="text-[13px] font-semibold text-ink">Queue</span>
            {open || !active.length ? (
              <span className={styles.badge}>
                {active.length ? `${active.length} running` : jobs.length ? `${finished} finished` : 'Nothing running'}
              </span>
            ) : (
              <span className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="flex-1">
                  <ProgressBar percent={pct} label="Overall progress" />
                </span>
                <span className="num text-[11.5px] text-ink-2">
                  {active.length}
                  {pct !== null ? ` · ${Math.round(pct)}%` : ''}
                </span>
              </span>
            )}
            <span className="ml-auto flex-none text-ink-2">
              <ChevronIcon direction={open ? 'down' : 'up'} size={18} />
            </span>
          </button>
        </div>
        <AnimatePresence initial={false}>
          {open && (
            <motion.div
              id={listId}
              key="list"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={EASE_OUT}
              className="overflow-hidden"
            >
              {jobs.length === 0 ? (
                <p className="px-4 pb-4 text-[12.5px] text-ink-2">Grabs show up here. They keep running if you close the panel.</p>
              ) : (
                <>
                  <ul className={styles.list} aria-label="Jobs">
                    <AnimatePresence initial={false}>
                      {jobs.map((job) => (
                        <JobRow key={job.id} job={job} onCancel={onCancel} onReveal={onReveal} />
                      ))}
                    </AnimatePresence>
                  </ul>
                  {finished > 0 && (
                    <div className="flex justify-end px-3 pb-2">
                      <button type="button" className={styles.clear} onClick={onClear}>
                        Clear finished
                      </button>
                    </div>
                  )}
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </LiquidGlass>
    </div>
  );
}

export { AUDIO_EXT };
