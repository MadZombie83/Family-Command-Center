/**
 * Particle fields for the FCC ambient effects.
 *
 * Art: `FCC_Cartoon_Only_v3_for_Freebuff` only. Nothing here reads the older
 * packs. Every sprite is a separate piece of the cartoon art:
 *
 * - `v3/autumn_leaves/leaf_01…30.png` — thirty individual cartoon leaves
 * - `v3/parts/bat_01…03.png`, `snowflake_01…08.png`, `confetti_01…14.png`,
 *   `heart_01…07.png`, `balloon_01…02.png` — cut from the v3 sheets
 *
 * Motion: each particle carries its own size, depth, fall, drag, sway, spin,
 * flutter and tumble. Leaves tumble about their own vertical axis, so they roll
 * over, go edge-on and show their back, while a faster flutter makes them
 * shiver as they fall. No two particles share a path, a speed or a phase.
 */

export type FieldKind = 'leaves' | 'bats' | 'snowflakes' | 'confetti' | 'balloons' | 'hearts';

const range = (n: number) => String(n).padStart(2, '0');

export const SPRITES: Record<FieldKind, string[]> = {
  leaves: Array.from({ length: 30 }, (_, i) => `/effects/cartoon/v3/autumn_leaves/leaf_${range(i + 1)}.png`),
  bats: [1, 2, 3].map((n) => `/effects/cartoon/v3/parts/bat_${range(n)}.png`),
  snowflakes: Array.from({ length: 8 }, (_, i) => `/effects/cartoon/v3/parts/snowflake_${range(i + 1)}.png`),
  confetti: Array.from({ length: 14 }, (_, i) => `/effects/cartoon/v3/parts/confetti_${range(i + 1)}.png`),
  hearts: Array.from({ length: 7 }, (_, i) => `/effects/cartoon/v3/parts/heart_${range(i + 1)}.png`),
  balloons: [1, 2].map((n) => `/effects/cartoon/v3/parts/balloon_${range(n)}.png`),
};

const images = new Map<string, HTMLImageElement>();

export function spriteFor(src: string): HTMLImageElement {
  const cached = images.get(src);
  if (cached) return cached;
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
  images.set(src, img);
  return img;
}

export function spriteReady(src: string): boolean {
  const img = spriteFor(src);
  return img.complete && img.naturalWidth > 0;
}

export function prefetchParticles() {
  for (const list of Object.values(SPRITES)) for (const src of list) void spriteFor(src);
}

const TAU = Math.PI * 2;
const between = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)] as T;

/** Wind that sweeps the screen in slow gusts (px/s). */
function windAt(t: number): number {
  return Math.sin(t * 0.19) * 26 + Math.sin(t * 0.047 + 1.7) * 34 + Math.sin(t * 0.61 + 0.4) * 9;
}

interface Particle {
  src: string;
  x: number; y: number; size: number;
  rot: number; spin: number;
  flutter: number; flutterFreq: number; flutterPhase: number;
  flip: number; flipRate: number;
  twist: number; twistRate: number;
  vx: number; vy: number;
  drag: number; gravity: number; terminal: number;
  sway: number; swayFreq: number; swayPhase: number;
  lift: number; liftFreq: number; liftPhase: number;
  alpha: number; depth: number;
  /** The resolved sprite, cached on the first frame it is ready to draw. */
  img?: HTMLImageElement;
  /** Bats only. */
  baseY: number; orbit: number; orbitFreq: number; orbitPhase: number;
}

const viewScale = (h: number) => Math.max(0.55, Math.min(2.4, h / 900));

