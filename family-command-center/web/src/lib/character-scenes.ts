/**
 * Character scenes for the cartoon-only v3 art.
 *
 * The v3 package ships flat illustrations, not rigs: `santa_nine_reindeer.png`
 * is one picture of the whole team, the spider is one drawing with its web. So
 * the movement these scenes add is motion of the *scene* plus lighting that
 * reads as life:
 *
 * - the witch glides the full width once per showing — a slow fifteen-second
 *   pass at the default duration — facing the way she flies, with a float and a
 *   slight nose tilt; her hair, cape and bristles move in her frames
 * - Santa's team crosses the top of the screen once per showing, in either
 *   direction, mirrored when he flies right to left so Rudolph's nose leads and
 *   the sleigh is last to leave; the reindeer's legs and harness move in its
 *   frames, the team never trots, and it never bounces as one rigid plate
 * - the spider hangs from its painted web, which is pinned to the top edge of
 *   the canvas, and steps through its 24-frame loop; the silk between web and
 *   body is drawn in the artwork's own thread column, and the picture never
 *   travels down with the spider
 * - the pumpkin sits completely still; the light in it is painted into the art
 * - the elves, the turkey and the pilgrims step through their own 24-frame
 *   loops, so the legs and head move in the drawing itself; the spider's legs
 *   and the witch's hair, cape and bristles move in their frames too, with the
 *   glide kept around the witch
 * - the cornucopia stays put while leaves pass it
 * - the lights strand never moves; each painted bulb dims and brightens in
 *   place on its own phase
 *
 * The v4 art package does ship real 24-frame loops for six of these scenes —
 * elves, pilgrims, turkey, spider, witch and Santa — unpacked to
 * `public/effects/cartoon/frames/`. Where one is wired (`FRAMED` below) the
 * scene draws those frames and drops the whole-picture squash, because the
 * drawing already carries the movement. The rest still move as one picture, and
 * nothing here pretends a still has articulated limbs.
 */
import { CARTOON_SCENES, drawScene, sceneImage, sceneReady, type CartoonScene } from './cartoon-art.js';
import { SPRITES, spriteFor, spriteReady } from './particles.js';
import { FRAMED_SCENES } from '../../../shared/framed-scenes.js';
import { drawSceneFrame, frameIndexAt, frameSet, prefetchFrames } from './scene-frames.js';

const TAU = Math.PI * 2;
const between = (min: number, max: number) => min + Math.random() * (max - min);

/**
 * The length of a showing when the caller does not supply one. It mirrors
 * DEFAULT_EFFECTS.durationSeconds in `shared/display-visuals.ts`; the dashboard
 * and the preview both pass their own length, so this is a direct-call fallback.
 */
const DEFAULT_SHOWING_SECONDS = 15;

export interface CharacterSceneOptions {
  size: number;
  /** Length of the showing in seconds; a witch showing is one full crossing. */
  durationSeconds?: number;
}

export interface CharacterScene {
  /** `dt` is seconds, like the particle and weather scenes take. */
  step(dt: number, time: number): void;
  draw(ctx: CanvasRenderingContext2D, w: number, h: number, alpha: number): void;
}

/* ------------------------- bulb positions from the art -------------------- */

interface LightBulb { x: number; y: number; phase: number; rate: number; colour: string }

/**
 * The seven bulb centres in `holiday_lights_NEW_CARTOON.png`, normalized to its
 * 712×211 frame, in the strand's red-to-cyan order. They are measured on the
 * painted bodies, so the dim and glow land on the bulbs rather than the halo.
 *
 * Rate (rad/s) and phase are fixed per bulb rather than drawn at random: it is
 * the same decoration every evening, and a fresh draw per showing could put two
 * bulbs back in step. Periods run 3.2–4.6 s, which is the 1.35–1.95 rad/s range.
 */
