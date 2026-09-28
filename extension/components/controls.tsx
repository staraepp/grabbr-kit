import { motion } from 'motion/react';
import { useId, type ButtonHTMLAttributes, type ReactNode } from 'react';
import styles from './controls.module.css';
import { SPRING_PRESS, SPRING_TAB } from './motion';

// ---------- Chip ----------
interface ChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'> {
  selected?: boolean;
  mono?: boolean;
  children: ReactNode;
}

export function Chip({ selected, mono, className = '', children, ...rest }: ChipProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={`${styles.chip} ${mono ? styles.chipMono : ''} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

/** A group of chips where exactly one is chosen (radio semantics). */
export function ChipGroup<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: ReactNode; disabled?: boolean; title?: string }[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="radio"
          aria-checked={opt.value === value}
          disabled={disabled || opt.disabled}
          title={opt.title}
          className={styles.chip}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

// ---------- Segmented ----------
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: ReactNode; disabled?: boolean; title?: string }[];
  onChange: (v: T) => void;
}) {
  const layoutId = `seg-${useId()}`;
  return (
    <div role="radiogroup" aria-label={label} className={styles.segmented}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={opt.disabled}
            title={opt.title}
            className={`${styles.segment} ${active ? styles.segmentActive : ''}`}
            onClick={() => onChange(opt.value)}
          >
            {active && <motion.span layoutId={layoutId} className={styles.segmentThumb} transition={SPRING_TAB} />}
            <span className={styles.segmentLabel}>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

// ---------- Buttons ----------
interface PrimaryButtonProps {
  children: ReactNode;
  icon?: ReactNode;
  keycap?: string;
  keycapLabel?: string;
  disabled?: boolean;
  busy?: boolean;
  onClick: () => void;
}

export function PrimaryButton({ children, icon, keycap, keycapLabel, disabled, busy, onClick }: PrimaryButtonProps) {
  return (
    <motion.button
      type="button"
      className={styles.primary}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      onClick={onClick}
      whileTap={disabled ? undefined : { scaleX: 1.03, scaleY: 0.94 }}
      transition={SPRING_PRESS}
    >
      {icon}
      <span>{children}</span>
      {keycap && (
        <kbd className={styles.keycap} aria-label={keycapLabel}>
          {keycap}
        </kbd>
      )}
    </motion.button>
  );
}

export function IconButton({
  label,
  children,
  ...rest
}: { label: string; children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" aria-label={label} title={label} className={styles.iconButton} {...rest}>
      {children}
    </button>
  );
}

export function QuietButton({ children, ...rest }: { children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={styles.quiet} {...rest}>
      {children}
    </button>
  );
}

export function GhostRound({
  label,
  children,
  ...rest
}: { label: string; children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" aria-label={label} title={label} className={styles.ghostRound} {...rest}>
      {children}
    </button>
  );
}

// ---------- Progress ----------
export function ProgressBar({ percent, label }: { percent: number | null; label: string }) {
  return (
    <div
      className={styles.track}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent ?? undefined}
    >
      {percent === null ? (
        <div className={`${styles.fill} ${styles.fillIndeterminate}`} />
      ) : (
        <div className={styles.fill} style={{ width: `${Math.max(2, percent)}%` }} />
      )}
    </div>
  );
}

export { styles as controlStyles };

// ---------- Switch (iOS-style) ----------
export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-center gap-3">
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="block text-[13.5px] font-medium text-ink">
          {label}
        </label>
        {description ? <p className="text-[11.5px] text-ink-2">{description}</p> : null}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        className={styles.switch}
        onClick={() => onChange(!checked)}
      >
        <motion.span className={styles.knob} layout transition={SPRING_PRESS} />
      </button>
    </div>
  );
}
