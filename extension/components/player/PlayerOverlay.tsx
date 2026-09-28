/**
 * The on-player UI (inside a shadow root): the glass "Grab" pill in the video's
 * top-right, its menu, a small toast, and In/Out markers above the scrubber.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { OverlayActions, OverlayStore } from '@/lib/content';
import { timecode } from '@/lib/clip';
import { useRefraction } from '../refraction';

function Icon({ d, size = 16 }: { d: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {d}
    </svg>
  );
}

const ICONS = {
  down: (
    <>
      <path d="M12 4v11" />
      <path d="m7.5 10.5 4.5 4.5 4.5-4.5" />
      <path d="M5 19.5h14" />
    </>
  ),
  video: (
    <>
      <rect x="3.5" y="5.5" width="17" height="13" rx="3" />
      <path d="m10.5 9.5 4 2.5-4 2.5z" />
    </>
  ),
  audio: (
    <>
      <path d="M9 18V6.5l10-2V16" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="16.5" cy="16" r="2.5" />
    </>
  ),
  clip: (
    <>
      <circle cx="6.5" cy="7" r="2.5" />
      <circle cx="6.5" cy="17" r="2.5" />
      <path d="M8.6 8.4 19.5 17.5" />
      <path d="M8.6 15.6 19.5 6.5" />
    </>
  ),
  live: (
    <>
      <path d="M11 4.5 12.6 9l4.4 1.6-4.4 1.6L11 16.7l-1.6-4.5L5 10.6 9.4 9z" />
      <path d="M17.5 14.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" />
    </>
  ),
  pack: (
    <>
      <rect x="4" y="7" width="16" height="12" rx="2.5" />
      <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" />
      <path d="M4 12h16" />
    </>
  ),
};

export function PlayerOverlay({ store, actions, site }: { store: OverlayStore; actions: OverlayActions; site: 'youtube' | 'tiktok' }) {
  const s = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [menuOpen, setMenuOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const [toastVisible, setToastVisible] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const chevRef = useRef<HTMLButtonElement>(null);
  // Refraction on hover only (GPU budget). The filter lives in this shadow root, where
  // Chromium resolves `url(#id)` tree-scoped; without it the CSS blur stays.
  const [pill, setPill] = useState<HTMLDivElement | null>(null);
  const [pillHover, setPillHover] = useState(false);
  const visible = menuOpen || (site === 'youtube' ? !s.controlsHidden : hover);
  const glass = useRefraction(pill, { enabled: pillHover && visible, radius: 20, bezel: 12, blur: 12, saturate: 180 });

  // Show a toast for 1.8s each time a new one arrives.
  useEffect(() => {
    if (!s.toast) return;
    setToastVisible(true);
    const t = setTimeout(() => setToastVisible(false), 1800);
    return () => clearTimeout(t);
  }, [s.toast]);

  // TikTok has no "controls hidden" class: show the pill while the pointer is over the player.
  useEffect(() => {
    if (site !== 'tiktok') return;
    const host = menuRef.current?.getRootNode() instanceof ShadowRoot ? (menuRef.current.getRootNode() as ShadowRoot).host : null;
    const player = host?.parentElement;
    if (!player) return;
    const on = () => setHover(true);
    const off = () => setHover(false);
    player.addEventListener('pointerenter', on);
    player.addEventListener('pointerleave', off);
    return () => {
      player.removeEventListener('pointerenter', on);
      player.removeEventListener('pointerleave', off);
    };
  }, [site]);

  useEffect(() => {
    if (!menuOpen) return;
    void actions.refreshInfo();
    menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [menuOpen, actions]);

  if (!s.url) return null;

  const info = s.info;
  const clipLen = info?.clipLength ?? null;
  const liveOn = s.live.state === 'on' || s.live.state === 'starting';
  const liveDetail = s.live.state === 'on' ? `On · ${s.live.output}` : s.live.state === 'starting' ? 'Starting…' : s.live.state === 'unavailable' ? 'Not available' : 'Off';
  const markersOn = s.scrubber && s.duration && (s.marks.in !== null || s.marks.out !== null) && visible;

  const choose = (kind: 'video' | 'audio' | 'clip' | 'pack') => {
    setMenuOpen(false);
    void actions.grab(kind);
  };

  const onMenuKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      setMenuOpen(false);
      chevRef.current?.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const shadowActive = (menuRef.current?.getRootNode() as ShadowRoot | undefined)?.activeElement as HTMLButtonElement | null;
    const cur = i >= 0 ? i : items.indexOf(shadowActive as HTMLButtonElement);
    const next = e.key === 'ArrowDown' ? (cur + 1) % items.length : (cur - 1 + items.length) % items.length;
    items[next]?.focus();
  };

  return (
    <div className="grabbr-root">
      <div className={`pill-wrap ${visible ? 'is-visible' : ''}`} ref={menuRef} onKeyDown={onMenuKey}>
        <div
          ref={setPill}
          className="pill"
          data-refract={glass.backdropFilter ? 'on' : undefined}
          style={glass.backdropFilter ? { backdropFilter: glass.backdropFilter } : undefined}
          onPointerEnter={() => setPillHover(true)}
          onPointerLeave={() => setPillHover(false)}
        >
          {glass.filters}
          <button type="button" className="pill-main" onClick={() => void actions.grab('last')} title="Grab with the last-used settings (⌥⇧Y)">
            <span className="mark">
              <Icon d={ICONS.down} size={14} />
            </span>
            <span>
              Grab{info?.last ? <span className="pill-preset"> · {info.last}</span> : null}
            </span>
          </button>
          <span className="pill-divider" aria-hidden="true" />
          <button
            ref={chevRef}
            type="button"
            className="pill-chev"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="More grab options"
            onClick={() => setMenuOpen((o) => !o)}
          >
            <Icon d={<path d={menuOpen ? 'm7 14 5-5 5 5' : 'm7 10 5 5 5-5'} />} size={16} />
          </button>
        </div>
        {menuOpen && (
          <div className="menu" role="menu" aria-label="Grab">
            <button type="button" role="menuitem" className="menu-row" onClick={() => choose('video')}>
              <span className="menu-icon"><Icon d={ICONS.video} /></span>
              <span className="menu-label">Video</span>
              <span className="menu-detail">{info?.video ?? '…'}</span>
            </button>
            <button type="button" role="menuitem" className="menu-row" onClick={() => choose('audio')}>
              <span className="menu-icon"><Icon d={ICONS.audio} /></span>
              <span className="menu-label">Audio</span>
              <span className="menu-detail">{info?.audio ?? '…'}</span>
            </button>
            <button type="button" role="menuitem" className="menu-row" disabled={clipLen === null} onClick={() => choose('clip')}>
              <span className="menu-icon warm"><Icon d={ICONS.clip} /></span>
              <span className="menu-label">Clip in → out</span>
              <span className="menu-detail">{clipLen !== null ? `${clipLen.toFixed(1)}s` : 'set ⌥⇧I / ⌥⇧O'}</span>
            </button>
            <button type="button" role="menuitem" className="menu-row" onClick={() => choose('pack')} title="Clip + WAV + AE markers in one folder">
              <span className="menu-icon warm"><Icon d={ICONS.pack} /></span>
              <span className="menu-label">Edit Pack</span>
              <span className="menu-detail">{info?.pack ?? '…'}</span>
            </button>
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={liveOn}
              className="menu-row"
              title={s.live.state === 'unavailable' ? s.live.message : 'Experimental: sharpen the video as it plays (WebGPU). Nothing is saved.'}
              onClick={() => void actions.setLive(!liveOn)}
            >
              <span className="menu-icon"><Icon d={ICONS.live} /></span>
              <span className="menu-label">Live upscale</span>
              <span className={`menu-detail ${s.live.state === 'unavailable' ? 'warm-text' : ''}`}>{liveDetail}</span>
            </button>
            <p className="menu-foot">Click the pill = last used · ⌥⇧Y</p>
          </div>
        )}
      </div>

      {markersOn && s.scrubber && s.duration ? <Markers marks={s.marks} duration={s.duration} bar={s.scrubber} /> : null}

      <div className={`toast ${toastVisible && s.toast ? 'is-visible' : ''}`} role="status" aria-live="polite">
        <span className="toast-dot" aria-hidden="true" />
        {s.toast?.text}
      </div>
    </div>
  );
}

function Markers({ marks, duration, bar }: { marks: { in: number | null; out: number | null }; duration: number; bar: { left: number; top: number; width: number } }) {
  const x = (t: number) => (t / duration) * bar.width;
  const a = marks.in !== null ? x(marks.in) : null;
  const b = marks.out !== null ? x(marks.out) : null;
  return (
    <div className="markers" style={{ left: bar.left, top: bar.top - 7, width: bar.width }} aria-hidden="true">
      {a !== null && b !== null ? <span className="markers-range" style={{ left: a, width: Math.max(1, b - a) }} /> : null}
      {a !== null ? <span className="markers-tick" style={{ left: a }} title={`In ${timecode(marks.in)}`} /> : null}
      {b !== null ? <span className="markers-tick" style={{ left: b }} title={`Out ${timecode(marks.out)}`} /> : null}
    </div>
  );
}
