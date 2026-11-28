import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { RequestError, type Bridge } from '@/lib/bridge';
import { formatBpm, formatKey } from '@/lib/audio';
import { fileName } from '@/lib/format';
import type { LibraryFilter, LibraryItem } from '@/lib/protocol';
import { IconButton, QuietButton } from '../controls';
import { ChevronIcon, RevealIcon } from '../icons';
import { LiquidGlass } from '../LiquidGlass';
import { EASE_OUT } from '../motion';
import styles from './library.module.css';

const FILTERS: { value: LibraryFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'video', label: 'Video' },
  { value: 'audio', label: 'Audio' },
  { value: 'clips', label: 'Clips' },
  { value: 'packs', label: 'Packs' },
];

const KIND_LABEL: Record<LibraryItem['kind'], string> = {
  video: 'Video',
  audio: 'Audio',
  clip: 'Clip',
  pack: 'Pack',
  stems: 'Stems',
  markers: 'Markers',
  upscale: 'Upscale',
};

export function dayLabel(epochSeconds: number, now = new Date()): string {
  const d = new Date(epochSeconds * 1000);
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: diff < 7 ? 'long' : undefined, day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

function subline(item: LibraryItem): string {
  const parts: (string | null)[] = [item.detail];
  parts.push(formatBpm(item.bpm), formatKey(item.key));
  return parts.filter(Boolean).join(' · ');
}

export function LibraryView({ bridge, onBack, onReexport, connected }: { bridge: Bridge; onBack: () => void; onReexport: (item: LibraryItem) => void; connected: boolean }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const request = useRef(bridge.request);
  request.current = bridge.request;
  const doneCount = bridge.state?.jobs.filter((j) => j.status === 'done').length ?? 0;

  const load = async (offset: number) => {
    setLoading(true);
    setError(null);
    try {
      const res = await request.current({ type: 'library_query', q, filter, offset });
      setItems((prev) => (offset ? [...prev, ...res.items] : res.items));
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof RequestError ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!connected) return;
    const t = setTimeout(() => void load(0), q ? 200 : 0);
    return () => clearTimeout(t);
  }, [q, filter, connected, doneCount]);

  const groups = useMemo(() => {
    const out: { label: string; items: LibraryItem[] }[] = [];
    for (const item of items) {
      const label = dayLabel(item.createdAt);
      const last = out[out.length - 1];
      if (last?.label === label) last.items.push(item);
      else out.push({ label, items: [item] });
    }
    return out;
  }, [items]);

  const selectedItem = items.find((i) => i.id === selected) ?? null;
  const reveal = (path: string) => void bridge.request({ type: 'reveal', path }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex items-center gap-2.5">
        <IconButton label="Back" onClick={onBack}>
          <ChevronIcon direction="left" />
        </IconButton>
        <h2 className="font-display flex-1 text-[19px] font-bold text-ink">Library</h2>
        <span className="num text-[12px] text-ink-2">
          {total} {total === 1 ? 'item' : 'items'}
        </span>
      </div>

      <LiquidGlass variant="hero" refract radius={14} bezel={12} className="flex items-center gap-2 px-3.5">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="flex-none text-ink-2" aria-hidden="true">
          <circle cx="11" cy="11" r="6.5" />
          <path d="m16 16 4 4" />
        </svg>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search titles, creators, BPM"
          aria-label="Search the library"
          className={styles.search}
        />
      </LiquidGlass>

      <div role="radiogroup" aria-label="Filter" className="flex flex-wrap gap-1.5">
        {FILTERS.map((f) => (
          <button key={f.value} type="button" role="radio" aria-checked={filter === f.value} className={styles.filter} onClick={() => setFilter(f.value)}>
            {f.label}
          </button>
        ))}
      </div>

      <LiquidGlass variant="glass" className="flex min-h-0 flex-1 flex-col p-2">
        {error ? (
          <p role="alert" className="p-3 text-[12.5px] text-warm-text">
            {error}
          </p>
        ) : null}
        {!items.length && !loading ? (
          <p className="p-4 text-[13px] text-ink-2">{q || filter !== 'all' ? 'Nothing matches.' : 'Finished grabs land here, grouped by day.'}</p>
        ) : null}
        <div role="listbox" aria-label="Library items" className={styles.list}>
          {groups.map((g) => (
            <div key={g.label} role="group" aria-label={g.label}>
              <p className="micro-label px-2 pt-2 pb-1">{g.label}</p>
              <AnimatePresence initial={false}>
                {g.items.map((item) => {
                  const missing = !item.exists.some(Boolean);
                  return (
                    <motion.div
                      key={item.id}
                      layout="position"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={EASE_OUT}
                      role="option"
                      aria-selected={selected === item.id}
                      tabIndex={0}
                      className={`${styles.row} ${missing ? styles.missing : ''}`}
                      onClick={() => setSelected((s) => (s === item.id ? null : item.id))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelected((s) => (s === item.id ? null : item.id));
                        }
                      }}
                    >
                      <span className={`${styles.thumb} ${styles[`thumb_${item.kind}`] ?? ''}`}>
                        {item.thumbnail ? <img src={item.thumbnail} alt="" /> : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-ink" title={item.paths[0] ?? item.title}>
                          {item.kind === 'video' || item.kind === 'audio' ? (item.paths[0] ? fileName(item.paths[0]) : item.title) : item.title}
                        </span>
                        <span className="mt-0.5 flex items-center gap-1.5">
                          <span className={`${styles.badge} ${styles[`badge_${item.kind}`] ?? ''}`}>{KIND_LABEL[item.kind]}</span>
                          <span className="num truncate text-[11px] text-ink-2">{missing ? 'Moved or deleted' : subline(item)}</span>
                        </span>
                      </span>
                      <button
                        type="button"
                        className={styles.reveal}
                        aria-label={`Reveal ${item.title} in folder`}
                        title="Reveal in folder"
                        disabled={missing}
                        onClick={(e) => {
                          e.stopPropagation();
                          const path = item.paths.find((_, i) => item.exists[i]);
                          if (path) reveal(path);
                        }}
                      >
                        <RevealIcon size={15} />
                      </button>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          ))}
          {items.length < total ? (
            <div className="flex justify-center p-2">
              <QuietButton onClick={() => void load(items.length)} disabled={loading}>
                Show more
              </QuietButton>
            </div>
          ) : null}
        </div>
      </LiquidGlass>

      <div className={styles.foot}>
        <span className="flex items-center gap-2 text-[12px] text-ink-2">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3.5" y="5" width="17" height="11" rx="2" />
            <path d="M8 20h8" />
            <path d="M12 16v4" />
          </svg>
          History is stored on your computer only
        </span>
        <QuietButton
          onClick={() => selectedItem && onReexport(selectedItem)}
          disabled={!selectedItem?.url || !selectedItem.settings.mode}
          title={selectedItem ? 'Run this again with new settings' : 'Select a row first'}
        >
          Re-export
        </QuietButton>
      </div>
    </div>
  );
}