const LIGHT_BULBS: ReadonlyArray<LightBulb> = [
  { x: 37 / 712, y: 111 / 211, colour: 'rgba(255,90,75,ALPHA)', rate: 1.45, phase: 0.00 },
  { x: 134 / 712, y: 139 / 211, colour: 'rgba(255,185,55,ALPHA)', rate: 1.80, phase: 2.33 },
  { x: 240 / 712, y: 157 / 211, colour: 'rgba(85,215,85,ALPHA)', rate: 1.60, phase: 4.59 },
  { x: 351 / 712, y: 161 / 211, colour: 'rgba(75,145,255,ALPHA)', rate: 1.95, phase: 1.19 },
  { x: 462 / 712, y: 157 / 211, colour: 'rgba(180,90,255,ALPHA)', rate: 1.35, phase: 3.52 },
  { x: 574 / 712, y: 134 / 211, colour: 'rgba(255,85,190,ALPHA)', rate: 1.70, phase: 5.53 },
  { x: 676 / 712, y: 100 / 211, colour: 'rgba(75,225,245,ALPHA)', rate: 1.55, phase: 2.64 },
];

/* --------------------------------- scenes -------------------------------- */

/**
 * The shared branch in `draw` keeps the placement, height and fade the scene
 * already had, so switching a scene on changes the picture, not the staging.
 * The spider's descent, the witch's glide and Santa's fly-by are carried beside
 * their frames; the rest use the centred default. The list itself lives in
 * `framed-scenes.ts`, where the build and the player read it too.
 */
const FRAMED: ReadonlySet<CartoonScene> = new Set<CartoonScene>(FRAMED_SCENES);

/* --------------------------- where the chrome is -------------------------- */

interface ChromeBand { top: number; bottom: number; bodyTop: number; bodyBottom: number }

/**
 * The dashboard's chrome, as fractions of the canvas height: the underside of its
 * header, the top of its first row of cards, and the band the spider's body may
 * occupy. The shells differ for real — the browser dashboard has a 70px header,
 * TV mode (`?tv=1`) an 88px one plus a hint strip that is always on screen, and
 * the kiosk display its own header over a full-bleed stage — so a pinned scene
 * asks the page where those edges are instead of assuming one layout, and
 * re-asks at most once a second, so the answer costs one layout read per second
 * rather than one per frame.
 */
const BROWSER_BAND: ChromeBand = { top: 0.065, bottom: 0.214, bodyTop: 0.065, bodyBottom: 0.214 };
let bandCache: { at: number; w: number; h: number; band: ChromeBand } | null = null;

function chromeBand(w: number, h: number, now: number): ChromeBand {
  if (typeof document === 'undefined' || !h) return BROWSER_BAND;
  if (bandCache && bandCache.w === w && bandCache.h === h && now - bandCache.at < 1) return bandCache.band;
  const box = (selector: string) => {
    const el = document.querySelector(selector);
    const rect = el ? el.getBoundingClientRect() : null;
    return rect && rect.height > 0 ? rect : null;
  };
  const header = box('.app-header') ?? box('.kiosk-header');
  const grid = box('.dashboard-grid') ?? box('.kiosk-stage') ?? box('.app-main .panel');
  if (!header) return BROWSER_BAND;
  const top = header.bottom;
  const bottom = grid && grid.top > top + 4 ? grid.top : h * BROWSER_BAND.bottom;
  // The TV shell puts a hint strip and a row of stat cards in the space under
  // its header, so the body goes below the strip and above the cards rather
  // than across either of them. The browser and kiosk shells have no strip, and
  // their band under the header is where the scene has always hung; taking the
  // stat row there too would leave the spider too small to see.
  const hint = box('.tv-hint');
  const stats = hint ? box('.stat-row') : null;
  const band: ChromeBand = {
    top: top / h,
    bottom: bottom / h,
    bodyTop: (hint && hint.bottom > top ? hint.bottom : top) / h,
    bodyBottom: (stats && stats.top < bottom ? stats.top : bottom) / h,
  };
  bandCache = { at: now, w, h, band };
  return band;
}

/* ---------------------------- web and silk -------------------------------- */

/**
 * The drawing split at the top of the silk, source row 200: above it the web,
 * below it the body. The shipped still and all 24 frames are 306×437 and only the
 * thread crosses the split (x 155–162), so the two pieces join without a seam.
 * The silk between them is drawn in that same column, which is what keeps the
 * thread in line with the artwork rather than at the canvas centre.
 */
