import { useState, type CSSProperties, type ElementType, type ReactNode } from 'react';
import styles from './glass.module.css';
import { useRefraction } from './refraction';

type Variant = 'hero' | 'glass' | 'plain';

interface LiquidGlassProps {
  children?: ReactNode;
  /** hero = now-playing card, tab bar, one contextual hero. glass = cheap blur. plain = inner cards. */
  variant?: Variant;
  /**
   * Real SVG refraction of the backdrop at the rim. Budget: at most 3 refracting surfaces on
   * screen (now-playing, tab bar, one contextual hero); everything else uses cheap blur.
   */
  refract?: boolean;
  /** Chromatic fringe (3 displacement passes). One surface only: the now-playing card. */
  fringe?: boolean;
  radius?: number;
  /** Rim width in px that bends the backdrop. */
  bezel?: number;
  className?: string;
  as?: ElementType;
  style?: CSSProperties;
  [aria: `aria-${string}`]: string | undefined;
}

const DEFAULT_RADIUS: Record<Variant, number> = { hero: 24, glass: 22, plain: 18 };

/**
 * Glass surface. With `refract` the backdrop bends at the rim (see `useRefraction`); otherwise
 * it's the cheap blur from the CSS module.
 */
export function LiquidGlass({
  children,
  variant = 'glass',
  refract = false,
  fringe = false,
  radius,
  bezel = 16,
  className = '',
  as: Tag = 'div',
  style,
  ...aria
}: LiquidGlassProps) {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const r = radius ?? DEFAULT_RADIUS[variant];
  const glass = useRefraction(node, { enabled: refract, radius: r, bezel, fringe, blur: variant === 'hero' ? 7 : 12 });

  return (
    <Tag
      ref={setNode}
      className={`${styles[variant]} ${className}`}
      data-refract={glass.backdropFilter ? 'on' : undefined}
      style={{
        ['--radius' as string]: `${r}px`,
        ...(glass.backdropFilter ? { backdropFilter: glass.backdropFilter } : null),
        ...style,
      }}
      {...aria}
    >
      {glass.filters}
      {children}
    </Tag>
  );
}
