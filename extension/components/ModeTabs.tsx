import { motion } from 'motion/react';
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { safeId } from '@/lib/displacement';
import { GooFilter } from './Goo';
import { AudioIcon, ClipIcon, ToolsIcon, VideoIcon } from './icons';
import { LiquidGlass } from './LiquidGlass';
import { SPRING_TAB, SPRING_TAIL } from './motion';
import styles from './tabs.module.css';

export type ModeTab = 'video' | 'audio' | 'clip' | 'tools';

const TABS: { id: ModeTab; label: string; icon: ReactNode }[] = [
  { id: 'video', label: 'Video', icon: <VideoIcon size={16} /> },
  { id: 'audio', label: 'Audio', icon: <AudioIcon size={16} /> },
  { id: 'clip', label: 'Clip', icon: <ClipIcon size={16} /> },
  { id: 'tools', label: 'Tools', icon: <ToolsIcon size={16} /> },
];

export const tabId = (id: ModeTab) => `mode-tab-${id}`;
export const panelId = (id: ModeTab) => `mode-panel-${id}`;

interface Slot {
  x: number;
  w: number;
}

/** Tab positions, re-measured when the bar resizes. */
function useSlots(list: HTMLDivElement | null): Slot[] {
  const [slots, setSlots] = useState<Slot[]>([]);
  useLayoutEffect(() => {
    if (!list) return;
    const measure = () => setSlots([...list.querySelectorAll<HTMLElement>('[role=tab]')].map((b) => ({ x: b.offsetLeft, w: b.offsetWidth })));
    const ro = new ResizeObserver(measure);
    ro.observe(list);
    measure();
    return () => ro.disconnect();
  }, [list]);
  return slots;
}

export function ModeTabs({ value, onChange }: { value: ModeTab; onChange: (t: ModeTab) => void }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [list, setList] = useState<HTMLDivElement | null>(null);
  const slots = useSlots(list);
  const slot = slots[TABS.findIndex((t) => t.id === value)];
  const gooId = safeId(`goo-${useId()}`);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = TABS.findIndex((t) => t.id === value);
    const next =
      e.key === 'ArrowRight' ? (i + 1) % TABS.length
      : e.key === 'ArrowLeft' ? (i - 1 + TABS.length) % TABS.length
      : e.key === 'Home' ? 0
      : e.key === 'End' ? TABS.length - 1
      : -1;
    if (next < 0) return;
    e.preventDefault();
    const t = TABS[next]!;
    onChange(t.id);
    refs.current[t.id]?.focus();
  };

  return (
    <LiquidGlass variant="hero" refract radius={15} bezel={12} className="p-1">
      <div ref={setList} role="tablist" aria-label="Mode" className={styles.tabs} onKeyDown={onKeyDown}>
        {/* Indicator: a head blob on a snappy spring and a tail blob on a lazy one, melted
            together by the goo filter so switching tabs stretches the pill like a drop. */}
        {slot ? (
          <div className={styles.goo} style={{ filter: `url(#${gooId})` }} aria-hidden="true">
            <GooFilter id={gooId} blur={5} shadow />
            <motion.span className={styles.blob} initial={false} animate={{ x: slot.x, width: slot.w }} transition={SPRING_TAB} />
            <motion.span className={`${styles.blob} ${styles.tail}`} initial={false} animate={{ x: slot.x, width: slot.w }} transition={SPRING_TAIL} />
          </div>
        ) : null}
        {TABS.map((t) => {
          const active = t.id === value;
          return (
            <button
              key={t.id}
              ref={(el) => {
                refs.current[t.id] = el;
              }}
              id={tabId(t.id)}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={panelId(t.id)}
              tabIndex={active ? 0 : -1}
              className={`${styles.tab} ${active ? styles.active : ''}`}
              onClick={() => onChange(t.id)}
            >
              <span className={styles.label}>
                {t.icon}
                {t.label}
              </span>
            </button>
          );
        })}
      </div>
    </LiquidGlass>
  );
}
