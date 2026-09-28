import { formatBpm, formatKey } from '@/lib/audio';
import type { AnalysisState } from '@/lib/hooks';
import styles from './nowplaying.module.css';

/** BPM + key chips on the now-playing card (mono, warm dot on BPM). */
export function AnalysisChips({ state, onRun }: { state: AnalysisState; onRun: () => void }) {
  if (state.kind === 'loading') {
    return (
      <span className="flex gap-1.5" role="status" aria-label="Finding BPM and key">
        <span className={`${styles.chip} ${styles.chipLoading}`} aria-hidden="true">
          <span className={styles.bpmDot} />
          BPM
        </span>
        <span className={`${styles.chip} ${styles.chipLoading}`} aria-hidden="true">
          Key
        </span>
      </span>
    );
  }
  if (state.kind === 'error') {
    return (
      <button type="button" className={`${styles.chip} ${styles.chipButton}`} onClick={onRun} title={state.error.message}>
        BPM failed · retry
      </button>
    );
  }
  if (state.kind === 'idle') {
    return (
      <button type="button" className={`${styles.chip} ${styles.chipButton}`} onClick={onRun} title="Fetches the audio once and finds BPM + key">
        Find BPM &amp; key
      </button>
    );
  }
  const { bpm, key, altKey, confidence } = state.data;
  const bpmText = formatBpm(bpm);
  const keyText = formatKey(key);
  const alt = formatKey(altKey);
  return (
    <>
      <span className={styles.chip} title={bpm ? `${bpm} BPM (half/double-time is a common miss)` : 'No steady beat found'}>
        <span className={styles.bpmDot} aria-hidden="true" />
        {bpmText ?? 'No beat'}
      </span>
      {keyText ? (
        <span className={styles.chip} title={`${key}${alt ? ` · runner-up ${alt}` : ''}${confidence !== null ? ` · confidence ${confidence.toFixed(2)}` : ''}`}>
          {keyText}
        </span>
      ) : null}
    </>
  );
}