function spawn(kind: FieldKind, w: number, h: number, initial: boolean): Particle {
  const s = viewScale(h);
  const depth = Math.random();
  const near = 0.6 + depth * 0.7;
  const base: Particle = {
    src: pick(SPRITES[kind]),
    x: initial ? between(-40, w + 40) : between(-w * 0.2, w * 1.2),
    y: initial ? between(-h * 0.25, h) : between(-h * 0.3, -20),
    size: 40,
    rot: between(0, TAU), spin: between(-2.4, 2.4),
    flutter: between(0.15, 0.7), flutterFreq: between(1.2, 4.4), flutterPhase: between(0, TAU),
    flip: between(0, TAU), flipRate: between(1.1, 3.6) * (Math.random() < 0.5 ? -1 : 1),
    twist: between(0, TAU), twistRate: between(0.6, 2.2),
    vx: 0, vy: 0, drag: 1, gravity: 0, terminal: 0,
    sway: 0, swayFreq: 0.5, swayPhase: between(0, TAU),
    lift: 0, liftFreq: 0.4, liftPhase: between(0, TAU),
    alpha: 0.72 + depth * 0.28,
    // A fresh particle may take a different sprite, so the cached image goes
    // with the old one.
    img: undefined,
    depth, baseY: 0, orbit: 0, orbitFreq: 0, orbitPhase: 0,
  };

  switch (kind) {
    case 'leaves':
      base.size = between(44, 116) * s * near;
      base.vx = between(-20, 28);
      base.vy = between(18, 48);
      base.drag = between(0.7, 1.6);
      base.gravity = between(8, 30);
      base.terminal = between(34, 86) * (0.55 + depth * 0.6);
      base.sway = between(18, 78);
      base.swayFreq = between(0.35, 1.5);
      base.lift = between(14, 50);
      base.liftFreq = between(0.25, 0.9);
      break;
    case 'confetti':
      base.size = between(12, 30) * s * near;
      base.vx = between(-70, 70);
      base.vy = between(40, 110);
      base.drag = between(0.4, 1.2);
      base.gravity = between(90, 220);
      base.terminal = between(120, 260);
      base.sway = between(14, 52);
      base.swayFreq = between(0.6, 2.2);
      base.spin = between(-9, 9);
      base.flipRate = between(3, 9) * (Math.random() < 0.5 ? -1 : 1);
      break;
    case 'hearts':
      base.size = between(26, 64) * s * near;
      base.vx = between(-14, 18);
      base.vy = -between(30, 70);
      base.drag = between(0.6, 1.4);
      base.gravity = 0;
      base.terminal = -between(30, 70);
      base.sway = between(12, 46);
      base.swayFreq = between(0.25, 1.1);
      base.spin = between(-0.5, 0.5);
      base.flipRate = between(0.4, 1.2) * (Math.random() < 0.5 ? -1 : 1);
      break;
    case 'balloons':
      base.size = between(70, 150) * s * near;
      base.vx = between(-12, 16);
      base.vy = -between(22, 58);
      base.drag = between(0.5, 1.1);
      base.gravity = 0;
      base.terminal = -between(22, 58);
      base.sway = between(10, 42);
      base.swayFreq = between(0.16, 0.5);
      base.spin = between(-0.25, 0.25);
      base.flipRate = between(0.2, 0.6) * (Math.random() < 0.5 ? -1 : 1);
      base.alpha = 0.85 + depth * 0.15;
      break;
    case 'snowflakes':
      base.size = between(9, 26) * s * near;
      base.vx = between(-10, 14);
      base.vy = between(22, 62);
      base.drag = 0.6;
      base.terminal = between(26, 66);
      base.sway = between(8, 34);
      base.swayFreq = between(0.3, 1.3);
      base.spin = between(-1.1, 1.1);
      base.flipRate = 0;
      break;
    case 'bats': {
      const dir = Math.random() < 0.5 ? -1 : 1;
      base.size = between(44, 104) * s;
      base.vx = between(52, 130) * dir;
      base.vy = 0; base.drag = 0; base.gravity = 0; base.terminal = 0;
      base.spin = between(-0.2, 0.2);
      base.flipRate = 0;
      base.flutter = between(0.5, 1.4);
      base.flutterFreq = between(5, 11);
      base.baseY = between(h * 0.08, h * 0.8);
      base.orbit = between(20, 74);
      base.orbitFreq = between(0.25, 0.8);
      base.orbitPhase = between(0, TAU);
      base.y = base.baseY;
      break;
    }
    default:
      break;
  }
  return base;
}

function counts(kind: FieldKind, w: number, h: number): number {
  const area = Math.max(1, w * h);
  // A television renderer is bound by how many sprites it can turn, scale and
  // blit each frame, so the field stops growing once the screen is full. The
  // caps keep a 1920 × 1080 display affordable on TV hardware while a phone or
  // a smaller panel still gets its own, lighter field.
  switch (kind) {
    // A full television should be crowded with leaves, not sprinkling them.
    case 'leaves': return Math.round(Math.min(240, Math.max(40, area / 5_200)));
    case 'confetti': return Math.round(Math.min(200, Math.max(60, area / 8_000)));
    case 'snowflakes': return Math.round(Math.min(260, Math.max(60, area / 6_000)));
    case 'hearts': return Math.round(Math.min(60, Math.max(18, area / 28_000)));
    case 'balloons': return Math.round(Math.min(20, Math.max(6, area / 90_000)));
    case 'bats': return Math.round(Math.min(10, Math.max(3, area / 130_000)));
    default: return 40;
  }
}

