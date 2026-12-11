/**
 * Fireworks, as particles rather than a picture.
 *
 * The pack's brief asks for "separate launches: a rocket ascends, reaches its
 * apex, explodes into sparkling particles, and decays while the next rocket
 * starts. No entire fireworks-bouquet sprite merely pulsing or sliding", and its
 * art-direction notes say the reference is procedural and the runtime should
 * polish its own particle style. The palette below is sampled from the pack's
 * `cinematic_new_year_fireworks_bouquet` so the sparks belong to the same set.
 *
 * Everything here is scheduled and simulated: each rocket picks its own launch
 * point, height, colour and countdown, so bursts overlap and no two shows are
 * the same.
 */
import type { Field } from './particles.js';

const TAU = Math.PI * 2;
const between = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)] as T;

/** Sampled from the pack's own firework: golds, magenta, blues, white. */
const PALETTE = [
  ['#fff3c4', '#ffd36b', '#ffab2e'],
  ['#ffe0ec', '#ff7ab0', '#ff2f6d'],
  ['#dff2ff', '#7cc9ff', '#2f8bff'],
  ['#f2e6ff', '#c7a6ff', '#8a6bff'],
  ['#fffdf2', '#ffe9a8', '#ffc94d'],
] as const;

type Colour = readonly [string, string, string];

interface Spark {
  x: number; y: number; vx: number; vy: number;
  age: number; life: number;
  size: number; drag: number; gravity: number;
  colour: Colour;
  /** Comet fragments keep a short trail. */
  trail: boolean;
}

interface Rocket {
  x: number; y: number; vx: number; vy: number;
  burstY: number;
  age: number;
  colour: Colour;
  sparks: number;
}

export interface FireworksOptions {
  density: number;
  /** Average seconds between launches. */
  interval?: number;
}

