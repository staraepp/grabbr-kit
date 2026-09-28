import { folderLabel } from '@/lib/format';
import type { DestChoice } from '@/lib/settings';
import styles from './controls.module.css';
import { FolderIcon } from './icons';
import local from './saveto.module.css';

/**
 * Where files go. Default is "Ask every time" (the native macOS picker opens on
 * each grab); recent folders are one-tap alternatives.
 */
export function SaveTo({
  dest,
  recents,
  home,
  onChange,
  onChoose,
  disabled,
}: {
  dest: DestChoice;
  recents: string[];
  home: string | undefined;
  onChange: (d: DestChoice) => void;
  onChoose: () => void;
  disabled?: boolean;
}) {
  const current = dest.kind === 'folder' ? dest.path : null;
  return (
    <div className="flex flex-col gap-2">
      <div className={local.row}>
        <FolderIcon size={18} className="flex-none text-blue" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13.5px] font-medium text-ink" title={current ?? undefined}>
            {current ? folderLabel(current, home) : 'Ask every time'}
          </p>
          {current ? <p className="num truncate text-[11px] text-ink-2">{current}</p> : null}
        </div>
        <button type="button" className={local.choose} onClick={onChoose} disabled={disabled}>
          Choose…
        </button>
      </div>
      {(recents.length > 0 || current) && (
        <div role="radiogroup" aria-label="Recent folders" className="flex flex-wrap gap-1.5">
          {current && (
            <button
              type="button"
              role="radio"
              aria-checked={false}
              className={`${styles.chip} ${styles.chipMono}`}
              onClick={() => onChange({ kind: 'ask' })}
            >
              Ask every time
            </button>
          )}
          {recents.map((path) => (
            <button
              key={path}
              type="button"
              role="radio"
              aria-checked={path === current}
              title={path}
              className={`${styles.chip} ${styles.chipMono}`}
              onClick={() => onChange({ kind: 'folder', path })}
            >
              {folderLabel(path, home)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