export interface Field {
  step(dt: number, time: number, w: number, h: number): void;
  draw(ctx: CanvasRenderingContext2D, w: number, h: number, alpha: number): void;
}

export function createField(kind: FieldKind, w: number, h: number, opts: { density: number }): Field {
  const density = Math.max(0.3, Math.min(2, opts.density));
  const count = Math.round(counts(kind, w, h) * density);
  const particles: Particle[] = Array.from({ length: count }, () => spawn(kind, w, h, true));
  let width = w, height = h;

  return {
    step(dt, time, nextW, nextH) {
      if (nextW !== width || nextH !== height) {
        const sx = nextW / Math.max(1, width), sy = nextH / Math.max(1, height);
        for (const p of particles) { p.x *= sx; p.y *= sy; p.baseY *= sy; }
        width = nextW; height = nextH;
      }
      const seconds = time / 1000;
      const wind = windAt(seconds);

      for (const p of particles) {
        if (kind === 'bats') {
          p.x += p.vx * dt;
          p.y = p.baseY + Math.sin(seconds * p.orbitFreq * TAU + p.orbitPhase) * p.orbit;
          p.rot = Math.sin(seconds * p.orbitFreq * TAU + p.orbitPhase) * 0.16;
          // A quick wing-beat squash, one phase per bat.
          p.flutter = 0.9 + Math.sin(seconds * p.flutterFreq * TAU + p.orbitPhase) * 0.22;
          if (p.x > width + p.size) { p.x = -p.size; p.baseY = between(height * 0.08, height * 0.8); }
          if (p.x < -p.size * 2) { p.x = width + p.size; p.baseY = between(height * 0.08, height * 0.8); }
          continue;
        }

        const lift = p.lift * Math.sin(seconds * p.liftFreq * TAU + p.liftPhase);
        const target = p.terminal + lift;
        p.vy += (target - p.vy) * Math.min(1, dt * p.drag);
        p.vy += p.gravity * dt * 0.2;
        p.y += p.vy * dt;

        const sway = Math.sin(seconds * p.swayFreq * TAU + p.swayPhase) * p.sway;
        p.x += (p.vx + wind * (0.4 + p.depth * 0.9) + sway) * dt;

        // Rotation: a constant turn plus a fast shiver, so a leaf is never still.
        p.rot += p.spin * dt + Math.sin(seconds * p.flutterFreq * TAU + p.flutterPhase) * p.flutter * dt;
        if (kind === 'leaves' || kind === 'confetti' || kind === 'hearts' || kind === 'balloons') {
          p.flip += p.flipRate * dt;
          p.twist += p.twistRate * dt;
        }
        if (kind === 'snowflakes') p.rot += p.spin * dt * 0.5;

        const gone = kind === 'hearts' || kind === 'balloons'
          ? (p.y + p.size < -60 || p.x < -p.size * 2 || p.x > width + p.size * 2)
          : (p.y - p.size > height + 40 || p.x - p.size > width + 80 || p.x + p.size < -100);
        if (gone) {
          const fresh = spawn(kind, width, height, false);
          if (kind === 'hearts' || kind === 'balloons') {
            fresh.y = height + fresh.size * 0.6;
          } else if (fresh.x > width) {
            fresh.x = between(-60, width * 0.4);
          } else if (fresh.x < 0) {
            fresh.x = between(width * 0.6, width + 60);
          } else {
            fresh.y = -fresh.size;
          }
          Object.assign(p, fresh);
        }
      }
    },

    draw(ctx, drawW, drawH, alpha) {
      for (const p of particles) {
        const img = p.img ?? (spriteReady(p.src) ? spriteFor(p.src) : null);
        if (!img) continue;
        p.img = img;
        const height = p.size;
        const width = height * (img.naturalWidth / Math.max(1, img.naturalHeight));
        // Tumbling about the vertical axis: the sprite flattens and turns over.
        const squash = kind === 'bats' ? p.flutter : Math.cos(p.flip);
        if (Math.abs(squash) < 0.1) continue;
        // A second, slower axis gives the leaf a twist rather than a card flip.
        const twist = kind === 'leaves' ? 0.82 + 0.18 * Math.cos(p.twist) : 1;
        ctx.save();
        ctx.globalAlpha = Math.min(1, alpha * p.alpha);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.scale(squash, twist);
        ctx.drawImage(img, -width / 2, -height / 2, width, height);
        ctx.restore();
      }
      void drawW; void drawH;
    },
  };
}
