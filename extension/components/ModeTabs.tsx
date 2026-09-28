import { motion } from 'motion/react';
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { AudioIcon, ClipIcon, ToolsIcon, VideoIcon } from './icons';
import { LiquidGlass } from './LiquidGlass';
import { SPRING_TAB } from './motion';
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

export function ModeTabs({ value, onChange }: { value: ModeTab; onChange: (t: ModeTab) => void }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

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
    <LiquidGlass variant="hero" refract radius={22} className="p-1.5">
      <div role="tablist" aria-label="Mode" className={styles.tabs} onKeyDown={onKeyDown}>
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
              {active && <motion.span layoutId="mode-tab-pill" className={styles.pill} transition={SPRING_TAB} />}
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
