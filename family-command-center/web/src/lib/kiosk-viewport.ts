import { useLayoutEffect, useState } from 'react';
import { kioskCanvasScale } from '../../../shared/kiosk-viewport.js';

function currentScale(enabled: boolean): number | null {
  if (!enabled || typeof window === 'undefined') return null;
  return kioskCanvasScale(window.innerWidth, window.innerHeight);
}

/**
 * Returns the scale for the fixed 16:9 canvas, or null when the display should
 * keep its normal responsive layout (portrait, small tablets, and the Page
 * Manager's 4:3 preview).
 */
export function useKioskScale(enabled = true): number | null {
  const [scale, setScale] = useState(() => currentScale(enabled));

  useLayoutEffect(() => {
    if (!enabled) {
      setScale(null);
      return;
    }
    const update = () => setScale(currentScale(true));
    update();
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    window.visualViewport?.addEventListener('resize', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      window.visualViewport?.removeEventListener('resize', update);
    };
  }, [enabled]);

  return scale;
}