export function createFireworks(w: number, h: number, opts: FireworksOptions): Field {
  let width = w, height = h;
  let scale = Math.max(0.5, Math.min(2.6, Math.min(w, h) / 700));
  const sparks: Spark[] = [];
  const rockets: Rocket[] = [];
  // Staggered from the start so the first frame already has one in the air and
  // another about to go, instead of everything firing on the same beat.
  let countdown = between(0, 0.5);
  const gap = Math.max(0.28, (opts.interval ?? 0.85) / Math.max(0.4, opts.density));

  function launch(): void {
    const colour = pick(PALETTE);
    rockets.push({
      x: between(width * 0.12, width * 0.88),
      y: height * 1.02,
      vx: between(-40, 40) * scale,
      vy: -between(760, 1080) * scale,
      burstY: between(height * 0.08, height * 0.46),
      age: 0,
      colour,
      sparks: Math.round(between(46, 92) * Math.min(1.6, opts.density)),
    });
  }

  function burst(rocket: Rocket): void {
    const colour = pick(PALETTE);
    const speed = between(190, 430) * scale;
    const count = rocket.sparks;
    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * TAU + between(-0.05, 0.05);
      const velocity = speed * between(0.55, 1);
      sparks.push({
        x: rocket.x, y: rocket.y,
        vx: Math.cos(angle) * velocity + rocket.vx * 0.2,
        vy: Math.sin(angle) * velocity + rocket.vy * 0.06,
        age: 0,
        life: between(0.85, 1.9),
        size: between(2.8, 5.8) * scale,
        drag: between(0.9, 2.4),
        gravity: between(120, 240) * scale,
        colour: Math.random() < 0.75 ? colour : pick(PALETTE),
        trail: false,
      });
    }
    // A handful of heavier comets that keep a tail and fall further.
    for (let i = 0; i < 10; i += 1) {
      const angle = between(0, TAU);
      const velocity = speed * between(0.35, 0.8);
      sparks.push({
        x: rocket.x, y: rocket.y,
        vx: Math.cos(angle) * velocity,
        vy: Math.sin(angle) * velocity,
        age: 0,
        life: between(1.4, 2.6),
        size: between(4.2, 7.4) * scale,
        drag: between(0.6, 1.4),
        gravity: between(220, 320) * scale,
        colour,
        trail: true,
      });
    }
  }

  return {
    step(dt, _time, nextW, nextH) {
      if (nextW !== width || nextH !== height) {
        width = nextW; height = nextH;
        scale = Math.max(0.5, Math.min(2.6, Math.min(width, height) / 700));
      }
      countdown -= dt;
      if (countdown <= 0) {
        launch();
        // Overlapping launches: the next rocket leaves before this one bursts.
        countdown = between(gap * 0.55, gap * 1.5);
      }
      for (let i = rockets.length - 1; i >= 0; i -= 1) {
        const rocket = rockets[i] as Rocket;
        rocket.age += dt;
        rocket.vy += 620 * scale * dt;
        rocket.x += rocket.vx * dt;
        rocket.y += rocket.vy * dt;
        // A rocket leaves a thin climbing trail of sparks.
        if (Math.random() < dt * 90) {
          sparks.push({
            x: rocket.x + between(-2, 2) * scale,
            y: rocket.y + between(0, 6) * scale,
            vx: between(-24, 24) * scale,
            vy: between(10, 60) * scale,
            age: 0, life: between(0.2, 0.5),
            size: between(1.1, 2.2) * scale,
            drag: 2.5, gravity: 60 * scale,
            colour: rocket.colour, trail: false,
          });
        }
        if (rocket.y <= rocket.burstY || rocket.vy >= 0) {
          burst(rocket);
          rockets.splice(i, 1);
        }
      }
      for (let i = sparks.length - 1; i >= 0; i -= 1) {
        const spark = sparks[i] as Spark;
        spark.age += dt;
        if (spark.age >= spark.life) { sparks.splice(i, 1); continue; }
        const damp = Math.max(0, 1 - spark.drag * dt);
        spark.vx *= damp;
        spark.vy = spark.vy * damp + spark.gravity * dt;
        spark.x += spark.vx * dt;
        spark.y += spark.vy * dt;
      }
      // A hard ceiling keeps a long show from creeping into the frame budget.
      while (sparks.length > 900) sparks.shift();
    },

    draw(ctx, drawW, drawH, alpha) {
      ctx.save();
      // Additive light: sparks read as glowing, and overlapping ones get brighter
      // instead of flat, the way fireworks actually look.
      ctx.globalCompositeOperation = 'lighter';
      for (const spark of sparks) {
        const fade = 1 - spark.age / spark.life;
        if (fade <= 0.02) continue;
        const size = spark.size * (0.4 + fade * 0.6);
        const [, mid, hot] = spark.colour;
        ctx.globalAlpha = Math.min(1, alpha * (0.35 + fade * 0.65));
        ctx.fillStyle = mid;
        ctx.beginPath();
        ctx.arc(spark.x, spark.y, size * 2.8, 0, TAU);
        ctx.fill();
        ctx.fillStyle = hot;
        ctx.beginPath();
        ctx.arc(spark.x, spark.y, size, 0, TAU);
        ctx.fill();
        if (spark.trail) {
          ctx.strokeStyle = mid;
          ctx.lineWidth = Math.max(1, size * 0.8);
          ctx.beginPath();
          ctx.moveTo(spark.x, spark.y);
          ctx.lineTo(spark.x - spark.vx * 0.045, spark.y - spark.vy * 0.045);
          ctx.stroke();
        }
      }
      for (const rocket of rockets) {
        const [, mid, hot] = rocket.colour;
        ctx.globalAlpha = Math.min(1, alpha);
        ctx.strokeStyle = mid;
        ctx.lineWidth = Math.max(1.4, 2.6 * scale);
        ctx.beginPath();
        ctx.moveTo(rocket.x, rocket.y);
        ctx.lineTo(rocket.x - rocket.vx * 0.03, rocket.y - rocket.vy * 0.03);
        ctx.stroke();
        ctx.fillStyle = hot;
        ctx.beginPath();
        ctx.arc(rocket.x, rocket.y, 2.2 * scale, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
      void drawW; void drawH;
    },
  };
}
