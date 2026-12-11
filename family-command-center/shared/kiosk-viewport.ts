/**
 * The kiosk composition is drawn on one 1920 × 1080 (16:9) canvas. A 1280 ×
 * 720 television must show the same composition, not a larger crop of it, so
 * the canvas is scaled as a whole instead of letting fixed-size type and gaps
 * fill a smaller screen. The canvas is never stretched: a non-16:9 window gets
 * a centred letterbox rather than a distorted picture.
 */
export const KIOSK_DESIGN_WIDTH = 1920;
export const KIOSK_DESIGN_HEIGHT = 1080;
export const KIOSK_MIN_SCALED_WIDTH = 1280;

export function kioskCanvasScale(width: number, height: number): number | null {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width < KIOSK_MIN_SCALED_WIDTH || width <= height) return null;
  return Math.min(width / KIOSK_DESIGN_WIDTH, height / KIOSK_DESIGN_HEIGHT);
}
