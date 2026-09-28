/**
 * Gooey filter: blur the shapes, then an alpha threshold (`0 0 0 20 -8`) turns the soft
 * overlap back into one crisp outline, so nearby blobs melt together. Apply it to a layer that
 * holds only the blobs; labels go on a separate, unfiltered layer so text stays sharp.
 */
export function GooFilter({ id, blur = 6, shadow = false }: { id: string; blur?: number; shadow?: boolean }) {
  return (
    <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: 'absolute' }}>
      <filter id={id} x="-20%" y="-60%" width="140%" height="220%" colorInterpolationFilters="sRGB">
        <feGaussianBlur in="SourceGraphic" stdDeviation={blur} result="blur" />
        <feColorMatrix in="blur" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -8" result="goo" />
        {shadow ? <feDropShadow in="goo" dx="0" dy="2" stdDeviation="3" floodColor="rgb(22, 44, 99)" floodOpacity="0.14" /> : null}
      </filter>
    </svg>
  );
}
