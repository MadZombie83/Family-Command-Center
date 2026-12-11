/**
 * The cartoon sky for the dashboard weather scene.
 *
 * Clear, cloud and fog skies are one illustration from the cartoon-only v3
 * package (`weather/` for routine conditions, `hazards/` for emergencies),
 * drawn scaled from the centre and drifted slowly. A routine sky fills the
 * viewport; a hazard is kept whole. Falling precipitation — rain,
 * drizzle, thunder, hail, snow, sleet — is drawn only by `weather-scene.ts`;
 * no painted rain, snow or hail sheet is composited under the moving
 * particles, because its drops would stay frozen while the real ones move.
 *
 * Everything is decorative: `aria-hidden`, pointer-events none, and never the
 * only way a condition is communicated.
 */
import { CARTOON_PLATES, drawPlate, plateImage, type CartoonPlate } from './cartoon-art.js';

export const WEATHER_PLATES = {
  clear: 'clear',
  fog: 'fog',
  rain: 'rain',
  storm: 'storm',
  snowstorm: 'snowstorm',
  hail: 'hail',
  wind: 'wind',
  flood: 'flood',
  tornado: 'tornado',
  wildfire: 'wildfire',
  lightsnow: 'lightsnow',
} as const;

export type WeatherPlate = keyof typeof WEATHER_PLATES;

/** Plate → the v3 illustration that carries it. */
const PLATE_ART: Record<WeatherPlate, CartoonPlate> = {
  clear: 'sunbeams',
  fog: 'fog',
  rain: 'rain',
  storm: 'thunder',
  snowstorm: 'snowstorm',
  hail: 'hail',
  wind: 'highwind',
  flood: 'flood',
  tornado: 'tornado',
  wildfire: 'wildfire',
  lightsnow: 'snowstorm',
};

export interface SkyOptions {
  /** Drift offset in pixels; the caller advances it with time. */
  offset?: number;
}

export function prefetchWeatherArt() {
  const run = () => {
    (['sunbeams', 'fog', 'highwind'] as CartoonPlate[])
      .forEach((key) => void plateImage(key));
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 4000 });
  else setTimeout(run, 1200);
}

/**
 * Softens a hazard illustration's outer edge into the page.
 *
 * The art is a rectangular image whose painted content reaches its own edges;
 * a flood wave or a wall of smoke that stops where the file ends reads as a
 * pasted picture rather than weather. A soft elliptical vignette fades the
 * last third of the way out, so the scene dissolves instead of being cut out.
 * Erasing canvas alpha is safe here because a hazard is the first thing drawn
 * into the freshly cleared frame — live precipitation is added after it and
 * seasonal scenes never run under one.
 */
function softenHazard(
  ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
) {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.globalAlpha = 1;
  ctx.translate(x + w / 2, y + h / 2);
  ctx.scale(w / 2, h / 2);
  const gradient = ctx.createRadialGradient(0, 0, 0.55, 0, 0, 1);
  gradient.addColorStop(0, 'rgba(0,0,0,0)');
  gradient.addColorStop(0.7, 'rgba(0,0,0,0)');
  gradient.addColorStop(0.88, 'rgba(0,0,0,0.45)');
  gradient.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Draw one plate as a slow, breathing backdrop. `phase` advances the drift
 * clock; the plate is drawn larger than the viewport so it never visibly ends
 * at the illustration's edge. The motion is two slow sines at different rates
 * rather than a wrapping offset: a modulo would teleport the plate sideways
 * every time it wrapped, which is exactly what a sky must never do.
 */
function backdrop(
  ctx: CanvasRenderingContext2D, art: CartoonPlate, width: number, height: number,
  alpha: number, phase: number,
) {
  const zoom = 1.12 + Math.sin(phase * 0.4) * 0.02;
  const drift = Math.sin(phase * 0.55) * width * 0.03 + Math.sin(phase * 0.17 + 1.3) * width * 0.02;
  ctx.save();
  ctx.translate(width / 2 + drift, height / 2 + Math.sin(phase * 0.3) * height * 0.012);
  ctx.scale(zoom, zoom);
  drawPlate(ctx, art, { cover: { w: width * 1.16, h: height * 1.16 }, alpha });
  ctx.restore();
}

/**
 * One composition per plate, so `weather-scene` keeps its condition logic and
 * only the sky art changed. Only non-precipitation skies reach this function;
 * rain, snow and hail sheets are intentionally not drawn, because their frozen
 * drops would sit behind the moving particles.
 */
export function drawSky(
  ctx: CanvasRenderingContext2D, plate: WeatherPlate, alpha: number,
  width: number, height: number, options: SkyOptions = {},
): void {
  if (alpha <= 0.01 || width <= 0) return;
  const offset = options.offset ?? 0;
  const phase = offset * 0.006;
  const art = PLATE_ART[plate];
  ctx.save();
  ctx.globalAlpha = Math.min(1, alpha);

  switch (plate) {
    case 'clear':
      backdrop(ctx, art, width, height, Math.min(1, alpha * 1.5), phase);
      break;
    case 'fog':
      backdrop(ctx, art, width, height, Math.min(1, alpha), phase);
      break;
    case 'wind':
      // Gusts drift a little slower than the sky behind them.
      backdrop(ctx, art, width, height, Math.min(1, alpha * 1.2), phase * 0.8);
      break;
    case 'flood':
    case 'tornado':
    case 'wildfire': {
      // A hazard is a whole composition — a funnel, a wall of water, a burning
      // hillside — not a sky texture. Cover-cropping a near-square illustration
      // to 16:9 shows a magnified fragment that no longer reads as the hazard,
      // so draw it whole, centred, and let it breathe and drift like the skies.
      // Fit by both axes: a phone is much taller than it is wide, and a plate
      // fitted to its height alone would lose both sides of the scene.
      const size = CARTOON_PLATES[art];
      const illustration = Math.min(height * 0.92, (width * 0.9 * size.h) / size.w);
      const plateWidth = (illustration * size.w) / size.h;
      const drift = Math.sin(phase * 0.55) * width * 0.02;
      const x = width / 2 + drift;
      const y = height * 0.53 + Math.sin(phase * 0.3) * height * 0.008;
      drawPlate(ctx, art, {
        x,
        y,
        height: illustration,
        alpha: Math.min(1, alpha),
      });
      softenHazard(ctx, x - plateWidth / 2, y - illustration / 2, plateWidth, illustration);
      break;
    }
    default:
      break;
  }
  ctx.restore();
}
