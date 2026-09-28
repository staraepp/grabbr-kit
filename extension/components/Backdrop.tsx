import styles from './glass.module.css';

/** Four slow blurred blobs behind everything: the side panel can only refract its own pixels. */
export function Backdrop() {
  return (
    <div className={styles.backdrop} aria-hidden="true">
      <div className={`${styles.blob} ${styles.blobBlue}`} />
      <div className={`${styles.blob} ${styles.blobSky}`} />
      <div className={`${styles.blob} ${styles.blobPeach}`} />
      <div className={`${styles.blob} ${styles.blobBlue2}`} />
    </div>
  );
}
