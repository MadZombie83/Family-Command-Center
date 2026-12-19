import type { CSSProperties, ReactNode } from 'react';
import { useKioskScale } from '../../lib/kiosk-viewport.js';

/**
 * The kiosk page wrapper. On a landscape television the page is laid out at
 * 1920 × 1080 and scaled as one 16:9 picture. On a portrait or small display it
 * keeps the normal responsive layout.
 */
export function KioskViewport({
  children,
  className = '',
  fixedAspect = true,
  largeText = false,
}: {
  children: ReactNode;
  className?: string;
  /** False for the Page Manager preview, which must show its chosen ratio. */
  fixedAspect?: boolean;
  /** True when the page text scale needs a natural scrolling layout on small displays. */
  largeText?: boolean;
}) {
  const scale = useKioskScale(fixedAspect);
  const style = scale === null
    ? undefined
    : ({ '--kiosk-scale': scale } as CSSProperties);

  return (
    <div
      className={`kiosk-root ${scale === null ? '' : 'kiosk-root--scaled'} ${largeText ? 'kiosk-root--large-text' : ''} ${className}`.trim()}
      style={style}
    >
      <div className="kiosk-canvas">{children}</div>
    </div>
  );
}
