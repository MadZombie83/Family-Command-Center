/**
 * The cartoon art of `Assets/FCC_Cartoon_Only_v3_for_Freebuff`.
 *
 * That package is the only authority for effect art: everything here is a file
 * from its `art/` folder, copied to `public/effects/cartoon/v3/`. Nothing in the
 * app reads the rejected realistic pack any more.
 *
 * Two sets:
 *
 * - **plates** — the weather and hazard illustrations (sun, fog, rain, storm,
 *   snow, hail, wind, tornado, flood, wildfire). They are flat cartoon scenes
 *   drawn at canvas size, so they stay sharp on a 1080p television.
 * - **scenes** — the character illustrations (witch, spider, pumpkin, turkey,
 *   cornucopia, pilgrims, Santa, elves, lights). Six of them now have a frame
 *   sequence in `scene-frames.ts`, unpacked from the art package's own animated
 *   previews; the rest are stills. The movement lives in `character-scenes.ts`,
 *   which either steps those frames or transforms and lights the still.
 */
export interface CartoonArt { src: string; w: number; h: number }

const V3 = '/effects/cartoon/v3';

/** Weather and hazards. Full illustrations, drawn at canvas size. */
export const CARTOON_PLATES = {
  sunbeams: { src: `${V3}/weather/sunbeams_heat_NEW_CARTOON.png`, w: 453, h: 382 },
  fog: { src: `${V3}/weather/fog_bank_NEW_CARTOON.png`, w: 473, h: 316 },
  rain: { src: `${V3}/weather/rain_overlay_NEW_CARTOON.png`, w: 473, h: 433 },
  thunder: { src: `${V3}/weather/thunderstorm_NEW_CARTOON.png`, w: 465, h: 432 },
  snowstorm: { src: `${V3}/weather/snowstorm_NEW_CARTOON.png`, w: 461, h: 417 },
  hail: { src: `${V3}/weather/hail_NEW_CARTOON.png`, w: 473, h: 394 },
  highwind: { src: `${V3}/hazards/high_wind_NEW_CARTOON.png`, w: 437, h: 421 },
  tornado: { src: `${V3}/hazards/tornado_NEW_CARTOON.png`, w: 437, h: 482 },
  flood: { src: `${V3}/hazards/flood_NEW_CARTOON.png`, w: 459, h: 429 },
  wildfire: { src: `${V3}/hazards/wildfire_NEW_CARTOON.png`, w: 465, h: 455 },
  freezing: { src: `${V3}/hazards/freezing_rain_NEW_CARTOON.png`, w: 483, h: 445 },
  heat: { src: `${V3}/hazards/excessive_heat_NEW_CARTOON.png`, w: 465, h: 466 },
} as const satisfies Record<string, CartoonArt>;

export type CartoonPlate = keyof typeof CARTOON_PLATES;

/** Character stills, one per dashboard effect. */
export const CARTOON_SCENES = {
  spiders: { src: `${V3}/halloween/spider_with_web.png`, w: 306, h: 437 },
  witch: { src: `${V3}/halloween/witch_on_broom_NEW_CARTOON.png`, w: 542, h: 446 },
  pumpkins: { src: `${V3}/halloween/pumpkin_NEW_CARTOON.png`, w: 1254, h: 1254 },
  turkey: { src: `${V3}/thanksgiving/turkey_NEW_CARTOON.png`, w: 401, h: 410 },
  harvest: { src: `${V3}/thanksgiving/cornucopia_NEW_CARTOON.png`, w: 585, h: 386 },
  pilgrims: { src: `${V3}/thanksgiving/pilgrims_NEW_CARTOON.png`, w: 530, h: 454 },
  santa: { src: `${V3}/christmas/santa_nine_reindeer.png`, w: 1366, h: 305 },
  elves: { src: `${V3}/christmas/elves_NEW_CARTOON.png`, w: 545, h: 431 },
  lights: { src: `${V3}/christmas/holiday_lights_NEW_CARTOON.png`, w: 712, h: 211 },
} as const satisfies Record<string, CartoonArt>;

export type CartoonScene = keyof typeof CARTOON_SCENES;

/* ------------------------------ image cache ------------------------------ */

const images = new Map<string, HTMLImageElement>();

function imageFor(src: string): HTMLImageElement {
  let img = images.get(src);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    img.src = src;
    images.set(src, img);
  }
  return img;
}

const ready = (src: string) => {
  const img = imageFor(src);
  return img.complete && img.naturalWidth > 0;
};

export function plateImage(key: CartoonPlate): HTMLImageElement { return imageFor(CARTOON_PLATES[key].src); }
export function plateReady(key: CartoonPlate): boolean { return ready(CARTOON_PLATES[key].src); }
export function sceneImage(key: CartoonScene): HTMLImageElement { return imageFor(CARTOON_SCENES[key].src); }
export function sceneReady(key: CartoonScene): boolean { return ready(CARTOON_SCENES[key].src); }

/* ------------------------------- drawing --------------------------------- */

