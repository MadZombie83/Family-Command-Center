import type { DayPhase, WeatherCondition, WeatherEmergency, WeatherIntensity } from '../../../shared/display-visuals.js';
import { drawSky, type WeatherPlate } from './weather-art.js';
import { drawPlateSprite } from './cartoon-art.js';
import { SPRITES, spriteFor, spriteReady } from './particles.js';

/**
 * Ambient weather for the dashboard. Clear, cloud and fog skies use one
 * illustration from the supplied weather pack; falling rain, snow and hail are
 * drawn only as moving particles over the page background. A painted
 * precipitation sheet is never composited under them: its drops stay frozen
 * while the real ones move, so it reads as a second, static weather layer.
 *
 * Everything here is decorative: `aria-hidden` and pointer-events none. A live
 * condition or an official alert is also stated in text elsewhere in the app
 * (the badge, the banner on regular screens, the Alerts page), so this layer is
 * never the household's only source. The kiosk's official alert strip and the
 * Alerts page state the event in words; the hazard scene accompanies that
 * strip rather than replacing it.
 */

export type { WeatherEmergency } from '../../../shared/display-visuals.js';

export interface WeatherState {
  /** Absent only when an official hazard is the whole sky and weather is off. */
  condition?: WeatherCondition;
  /** Absent only when an official hazard is the whole sky and weather is off. */
  phase?: DayPhase;
  intensity: WeatherIntensity;
  /** km/h from the weather provider; drives wind streaks for every condition. */
  windSpeed: number | null;
  /** Reserved for official alerts; routine weather never sets this. */
  emergency?: WeatherEmergency | null;
  /** Sprite plate override for the settings preview. */
  plate?: WeatherPlate | null;
}

interface Drop { x: number; y: number; vy: number; len: number; drift: number; }
interface Flake { x: number; y: number; vy: number; sway: number; radius: number; spin: number; }
interface Pellet { x: number; y: number; vy: number; len: number; }
/**
 * Painted sheets that depict falling precipitation. They are never used as a
 * standing backdrop: a frozen rain, snow or hail illustration under the moving
 * particles reads as a second weather layer. The thunder flash is the one
 * deliberate exception — it is a bolt, not a rain sheet, and lasts <150 ms.
 */
const PRECIPITATION_PLATES: ReadonlySet<WeatherPlate> = new Set([
  'rain', 'storm', 'snowstorm', 'hail', 'lightsnow',
]);

function random(seed: { value: number }) {
  // Small deterministic generator: no Math.random in the animation loop.
  seed.value = (seed.value * 1664525 + 1013904223) % 4294967296;
  return seed.value / 4294967296;
}

