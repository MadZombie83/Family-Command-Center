/**
 * The seasonal and celebration scene layer.
 *
 * Character scenes draw the pack's own cartoon art from
 * `web/public/effects/cartoon/v3`. Six of them — elves, pilgrims, turkey,
 * spider, witch and Santa — step through the pack's 24-frame loops; pumpkins,
 * harvest and lights animate their still. Leaves, bats, snowflakes, confetti,
 * balloons, hearts and fireworks are sprite fields, each particle with its own
 * physics, and weather is a separate sky under both.
 *
 * A showing is placed by its scene rather than stretched to the viewport:
 * framed scenes keep their own height, travel and pace, and every showing draws
 * its own random phase and float so repeated effects do not follow one fixed
 * track.
 *
 * The art itself carries the detail the pack requires: separate leaves,
 * sequential fireworks, twinkling bulbs on fixed wires and independent bat
 * wings, so movement inside a showing is already varied.
 */
import type { Effect } from '../../../shared/display-visuals.js';
import { CARTOON_SCENES, type CartoonScene } from './cartoon-art.js';
import { createCharacterScene } from './character-scenes.js';
import { createField, type Field, type FieldKind } from './particles.js';
import { createFireworks } from './fireworks.js';
import { createWeatherScene, type WeatherState } from './weather-scene.js';

export interface SceneOptions {
  /** 0–100 from the household's "art size" setting; adds margin and travel. */
  size: number;
  /** How many sprites a particle field lays down; character scenes ignore it. */
  density: number;
  opacity: number;
}

export interface Scene {
  /** `dt` is seconds; `t` is milliseconds since this showing began. */
  step(dt: number, t: number, w: number, h: number): void;
  draw(ctx: CanvasRenderingContext2D, w: number, h: number, alpha: number): void;
}

const TAU = Math.PI * 2;
const between = (min: number, max: number) => min + Math.random() * (max - min);

/**
 * One showing of a character scene. The movement is per effect and lives in
 * `character-scenes.ts`: the witch glides, the spider's web stays anchored while
 * its legs move, the lights strand stays put while its bulbs twinkle. `seconds` is the showing's
 * length, which a character scene paces itself on; density is for the particle
 * fields, so it is not forwarded here.
 */
function packScene(effect: CartoonScene, opts: SceneOptions, seconds: number): Scene {
  const scene = createCharacterScene(effect, { size: opts.size, durationSeconds: seconds });
  return { step: scene.step, draw: scene.draw };
}

/**
 * Effects that are particles, not a scene. Leaves and bats are cut into separate
 * sprites and animated individually: each one has its own fall speed, sway,
 * spin, tumble and wind response, so the screen fills with leaves that really do
 * float and twist apart rather than one picture sliding past.
 */
/** Particle effects: their own physics, no loop image at all. */
type FieldEffect = FieldKind | 'fireworks';

const FIELD_EFFECTS: Partial<Record<Effect, FieldEffect>> = {
  leaves: 'leaves',
  bats: 'bats',
  snowflakes: 'snowflakes',
  confetti: 'confetti',
  balloons: 'balloons',
  hearts: 'hearts',
  fireworks: 'fireworks',
};

function fieldScene(kind: FieldEffect, opts: SceneOptions): Scene {
  let field: Field | null = null;
  return {
    step(dt, t, w, h) {
      if (!field) {
        field = kind === 'fireworks'
          // Launches overlap: a rocket every ~0.8 s while bursts are still live.
          ? createFireworks(w, h, { density: Math.max(0.7, opts.density), interval: 0.8 })
          : createField(kind, w, h, { density: Math.max(0.6, opts.density) });
      }
      field.step(dt, t, w, h);
    },
    draw(ctx, w, h, alpha) {
      field?.draw(ctx, w, h, alpha);
    },
  };
}

const SCENES: Partial<Record<Effect, (o: SceneOptions, seconds: number) => Scene>> = Object.fromEntries(
  (Object.keys(CARTOON_SCENES) as CartoonScene[])
    .map((key) => [key, (o: SceneOptions, seconds: number) => packScene(key, o, seconds)]),
) as Partial<Record<Effect, (o: SceneOptions, seconds: number) => Scene>>;

/* -------------------------------- renderer ------------------------------- */
/**
 * The most canvas pixels one ambient frame may paint: 1920 × 1080. A phone or
 * a 720p television draws fewer, a 4K panel still draws 1080p and the browser
 * upscales the finished picture.
 */
