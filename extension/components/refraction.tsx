import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { displacementMapUrl, displacementScale, safeId } from '@/lib/displacement';
import { useMediaQuery } from '@/lib/hooks';

/** `backdrop-filter: url(#svg)` is Chromium-only; everything else keeps the blur. */
const svgBackdrop = typeof CSS !== 'undefined' && CSS.supports('backdrop-filter', 'url(#a)');

export interface RefractionOptions {
  enabled: boolean;
  radius: number;
  /** Rim width in px that bends the backdrop. */
  bezel?: number;
  /** Chromatic fringe (3 displacement passes). One surface only. */
  fringe?: boolean;
  blur?: number;
  saturate?: number;
}

/**
 * Real refraction for one element: measures it, builds a displacement map for its exact size
 * (cached by size) and returns the `backdrop-filter` value plus the SVG filter to render inside
 * the element. `backdropFilter` stays undefined until the filter is ready, so the element's own
 * CSS blur shows meanwhile and whenever refraction is off (reduced transparency, non-Chromium).
 *
 * The map only ever pulls pixels inward, so the element box is enough as the filter region.
 *
 * Backdrop-root trap: an ancestor with `filter`, `opacity < 1`, `mask`, `will-change` or its own
 * `backdrop-filter` becomes the backdrop root, and the glass then only sees that ancestor's
 * pixels. Keep refracting surfaces out of animated-opacity wrappers.
 */
export function useRefraction(node: HTMLElement | null, { enabled, radius, bezel = 16, fringe = false, blur = 7, saturate = 185 }: RefractionOptions): {
  backdropFilter: string | undefined;
  filters: ReactNode;
} {
  const plainTransparency = useMediaQuery('(prefers-reduced-transparency: reduce)');
  const on = enabled && svgBackdrop && !plainTransparency;
  const size = useElementSize(node, on);
  const id = safeId(`lg-${useId()}`);
  const map = on && size ? displacementMapUrl({ width: size.w, height: size.h, radius, bezel: Math.min(bezel, size.h / 2) }) : '';
  const { active, pending, ready } = useStagedMap(map, size);
  const scale = displacementScale(bezel);
  return {
    backdropFilter: active ? `url(#${id}-${active.key}) blur(${blur}px) saturate(${saturate}%)` : undefined,
    filters: (
      <>
        {active ? <RefractionFilter id={`${id}-${active.key}`} map={active} scale={scale} fringe={fringe} /> : null}
        {pending ? <RefractionFilter id={`${id}-${pending.key}`} map={pending} scale={scale} fringe={fringe} onReady={ready} /> : null}
      </>
    ),
  };
}

interface StagedMap {
  url: string;
  w: number;
  h: number;
  key: number;
}

/**
 * Chrome resolves a backdrop `url(#filter)` when the style is applied; if the feImage hasn't
 * loaded by then, the whole backdrop-filter is dropped and never retried. So a new map is first
 * rendered as a *pending* filter with a fresh id, and the style switches to it only after its
 * feImage has loaded. Until the first one is ready the class blur shows.
 */
function useStagedMap(url: string, size: { w: number; h: number } | null) {
  const [active, setActive] = useState<StagedMap | null>(null);
  const [pending, setPending] = useState<StagedMap | null>(null);
  const counter = useRef(0);
  const pendingRef = useRef<StagedMap | null>(null);
  useEffect(() => {
    if (!url || !size) return;
    counter.current += 1;
    pendingRef.current = { url, w: size.w, h: size.h, key: counter.current };
    setPending(pendingRef.current);
  }, [url, size]);
  const ready = useCallback((key: number) => {
    const p = pendingRef.current;
    if (p?.key !== key) return;
    pendingRef.current = null;
    setActive(p);
    setPending(null);
  }, []);
  return url ? { active, pending, ready } : { active: null, pending: null, ready };
}

const FILTER_DEFS = { position: 'absolute', width: 0, height: 0, overflow: 'hidden', pointerEvents: 'none' } as const;

function RefractionFilter({ id, map, scale, fringe, onReady }: { id: string; map: StagedMap; scale: number; fringe: boolean; onReady?: (key: number) => void }) {
  const { url, w, h, key } = map;
  const image = useRef<SVGFEImageElement>(null);
  useEffect(() => {
    const el = image.current;
    if (!onReady || !el) return;
    const done = () => onReady(key);
    el.addEventListener('load', done);
    const fallback = window.setTimeout(done, 500); // data URLs load fast; don't wait forever
    return () => {
      el.removeEventListener('load', done);
      window.clearTimeout(fallback);
    };
  }, [onReady, key]);
  return (
    <svg width="0" height="0" aria-hidden="true" focusable="false" style={FILTER_DEFS}>
      <filter id={id} x="0" y="0" width={w} height={h} filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
        <feImage ref={image} href={url} x="0" y="0" width={w} height={h} preserveAspectRatio="none" result="map" />
        {fringe ? (
          <>
            {/* each colour channel bends a little more than the last: prism fringe at the rim */}
            <feDisplacementMap in="SourceGraphic" in2="map" scale={scale} xChannelSelector="R" yChannelSelector="G" result="dispR" />
            <feColorMatrix in="dispR" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="red" />
            <feDisplacementMap in="SourceGraphic" in2="map" scale={scale * 1.1} xChannelSelector="R" yChannelSelector="G" result="dispG" />
            <feColorMatrix in="dispG" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="green" />
            <feDisplacementMap in="SourceGraphic" in2="map" scale={scale * 1.2} xChannelSelector="R" yChannelSelector="G" result="dispB" />
            <feColorMatrix in="dispB" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="blue" />
            <feBlend in="red" in2="green" mode="screen" result="rg" />
            <feBlend in="rg" in2="blue" mode="screen" />
          </>
        ) : (
          <feDisplacementMap in="SourceGraphic" in2="map" scale={scale} xChannelSelector="R" yChannelSelector="G" />
        )}
      </filter>
    </svg>
  );
}

/**
 * Layout size (unaffected by transforms), rounded. Takes the node itself, not a ref object:
 * callers may swap the element (`as` changes) while this component instance stays.
 */
function useElementSize(el: HTMLElement | null, enabled: boolean) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    if (!enabled || !el) return;
    const measure = () => {
      const w = Math.round(el.offsetWidth);
      const h = Math.round(el.offsetHeight);
      if (w < 8 || h < 8) return;
      setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, [el, enabled]);
  return enabled ? size : null;
}