export interface ArtOptions {
  x?: number; y?: number; height?: number;
  alpha?: number; rotation?: number; flip?: boolean;
  /** Cover the whole canvas instead of drawing at a fixed height. */
  cover?: { w: number; h: number };
  /** Scale about the centre, for squash and stretch. */
  scaleX?: number; scaleY?: number;
  /** Glow strength 0–1 drawn behind the art (pumpkin glow, lights twinkle). */
  glow?: { colour: string; size: number; strength: number };
  /**
   * Draw only part of the source, in the source's own pixels. `height` is then
   * the drawn height of the crop, and its width follows the crop's aspect. Used
   * where a picture runs off the top of the screen: the spider's web is cut away
   * so the drawing starts at the silk instead of at half a web.
   */
  crop?: { x: number; y: number; w: number; h: number };
}

export function drawImageArt(
  ctx: CanvasRenderingContext2D, img: HTMLImageElement, art: CartoonArt, options: ArtOptions,
): boolean {
  const alpha = options.alpha ?? 1;
  if (alpha <= 0.004 || !img.complete || img.naturalWidth === 0) return false;
  const scaleX = options.scaleX ?? 1;
  const scaleY = options.scaleY ?? 1;
  ctx.save();
  ctx.globalAlpha = Math.min(1, alpha);
  if (options.cover) {
    // A cover plate fills the requested box and is centred on the current
    // origin: callers place the origin where the picture belongs and ask for a
    // box at least as large as the visible area, so the art bleeds past every
    // edge instead of stopping at one of them.
    const scale = Math.max(options.cover.w / art.w, options.cover.h / art.h);
    const w = art.w * scale;
    const h = art.h * scale;
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    ctx.restore();
    return true;
  }
  const crop = options.crop;
  const height = options.height ?? (crop ? crop.h : art.h);
  const width = height * ((crop ? crop.w : art.w) / (crop ? crop.h : art.h));
  ctx.translate(options.x ?? 0, options.y ?? 0);
  if (options.rotation) ctx.rotate(options.rotation);
  if (options.flip) ctx.scale(-1, 1);
  if (scaleX !== 1 || scaleY !== 1) ctx.scale(scaleX, scaleY);
  if (options.glow && options.glow.strength > 0.01) {
    const g = options.glow;
    const radius = height * g.size;
    const radial = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
    radial.addColorStop(0, g.colour.replace('ALPHA', String(0.5 * g.strength * alpha)));
    radial.addColorStop(1, g.colour.replace('ALPHA', '0'));
    ctx.fillStyle = radial;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  if (crop) ctx.drawImage(img, crop.x, crop.y, crop.w, crop.h, -width / 2, -height / 2, width, height);
  else ctx.drawImage(img, -width / 2, -height / 2, width, height);
  ctx.restore();
  return true;
}

export function drawPlate(ctx: CanvasRenderingContext2D, key: CartoonPlate, options: ArtOptions = {}): boolean {
  return drawImageArt(ctx, plateImage(key), CARTOON_PLATES[key], options);
}

export function drawScene(ctx: CanvasRenderingContext2D, key: CartoonScene, options: ArtOptions = {}): boolean {
  return drawImageArt(ctx, sceneImage(key), CARTOON_SCENES[key], options);
}

/* ------------------------- small cached plate copies ---------------------- */

const spriteCache = new Map<string, HTMLCanvasElement>();

/** A small resampled copy, for gust streaks and other repeated bits. */
export function plateSprite(key: CartoonPlate, pxHeight: number): HTMLCanvasElement | null {
  if (!plateReady(key)) return null;
  const height = Math.max(3, Math.round(pxHeight));
  const token = `${key}:${height}`;
  const cached = spriteCache.get(token);
  if (cached) return cached;
  const art = CARTOON_PLATES[key];
  const width = Math.max(2, Math.round(height * (art.w / art.h)));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.imageSmoothingQuality = 'high';
  context.drawImage(plateImage(key), 0, 0, width, height);
  if (spriteCache.size > 60) spriteCache.clear();
  spriteCache.set(token, canvas);
  return canvas;
}

export function drawPlateSprite(
  ctx: CanvasRenderingContext2D, key: CartoonPlate, x: number, y: number,
  height: number, alpha: number, rotation = 0, flip = false,
): boolean {
  if (alpha <= 0.004) return false;
  const sprite = plateSprite(key, height);
  if (!sprite) return false;
  ctx.save();
  ctx.translate(x, y);
  if (rotation) ctx.rotate(rotation);
  if (flip) ctx.scale(-1, 1);
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(sprite, -sprite.width / 2, -sprite.height / 2);
  ctx.restore();
  return true;
}

/**
 * Painted precipitation sheets. The dashboard never draws them as a backdrop,
 * so they stay out of the idle prefetch rather than downloading an image that
 * will never be used.
 */
const NO_PREFETCH: ReadonlySet<CartoonPlate> = new Set(['rain', 'thunder', 'snowstorm', 'hail']);

/** Warm the art during idle time so the first effect is never missing. */
export function prefetchCartoon() {
  const run = () => {
    (Object.keys(CARTOON_PLATES) as CartoonPlate[])
      .filter((key) => !NO_PREFETCH.has(key))
      .forEach((key) => void plateImage(key));
    (Object.keys(CARTOON_SCENES) as CartoonScene[]).forEach((key) => void sceneImage(key));
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 4000 });
  else setTimeout(run, 1500);
}