const MAX_CANVAS_PIXELS = 1920 * 1080;

interface Showing { effect: Effect; scene: Scene; born: number; life: number; opacity: number }

export interface Renderer {
  add(effect: Effect, durationSeconds: number, opts: SceneOptions): void;
  /** Ambient weather; pass null to clear the sky immediately. */
  setWeather(state: WeatherState | null): void;
  /** Stop and discard seasonal showings without touching the weather. */
  setScenesPaused(paused: boolean): void;
  frame(dt: number, now: number): void;
  clear(): void;
  resize(): void;
  dispose(): void;
}

export function createRenderer(canvas: HTMLCanvasElement): Renderer {
  const ctx = canvas.getContext('2d', { alpha: true });
  const weather = createWeatherScene();
  let showings: Showing[] = [];
  let scenesPaused = false;
  let w = 0, h = 0;
  let reportedShowings = -1;

  // The browser regression watches the real showing list rather than canvas
  // pixels or DOM nodes. The layer is hidden decoration, so publishing the
  // count costs nothing and keeps the renderer's cap and idle gate testable.
  function reportShowings() {
    if (showings.length === reportedShowings) return;
    reportedShowings = showings.length;
    if (canvas.dataset) canvas.dataset.scenes = String(reportedShowings);
  }

  function resize() {
    w = canvas.clientWidth || window.innerWidth;
    h = canvas.clientHeight || window.innerHeight;
    // A television browser pays by the pixel. The kiosk page is laid out at
    // 1920 × 1080 and scaled as one picture, so a 1.5× backing store redraws
    // two and a quarter times the pixels the panel can show. Keep every frame
    // at or below 1080p and let the browser scale it: the layer is soft
    // weather and cartoon art, where that costs nothing visible.
    const dpr = Math.min(1.5, window.devicePixelRatio || 1, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, w * h)));
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  reportShowings();
  window.addEventListener('resize', resize);

  return {
    add(effect, durationSeconds, opts) {
      if (scenesPaused) return;
      const make = SCENES[effect];
      const fieldEffect = FIELD_EFFECTS[effect];
      if ((!make && !fieldEffect) || !ctx) return;
      if (!w || !h) resize();
      // The same loop twice would read as one image drawn twice; let the running
      // showing finish instead.
      if (showings.some((s) => s.effect === effect)) return;
      while (showings.length >= 4) showings.shift();
      // Solid full-screen paintings are held back so the cards' text stays
      // readable (the pack is explicit that content outranks decoration), but a
      // particle effect is thin light on a dark screen: dimming it by half just
      // makes the sparks disappear into the background.
      const asked = Math.min(1, Math.max(0.05, opts.opacity));
      const opacity = asked * (fieldEffect ? 0.95 : 0.55);
      const life = Math.max(1000, durationSeconds * 1000);
      showings.push({
        effect,
        scene: fieldEffect ? fieldScene(fieldEffect, opts) : make!(opts, life / 1000),
        born: performance.now(), life, opacity,
      });
      reportShowings();
    },
    setWeather(state) {
      weather.set(state);
      if (!state && ctx && w && h) ctx.clearRect(0, 0, w, h);
    },
    setScenesPaused(paused) {
      scenesPaused = paused;
      if (paused) showings = [];
      reportShowings();
    },
    frame(dt, now) {
      if (!ctx) return;
      if (!w || !h) resize();
      ctx.clearRect(0, 0, w, h);
      // Ambient weather sits under the seasonal scenes so a holiday overlay
      // never hides the fact that it is raining.
      weather.frame(ctx, w, h, dt, now);
      showings = showings.filter((s) => now - s.born < s.life);
      reportShowings();
      for (const s of showings) {
        const age = (now - s.born) / 1000;
        const life = s.life / 1000;
        // Fade in over a second, out over the last one and a half. The
        // household opacity scales every scene, so text behind it stays
        // readable without changing a scene's own fade.
        const env = Math.min(1, age / 1.1, Math.max(0, (life - age) / 1.5)) * s.opacity;
        if (env <= 0.01) continue;
        s.scene.step(dt, now - s.born, w, h);
        s.scene.draw(ctx, w, h, env);
      }
    },
    clear() {
      if (ctx) ctx.clearRect(0, 0, w, h);
    },
    resize,
    dispose() {
      window.removeEventListener('resize', resize);
      showings = [];
      reportShowings();
      ctx?.clearRect(0, 0, w, h);
    },
  };
}

