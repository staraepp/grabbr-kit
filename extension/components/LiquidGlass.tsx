import type { CSSProperties, ElementType, ReactNode } from 'react';
import styles from './glass.module.css';

type Variant = 'hero' | 'glass' | 'plain';

interface LiquidGlassProps {
  children?: ReactNode;
  /** hero = now-playing card, tab bar, one contextual hero. glass = cheap blur. plain = inner cards. */
  variant?: Variant;
  /** Real SVG refraction. Wired up in Phase 6; until then hero surfaces use blur only. */
  refract?: boolean;
  radius?: number;
  className?: string;
  as?: ElementType;
  style?: CSSProperties;
}

export function LiquidGlass({
  children,
  variant = 'glass',
  refract = false,
  radius,
  className = '',
  as: Tag = 'div',
  style,
}: LiquidGlassProps) {
  return (
    <Tag
      className={`${styles[variant]} ${className}`}
      data-refract={refract || undefined}
      style={{ ...(radius !== undefined ? { ['--radius' as string]: `${radius}px` } : null), ...style }}
    >
      {children}
    </Tag>
  );
}