export function createWeatherScene() {
  let state: WeatherState | null = null;
  let drops: Drop[] = [];
  let flakes: Flake[] = [];
  let pellets: Pellet[] = [];
  const seed = { value: 20261123 };
  const flakeImages = new Map<number, HTMLImageElement>();
  const flakeRatios = new Map<number, number>();
  let nextFlash = 0;
  let flashAt = -1e9;
  let width = 0;
  let height = 0;

  function spawnDrop(initial: boolean): Drop {
    return {
      x: random(seed) * (width + 240) - 120,
      y: initial ? random(seed) * height : -40 - random(seed) * 120,
      vy: 900 + random(seed) * 700,
      len: 9 + random(seed) * 9,
      drift: 90 + random(seed) * 90,
    };
  }

  function spawnFlake(initial: boolean): Flake {
    return {
      x: random(seed) * width,
      y: initial ? random(seed) * height : -30 - random(seed) * 80,
      vy: 34 + random(seed) * 70,
      sway: 8 + random(seed) * 26,
      radius: 0.9 + random(seed) * 1.9,
      spin: random(seed) * Math.PI * 2,
    };
  }

  function spawnPellet(initial: boolean): Pellet {
    return {
      x: random(seed) * (width + 200) - 100,
      y: initial ? random(seed) * height : -20 - random(seed) * 80,
      vy: 1500 + random(seed) * 900,
      len: 5 + random(seed) * 7,
    };
  }

  function set(next: WeatherState | null) {
    const previous = state?.condition;
    state = next;
    if (!next || next.condition !== previous) {
      nextFlash = 0;
      flashAt = -1e9;
    }
  }

  // The sky is now flat cartoon pieces rather than one painted photograph per
  // condition: see `weather-art.ts`. The offsets here are the same ones the old
  // plates used, so the drift speeds and parallax still read the same.
  function drawPlate(
    ctx: CanvasRenderingContext2D,
    plate: WeatherPlate,
    alpha: number,
    offset: number,
  ) {
    drawSky(ctx, plate, alpha, width, height, { offset });
  }

  /** One cartoon snowflake from the v3 sheet, chosen by a stable index. */
  function drawFlake(
    ctx: CanvasRenderingContext2D, x: number, y: number, size: number,
    alpha: number, rotation: number, which: number,
  ) {
    const index = Math.abs(Math.round(which)) % SPRITES.snowflakes.length;
    const src = SPRITES.snowflakes[index];
    if (!src) return;
    let img = flakeImages.get(index);
    if (!img) {
      if (!spriteReady(src)) return;
      img = spriteFor(src);
      flakeImages.set(index, img);
    }
    // A flake is drawn on every frame of a snowstorm, so its shape ratio is
    // read once rather than a few thousand times a second.
    let ratio = flakeRatios.get(index);
    if (ratio === undefined) {
      ratio = img.naturalWidth / Math.max(1, img.naturalHeight);
      flakeRatios.set(index, ratio);
    }
    const width = size * ratio;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(rotation);
    ctx.drawImage(img, -width / 2, -size / 2, width, size);
    ctx.restore();
  }

  function drawGusts(ctx: CanvasRenderingContext2D, strength: number, time: number) {
    for (let index = 0; index < 3; index += 1) {
      const phase = (time * 0.00014 + index * 0.31) % 1;
      const x = phase * (width + 700) - 350;
      const y = height * (0.32 + index * 0.18) + Math.sin(time * 0.0006 + index) * 22;
      drawPlateSprite(ctx, 'highwind', x, y, 42 + index * 10, 0.18 * strength, 0, index % 2 === 1);
    }
  }

  function frame(ctx: CanvasRenderingContext2D, w: number, h: number, dt: number, time: number) {
    const current = state;
    if (!current) return;
    width = w;
    height = h;
    const mult = current.intensity === 'subtle' ? 0.55 : current.intensity === 'full' ? 1.45 : 1;
    const night = current.phase === 'night';
    const condition = current.condition;

    // Painted sky texture first, then the moving condition on top of it.
    // Overcast skies reuse the fog plate as a soft cloud deck; the storm plate
    // itself is reserved for the moment a flash happens. A plate that depicts
    // falling rain, snow or hail is never a backdrop: its drops stay frozen
    // while the procedural ones move, so those skies use particles alone.
    //
    // An official hazard replaces the routine painted sky: the hazard plate is
    // the sky, and sun haze or a cloud deck over it would contradict the scene.
    // The live condition's rain, snow or hail still falls on top, because that
    // weather is the household's real weather rather than decoration.
    const sky = current.plate && !PRECIPITATION_PLATES.has(current.plate)
      ? current.plate
      : null;
    if (current.emergency) {
      const plate: WeatherPlate = current.emergency;
      drawPlate(ctx, plate, 0.34 * mult, time * 0.01);
    } else if (sky) {
      drawPlate(ctx, sky, 0.28 * mult, time * 0.02);
    } else if (condition === 'clear') {
      if (!night) drawPlate(ctx, 'clear', 0.30 * mult, time * 0.02);
    } else if (condition === 'partly') {
      if (!night) drawPlate(ctx, 'clear', 0.16 * mult, time * 0.02);
      drawPlate(ctx, 'fog', 0.16 * mult, time * 0.010);
    } else if (condition === 'cloudy') {
      drawPlate(ctx, 'fog', 0.34 * mult, time * 0.010);
    } else if (condition === 'fog') {
      drawPlate(ctx, 'fog', (0.40 + Math.sin(time * 0.00035) * 0.05) * mult, time * 0.012);
    } else if (condition === 'rain' || condition === 'drizzle' || condition === 'hail'
      || condition === 'snow' || condition === 'sleet') {
      // No painted precipitation sheet: the drops, pellets and flakes drawn
      // below are the only weather on screen.
    } else if (condition === 'thunder') {
      drawPlate(ctx, 'fog', 0.30 * mult, time * 0.008);
      // Darken the cloud deck so thunder reads heavier than plain overcast.
      const shade = ctx.createLinearGradient(0, 0, 0, height * 0.85);
      shade.addColorStop(0, `rgba(12,18,30,${0.44 * mult})`);
      shade.addColorStop(0.55, `rgba(12,18,30,${0.24 * mult})`);
      shade.addColorStop(1, 'rgba(12,18,30,0)');
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, width, height * 0.85);
    }

    // A plain gradient, never a painted plate: it keeps the pale streaks and
    // flakes readable on the light theme and under a bright countryside photo.
    if (condition === 'rain' || condition === 'drizzle' || condition === 'hail'
      || condition === 'snow' || condition === 'sleet') {
      const dim = Math.min(1.2, mult);
      const scrim = ctx.createLinearGradient(0, 0, 0, height);
      scrim.addColorStop(0, `rgba(8,16,26,${0.32 * dim})`);
      scrim.addColorStop(0.72, `rgba(8,16,26,${0.12 * dim})`);
      scrim.addColorStop(1, 'rgba(8,16,26,0)');
      ctx.fillStyle = scrim;
      ctx.fillRect(0, 0, width, height);
    }

    const wet = condition === 'rain' || condition === 'drizzle' || condition === 'thunder' || condition === 'hail';
    const snowy = condition === 'snow' || condition === 'sleet';
    // Rain has to read as rain: many small streaks, not a few large icons. The
    // count follows the canvas area so a television gets the same density as
    // the 640×360 preview, then stops: past three times the preview's density a
    // bigger panel only spends more time drawing, not more rain on screen.
    const areaScale = Math.max(1, Math.min(3, (width * height) / (640 * 360)));
    const dropTarget = condition === 'drizzle' ? 70 : condition === 'rain' ? 130 : condition === 'thunder' ? 150 : 0;
    const dropCount = Math.round(dropTarget * mult * areaScale);
    while (drops.length < dropCount) drops.push(spawnDrop(true));
    if (drops.length > dropCount) drops.length = dropCount;
    if (dropCount) {
      ctx.lineCap = 'round';
      for (const drop of drops) {
        drop.y += drop.vy * dt;
        drop.x -= drop.drift * dt;
        if (drop.y > height + 40) Object.assign(drop, spawnDrop(false));
        if (drop.x < -160) drop.x = width + 80;
        // A rounded streak slanted with the fall: reads as rain at television
        // distance and costs one path rather than a sprite blit. A dark edge
        // keeps the same drop readable on a light sky; the light core keeps it
        // readable on a dark one. This is still one moving drop, never a plate.
        ctx.beginPath();
        ctx.moveTo(drop.x, drop.y);
        ctx.lineTo(drop.x + drop.len * 0.35, drop.y + drop.len * (condition === 'drizzle' ? 0.5 : 0.72));
        ctx.strokeStyle = `rgba(8,20,34,${Math.min(0.9, 0.78 * mult)})`;
        ctx.lineWidth = Math.max(2.6, drop.len * (condition === 'drizzle' ? 0.32 : 0.4));
        ctx.stroke();
        ctx.strokeStyle = night ? `rgba(196,216,240,${0.58 * mult})` : `rgba(208,228,248,${0.70 * mult})`;
        ctx.lineWidth = Math.max(1.4, drop.len * (condition === 'drizzle' ? 0.16 : 0.2));
        ctx.stroke();
      }
    }

    const flakeTarget = snowy ? Math.round((condition === 'snow' ? 320 : 200) * mult * areaScale) : 0;
    while (flakes.length < flakeTarget) flakes.push(spawnFlake(true));
    if (flakes.length > flakeTarget) flakes.length = flakeTarget;
    for (const flake of flakes) {
      flake.y += flake.vy * dt;
      flake.x += Math.sin(time * 0.0009 + flake.spin) * flake.sway * dt;
      if (flake.y > height + 20) Object.assign(flake, spawnFlake(false));
      if (flake.x < -20) flake.x = width + 10;
      if (flake.x > width + 20) flake.x = -10;
      drawFlake(ctx, flake.x, flake.y, flake.radius * 7, 0.92, flake.spin + time * 0.0005, flake.spin * 10);
    }

    if (condition === 'sleet') {
      // Sleet mixes both signals rather than looking like plain snow.
      for (let index = 0; index < 26 * mult * areaScale; index += 1) {
        const x = ((index * 97 + time * 0.12) % (width + 60)) - 30;
        const y = ((index * 211 + time * 0.42) % (height + 60)) - 30;
        if (index % 2 === 0) {
          ctx.strokeStyle = `rgba(208,228,248,${0.55 * mult})`;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + 4, y + 10);
          ctx.stroke();
        } else {
          drawFlake(ctx, x, y, 9, 0.7, index * 0.6, index);
        }
      }
    }

    if (condition === 'hail') {
      const pelletTarget = Math.round(260 * mult * areaScale);
      while (pellets.length < pelletTarget) pellets.push(spawnPellet(true));
      if (pellets.length > pelletTarget) pellets.length = pelletTarget;
      for (const pellet of pellets) {
        pellet.y += pellet.vy * dt;
        pellet.x -= 150 * dt;
        if (pellet.y > height + 20) Object.assign(pellet, spawnPellet(false));
        if (pellet.x < -120) pellet.x = width + 60;
        ctx.fillStyle = `rgba(232,244,255,${0.88 * mult})`;
        ctx.beginPath();
        ctx.ellipse(pellet.x, pellet.y, pellet.len * 0.4, pellet.len * 0.85, -0.22, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (wet) {
      const mist = ctx.createLinearGradient(0, height * 0.68, 0, height);
      mist.addColorStop(0, 'rgba(190,210,230,0)');
      mist.addColorStop(1, `rgba(190,210,230,${0.10 * mult})`);
      ctx.fillStyle = mist;
      ctx.fillRect(0, height * 0.68, width, height * 0.32);
    }

    if (condition === 'thunder') {
      if (!nextFlash) nextFlash = time + 3200 + random(seed) * 5200;
      if (time > nextFlash) {
        flashAt = time;
        nextFlash = time + 7000 + random(seed) * 9000;
      }
      const age = time - flashAt;
      if (age >= 0 && age < 460) {
        // Two quick strokes then a slow wash: flashes, never a strobe.
        const envelope = age < 70 ? age / 70 : age < 130 ? 1 : Math.max(0, 1 - (age - 130) / 320);
        ctx.fillStyle = `rgba(226,238,255,${0.26 * envelope * mult})`;
        ctx.fillRect(0, 0, width, height);
        if (age < 150) {
          // A short procedural bolt, not a painted plate: the flash belongs to
          // the moving scene and no weather illustration sits behind the rain.
          const bolt = 0.55 * envelope * mult;
          ctx.save();
          ctx.strokeStyle = `rgba(235,245,255,${bolt})`;
          ctx.lineWidth = Math.max(2, width * 0.0025);
          ctx.shadowColor = `rgba(200,225,255,${bolt * 0.8})`;
          ctx.shadowBlur = width * 0.012;
          ctx.beginPath();
          ctx.moveTo(width * 0.52, 0);
          ctx.lineTo(width * 0.48, height * 0.28);
          ctx.lineTo(width * 0.55, height * 0.34);
          ctx.lineTo(width * 0.47, height * 0.62);
          ctx.stroke();
          ctx.restore();
          const glow = ctx.createRadialGradient(width * 0.5, height * 0.52, 0, width * 0.5, height * 0.52, width * 0.42);
          glow.addColorStop(0, `rgba(226,238,255,${0.16 * envelope})`);
          glow.addColorStop(1, 'rgba(226,238,255,0)');
          ctx.fillStyle = glow;
          ctx.fillRect(0, 0, width, height);
        }
      }
    }

    const wind = current.windSpeed ?? 0;
    if (wind >= 28) drawGusts(ctx, Math.min(2, wind / 40) * mult, time);
  }

  return { set, frame };
}

export type WeatherScene = ReturnType<typeof createWeatherScene>;

