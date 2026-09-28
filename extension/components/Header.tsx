import type { HostStatus } from '@/lib/messages';
import styles from './controls.module.css';
import { IconButton } from './controls';
import { BrandMark, LibraryIcon } from './icons';

const STATUS_TEXT: Record<HostStatus['kind'], string> = {
  connecting: 'Connecting…',
  connected: 'Companion on',
  disconnected: 'Reconnecting…',
  missing: 'Companion off',
  forbidden: 'Companion off',
  failed: 'Companion off',
};

export function Header({
  status,
  onStatusClick,
  onLibrary,
  libraryDisabled,
}: {
  status: HostStatus['kind'];
  onStatusClick: () => void;
  onLibrary: () => void;
  libraryDisabled?: boolean;
}) {
  const dot =
    status === 'connected' ? styles.dot : status === 'connecting' || status === 'disconnected' ? `${styles.dot} ${styles.dotWait}` : `${styles.dot} ${styles.dotOff}`;
  return (
    <header className="flex items-center gap-2 py-0.5">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <BrandMark size={28} />
        <h1 className="font-display text-[16px] leading-none font-bold tracking-[0.02em] text-ink">GRABBR</h1>
      </div>
      <button
        type="button"
        className={styles.statusPill}
        onClick={onStatusClick}
        aria-label={`${STATUS_TEXT[status]}. Open settings and companion status`}
      >
        <span className={dot} aria-hidden="true" />
        {STATUS_TEXT[status]}
      </button>
      <IconButton label="Library" onClick={onLibrary} disabled={libraryDisabled}>
        <LibraryIcon />
      </IconButton>
    </header>
  );
}