const SPIDER_WEB_CROP = { x: 0, y: 0, w: 306, h: 200 } as const;
const SPIDER_BODY_CROP = { x: 0, y: 200, w: 306, h: 237 } as const;
const SILK_COLUMN = 158.5 / 306; // thread centre, as a fraction of the art width
const SILK_WIDTH = 8 / 306; // the painted thread's width, as a fraction
const SILK_COLOUR = 'rgba(188,192,232,0.95)';

export function createCharacterScene(effect: CartoonScene, opts: CharacterSceneOptions): CharacterScene {
  const art = CARTOON_SCENES[effect];
  const sizeScale = Math.max(0.6, Math.min(1.6, opts.size / 64));
  const showingSeconds = Math.max(1, opts.durationSeconds ?? DEFAULT_SHOWING_SECONDS);
  const x1 = between(0, TAU), x2 = between(0, TAU);
  const y1 = between(0, TAU), y2 = between(0, TAU);
  // The approved witch faces right, and Santa's drawing leads with Rudolph on its
  // right. One draw per showing picks the pass direction, and the mirror is
  // derived from it, so a picture can only ever be mirrored while it travels
  // right to left — which is what keeps Rudolph's nose in front either way.
  const witchDirection: -1 | 1 = effect === 'witch' && Math.random() < 0.5 ? -1 : 1;
  const santaDirection: -1 | 1 = effect === 'santa' && Math.random() < 0.5 ? -1 : 1;
  const flip = effect === 'santa' ? santaDirection === -1 : witchDirection === -1;
  // A witch or Santa showing is exactly one crossing: the travel period is the
  // showing's own length, so neither a longer duration nor a faster speed can
  // wrap them onto a second pass. There is no density input here at all; density
  // belongs to the particle fields, so it cannot shorten a crossing either.
  const crossing = effect === 'witch' || effect === 'santa';
  const travelPeriod = crossing ? showingSeconds : between(26, 42);
  // A crossing starts fully off its entry edge and reaches the far edge as the
  // showing ends, so the fade-in covers the arrival and no wrap lands while the
  // picture is up. The other scenes keep a full random phase because their
  // placement does not depend on it.
  let phase = crossing ? 0 : between(0, 1);
  // A couple of leaves drifting past the cornucopia, so the still-life has air.
  const leaves = effect === 'harvest'
    ? Array.from({ length: 4 }, () => ({
      src: SPRITES.leaves[Math.floor(Math.random() * SPRITES.leaves.length)]!,
      y: between(0, 1), speed: between(0.02, 0.06), xs: between(-0.4, 0.4), rot: between(0, TAU), spin: between(-1, 1),
    }))
    : [];
  // The lights scene dims and glows its own art. Keep that on a private layer:
  // source-atop on the effects canvas would also darken weather or another
  // seasonal scene underneath the bulbs.
  const lightLayer = effect === 'lights' && typeof document !== 'undefined' ? document.createElement('canvas') : null;
  const lightCtx = lightLayer?.getContext('2d') ?? null;
  // Frame playback runs on the scene's own clock, so a hidden or paused
  // renderer resumes where it stopped instead of jumping to a wall-clock frame.
  let clock = 0;
  if (FRAMED.has(effect)) prefetchFrames(effect);

  /** Height the art occupies, as a fraction of the canvas height. */
  const share = effect === 'santa' ? 0.30
    : effect === 'lights' ? 0.10
      : effect === 'pumpkins' ? 0.52
        : 0.46;

  return {
    step(dt, time) {
      // The renderer hands every scene its delta in seconds. Dividing it by
      // 1000 here left the witch's glide, Santa's fly-by and every frame loop
      // almost still, while the float and tilt (which read the wall clock) kept
      // moving. The spider's descent reads the wall clock, so it was not part
      // of that bug.
      const seconds = Math.max(0, dt);
      clock += seconds;
      phase = (phase + seconds / travelPeriod) % 1;
      // Leaves keep their speed per second rather than per drawn frame: a 30 Hz
      // display and a 120 Hz display now fall at the same pace.
      for (const leaf of leaves) {
        leaf.y += leaf.speed * 0.6 * seconds;
        leaf.rot += leaf.spin * seconds;
        if (leaf.y > 1.05) { leaf.y = -0.1; leaf.xs = between(-0.4, 0.4); }
      }
      void time;
    },

    draw(ctx, w, h, alpha) {
      if (alpha <= 0.004) return;
      // A framed scene can draw before its still has decoded; the still only
      // matters as the fallback picture.
      const framed = FRAMED.has(effect) && frameSet(effect) !== null;
      if (!framed && !sceneReady(effect)) return;
      const t = performance.now() / 1000;
      const height = Math.min(h * share * sizeScale, (w * share * sizeScale * art.w) / art.h);

      // Where the centred framed scenes sit. The shared fallback below uses the
      // same point, so a still and a sequence never sit in two different places.
      const centred = { x: w * 0.5 + Math.sin(t * 0.35 + x1) * w * 0.02, y: h * 0.54 };
      if (FRAMED.has(effect)) {
        if (effect === 'spiders') {
          // The web is pinned to the very top of the canvas and the spider hangs
          // from it on the silk the artist drew; the composition never travels.
          // What moves is what the drawing moves — the legs — inside a picture
          // that holds still.
          //
          // The body takes the lower part of the band the current shell leaves
          // clear: under the header, above the first row of cards, and in TV mode
          // below the hint strip and above the stat cards. Everything above the
          // body is web and silk, so a long thread is how a small shell buys a
          // body that fits — the web stays anchored at the top edge instead of
          // being cut off mid-strand.
          const band = chromeBand(w, h, t);
          const pad = 6;
          const silkMin = 10;
          const webPerBody = 200 / 237;
          const bodyBottom = band.bodyBottom * h - pad;
          const bodyTopLimit = band.bodyTop * h + pad;
          const fills = (bodyBottom - silkMin) / (1 + webPerBody);
          let bodyHeight: number;
          let bodyTop: number;
          if (webPerBody * fills + silkMin >= bodyTopLimit) {
            bodyHeight = fills;
            bodyTop = webPerBody * fills + silkMin;
          } else {
            bodyTop = bodyTopLimit;
            bodyHeight = bodyBottom - bodyTop;
          }
          bodyHeight = Math.min(bodyHeight, h * 0.14, (w * 0.9 * SPIDER_BODY_CROP.w) / SPIDER_BODY_CROP.h);
          // A shell with no room at all (the kiosk stage starts 18px under its
          // header) keeps a body that is still readable rather than a sliver.
          if (bodyHeight < h * 0.06) {
            bodyHeight = h * 0.06;
            bodyTop = Math.max(bodyTopLimit, Math.min(bodyTop, h - pad - bodyHeight));
          }

          const x = w * 0.5;
          const bodyWidth = bodyHeight * (SPIDER_BODY_CROP.w / SPIDER_BODY_CROP.h);
          const webHeight = bodyWidth * (SPIDER_WEB_CROP.h / SPIDER_WEB_CROP.w);
          const webOptions = { x, y: webHeight / 2, height: webHeight, alpha, crop: SPIDER_WEB_CROP };
          const bodyOptions = { x, y: bodyTop + bodyHeight / 2, height: bodyHeight, alpha, crop: SPIDER_BODY_CROP };
          const frameIndex = frameIndexAt(effect, clock);
          if (!(framed && drawSceneFrame(ctx, effect, frameIndex, webOptions))) drawScene(ctx, effect, webOptions);

          // The thread between web and body, in the artwork's own column and at
          // the painted thread's width, so the two pieces read as one silk.
          const silkWidth = Math.max(1.5, bodyWidth * SILK_WIDTH);
          const silkX = x + bodyWidth * (SILK_COLUMN - 0.5);
          ctx.save();
          ctx.globalAlpha = Math.min(1, alpha);
          ctx.fillStyle = SILK_COLOUR;
          ctx.fillRect(silkX - silkWidth / 2, webHeight - 1, silkWidth, bodyTop - webHeight + 2);
          ctx.restore();

          if (!(framed && drawSceneFrame(ctx, effect, frameIndex, bodyOptions))) drawScene(ctx, effect, bodyOptions);
          return;
        }
        if (effect === 'witch') {
          // The frames carry the hair, cape and broom bristles; the glide, float
          // and nose tilt stay here, and she faces the direction she is flying.
          const x = witchDirection === -1
            ? w + height * 0.8 - phase * (w + height * 1.6)
            : -height * 0.8 + phase * (w + height * 1.6);
          const y = h * 0.36 + Math.sin(t * 0.8 + y1) * h * 0.03 + Math.sin(t * 0.31 + y2) * h * 0.015;
          // Mirror the tilt with her, so the nose lifts the same way in both
          // directions instead of flipping the lean with the sprite.
          const rotation = (flip ? -1 : 1) * (Math.sin(t * 0.7 + x2) * 0.045 + 0.02);
          const options = { x, y, height, alpha, rotation, flip };
          if (framed && drawSceneFrame(ctx, effect, frameIndexAt(effect, clock), options)) return;
          drawScene(ctx, effect, options);
          return;
        }
        if (effect === 'santa') {
          // The drawing has the sleigh at its left end and Rudolph at its right,
          // so the mirror is what carries him right to left with Rudolph still
          // in front: his nose comes over the entry edge first and the sleigh is
          // the last thing to leave the far one. The whole team is wider than
          // the canvas, so the run is measured in its own width — a margin in
          // heights would leave the sleigh already on screen at the start.
          const teamWidth = height * (art.w / art.h);
          const x = santaDirection === 1
            ? -teamWidth / 2 + phase * (w + teamWidth)
            : w + teamWidth / 2 - phase * (w + teamWidth);
          // The team holds one altitude for the whole crossing; the frames carry
          // the only vertical movement that belongs to the reindeer. The pitch
          // is mirrored with the picture, so the nose lifts the same way both
          // ways round.
          const y = h * 0.28;
          const options = { x, y, height, alpha, flip, rotation: (flip ? -1 : 1) * Math.sin(t * 0.32 + x1) * 0.012 };
          if (framed && drawSceneFrame(ctx, effect, frameIndexAt(effect, clock), options)) return;
          drawScene(ctx, effect, options);
          return;
        }
        if (framed && drawSceneFrame(ctx, effect, frameIndexAt(effect, clock), { ...centred, height, alpha })) return;
        // Frames still decoding: draw the still at the frames' spot and staging,
        // so the picture does not jump when the first frame lands.
        drawScene(ctx, effect, { ...centred, height, alpha });
        return;
      }

      switch (effect) {
        // A carved pumpkin is a still life, so it falls through to the still
        // default below: no bob, no breath, and no glow over the whole picture
        // (without a mask for the carved openings that reads as radioactive).
        case 'harvest': {
          // The basket is a still life and stays put; the four leaves are the
          // movement, each already on its own path and timing.
          drawScene(ctx, 'harvest', { x: w * 0.5, y: h * 0.52, height, alpha });
          for (const leaf of leaves) {
            if (!spriteReady(leaf.src)) continue;
            const img = spriteFor(leaf.src);
            const lh = h * 0.05;
            const lw = lh * (img.naturalWidth / Math.max(1, img.naturalHeight));
            ctx.save();
            ctx.globalAlpha = Math.min(1, alpha * 0.8);
            ctx.translate(w * (0.5 + leaf.xs) + Math.sin(t * 0.6 + leaf.rot) * 20, leaf.y * h);
            ctx.rotate(leaf.rot);
            ctx.scale(Math.cos(leaf.rot * 1.7), 1);
            ctx.drawImage(img, -lw / 2, -lh / 2, lw, lh);
            ctx.restore();
          }
          break;
        }
        case 'lights': {
          // The wire is fixed: it is drawn once in place and never bobs. It hangs
          // as a small garland in the open band right of the dashboard greeting,
          // under the header, so neither the title nor the cards sit behind it.
          const width = Math.min(w * 0.94, height * 3.4);
          const artHeight = (width * art.h) / art.w;
          const centre = w * 0.68;
          const y = h * 0.10 + artHeight / 2;
          if (lightLayer && lightCtx) {
            const artW = Math.max(1, Math.round(width));
            const artH = Math.max(1, Math.round(artHeight));
            // The outer bulbs sit near the art edge; pad the private layer by
            // the largest glow radius so their halos are not cut off.
            const pad = Math.ceil(artH * (44 / 211)) + 2;
            const lw = artW + pad * 2;
            const lh = artH + pad * 2;
            if (lightLayer.width !== lw || lightLayer.height !== lh) {
              lightLayer.width = lw;
              lightLayer.height = lh;
            }
            // Each bulb falls to 45% and rises to full on a smooth cosine. The
            // old max(0, sin)² curve sat at zero for half of every cycle, which
            // reads as chasing novelty lights rather than a warm strand.
            const frames = LIGHT_BULBS.map((bulb) => {
              const wave = 0.5 - 0.5 * Math.cos(t * bulb.rate + bulb.phase);
              return {
                pulse: 0.45 + 0.55 * wave,
                x: pad + bulb.x * artW,
                y: pad + bulb.y * artH,
                colour: bulb.colour,
              };
            });
            lightCtx.clearRect(0, 0, lw, lh);
            lightCtx.drawImage(sceneImage('lights'), pad, pad, artW, artH);
            // Dim the painted bulb, then lay the additive glow over it. The shade
            // stays inside the bulb body and never goes near-black: a stronger
            // or wider disc turns the white highlight and rim grey and reads as
            // a dirty halo around every bulb instead of a bulb going dim.
            lightCtx.save();
            lightCtx.globalCompositeOperation = 'source-atop';
            for (const bulb of frames) {
              const dim = 0.34 * (1 - bulb.pulse);
              if (dim <= 0.01) continue;
              const radius = artH * (44 / 211);
              const radial = lightCtx.createRadialGradient(bulb.x, bulb.y, 0, bulb.x, bulb.y, radius);
              radial.addColorStop(0, `rgba(18,15,14,${dim})`);
              radial.addColorStop(0.62, `rgba(18,15,14,${dim * 0.7})`);
              radial.addColorStop(1, 'rgba(18,15,14,0)');
              lightCtx.fillStyle = radial;
              lightCtx.beginPath();
              lightCtx.arc(bulb.x, bulb.y, radius, 0, TAU);
              lightCtx.fill();
            }
            lightCtx.restore();
            lightCtx.save();
            lightCtx.globalCompositeOperation = 'lighter';
            for (const bulb of frames) {
              // 18–30 px at the art's own height, and a restrained additive alpha:
              // brightness is never used directly as glow opacity, or seven bulbs
              // become one pool of light.
              const radius = artH * ((18 + bulb.pulse * 12) / 211);
              const radial = lightCtx.createRadialGradient(bulb.x, bulb.y, 0, bulb.x, bulb.y, radius);
              radial.addColorStop(0, bulb.colour.replace('ALPHA', String(0.06 + bulb.pulse * 0.34)));
              radial.addColorStop(1, bulb.colour.replace('ALPHA', '0'));
              lightCtx.fillStyle = radial;
              lightCtx.beginPath();
              lightCtx.arc(bulb.x, bulb.y, radius, 0, TAU);
              lightCtx.fill();
            }
            lightCtx.restore();
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.drawImage(lightLayer, centre - artW / 2 - pad, y - artH / 2 - pad);
            ctx.restore();
          } else {
            // No offscreen canvas (or no DOM): show the art unlit rather than
            // mutating a shared canvas with a composite the scene does not own.
            drawScene(ctx, 'lights', { x: centre, y, height: artHeight, alpha });
          }
          break;
        }
        default:
          drawScene(ctx, effect, { x: w * 0.5, y: h * 0.52, height, alpha });
          break;
      }
    },
  };
}
