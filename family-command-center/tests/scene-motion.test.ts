import test from 'node:test';
import assert from 'node:assert/strict';

/**
 * A character scene is paced by its showing: the witch crosses once, whatever
 * the showing's duration or speed, and density is not part of a character scene
 * at all. The effects canvas hands scenes their delta in seconds; a stray /1000
 * here used to leave the glide, Santa's fly-by and every frame loop almost
 * frozen.
 *
 * These tests draw the real scenes onto a recording context. The newest
 * translate is where the frame lands, and the recorded image source proves the
 * frame set rather than the still was drawn. The module is imported by a
 * computed path because it is browser code and this file is also typechecked by
 * the server's Node-only tsconfig.
 */
class FakeImage {
  complete = true;
  decoding = '';
  private source = '';
  set src(value: string) { this.source = value; }
  get src() { return this.source; }
  get naturalWidth() { return this.source.includes('/santa/') ? 1250 : 542; }
  get naturalHeight() { return this.source.includes('/santa/') ? 279 : 446; }
}
(globalThis as { Image?: unknown }).Image = FakeImage;

interface DrawCall { x: number; y: number; src: string }
interface FrameContext {
  globalAlpha: number;
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  scale(x: number, y: number): void;
  drawImage(image: unknown, dx: number, dy: number, dw: number, dh: number): void;
}
interface SceneLike {
  step(dt: number, time: number): void;
  draw(ctx: FrameContext, w: number, h: number, alpha: number): void;
}
interface CharacterSceneModule {
  createCharacterScene(effect: string, opts: { size: number; durationSeconds?: number }): SceneLike;
}
interface RendererLike {
  add(effect: string, durationSeconds: number, opts: { size: number; density: number; opacity: number }): void;
  frame(dt: number, now: number): void;
  dispose(): void;
}
interface RendererModule {
  createRenderer(canvas: unknown): RendererLike;
}

const MODULE = '../web/src/lib/character-scenes.js';
const RENDERER = '../web/src/lib/display-effects-canvas.js';
const W = 1920;
const H = 1080;
// The witch's frame is 542×446, drawn at her 0.46 share of the canvas height.
const WITCH_HALF_WIDTH = (H * 0.46 * (542 / 446)) / 2;

function recordingContext(calls: DrawCall[]): FrameContext {
  return {
    globalAlpha: 1,
    save() {},
    restore() {},
    translate(x: number, y: number) { calls.push({ x, y, src: '' }); },
    rotate() {},
    scale() {},
    drawImage(image: unknown) {
      const call = calls[calls.length - 1];
      if (call) call.src = (image as { src?: string }).src ?? '';
    },
  };
}

/** The renderer asks the context for effects paths and gradients we do not use. */
function stubContext(calls: DrawCall[]): FrameContext {
  const target = recordingContext(calls) as unknown as Record<PropertyKey, unknown>;
  return new Proxy(target, {
    get(object, property) {
      const value = Reflect.get(object, property);
      return value === undefined ? () => undefined : value;
    },
  }) as unknown as FrameContext;
}

/** Draw one scene at a point in its showing, with direction/phase pinned. */
async function drawAt(effect: string, showingSeconds: number, elapsedSeconds: number, random: number): Promise<DrawCall> {
  const { createCharacterScene } = await import(MODULE) as CharacterSceneModule;
  const original = Math.random;
  Math.random = () => random;
  try {
    const calls: DrawCall[] = [];
    const scene = createCharacterScene(effect, { size: 64, durationSeconds: showingSeconds });
    const steps = Math.round(elapsedSeconds * 60);
    for (let step = 0; step < steps; step += 1) scene.step(1 / 60, (step * 1000) / 60);
    scene.draw(recordingContext(calls), W, H, 1);
    assert.ok(calls.length > 0, `${effect} should be drawn`);
    return calls[calls.length - 1]!;
  } finally {
    Math.random = original;
  }
}

test('a witch showing is one crossing, in either direction', async () => {
  for (const random of [0.2, 0.8]) {
    const start = await drawAt('witch', 15, 0, random);
    const middle = await drawAt('witch', 15, 7.5, random);
    const end = await drawAt('witch', 15, 14.9, random);
    assert.ok(Math.abs(middle.x - W / 2) < 60, `halfway should be near the centre, got ${middle.x}px`);
    if (start.x > W) {
      assert.ok(start.x - WITCH_HALF_WIDTH > W, `phase 0 should be beyond the right edge, got ${start.x}px`);
      assert.ok(end.x + WITCH_HALF_WIDTH < 0, `she should leave past the left edge, got ${end.x}px`);
    } else {
      assert.ok(start.x + WITCH_HALF_WIDTH < 0, `phase 0 should be beyond the left edge, got ${start.x}px`);
      assert.ok(end.x - WITCH_HALF_WIDTH > W, `she should leave past the right edge, got ${end.x}px`);
    }
    assert.match(start.src, /\/frames\/witch\//, 'her frames should be drawn, not the still');
  }
});

test('a longer showing is one slower crossing, not a second one', async () => {
  const quick = await drawAt('witch', 15, 7.5, 0.2);
  const slow = await drawAt('witch', 30, 7.5, 0.2);
  assert.ok(slow.x > quick.x + 400, `15s at 7.5s was ${quick.x}px, 30s at 7.5s ${slow.x}px`);
  const end = await drawAt('witch', 30, 29.9, 0.2);
  assert.ok(end.x + WITCH_HALF_WIDTH < 0, `the 30s pass should finish, not wrap: ${end.x}px`);
});

// Santa's art is 1366×305 (its frames 1250×279), drawn at his 0.30 share.
const SANTA_HALF_WIDTH = (H * 0.30 * (1250 / 279)) / 2;

test('a Santa showing is one crossing, Rudolph first in either direction', async () => {
  // Math.random is pinned, so 0.2 and 0.8 pick the two directions.
  for (const random of [0.2, 0.8]) {
    const start = await drawAt('santa', 15, 0, random);
    const middle = await drawAt('santa', 15, 7.5, random);
    const leaving = await drawAt('santa', 15, 14.9, random);
    assert.ok(Math.abs(middle.x - W / 2) < 60, `halfway should be near the centre, got ${middle.x}px`);
    if (start.x > W / 2) {
      assert.ok(start.x - SANTA_HALF_WIDTH >= W - 0.5, `phase 0 should be off the right edge, got ${start.x}px`);
      assert.ok(leaving.x + SANTA_HALF_WIDTH < 140, `the sleigh should be leaving past the left edge, got ${leaving.x}px`);
    } else {
      assert.ok(start.x + SANTA_HALF_WIDTH <= 0.5, `phase 0 should be off the left edge, got ${start.x}px`);
      assert.ok(leaving.x - SANTA_HALF_WIDTH > W - 140, `the sleigh should be leaving past the right edge, got ${leaving.x}px`);
    }
    assert.match(start.src, /\/frames\/santa\//, 'his frames should be drawn, not the still');
  }
});

test('a longer Santa showing is one slower crossing, not a second one', async () => {
  const quick = await drawAt('santa', 15, 7.5, 0.8);
  const slow = await drawAt('santa', 30, 7.5, 0.8);
  assert.ok(Math.abs(quick.x - W / 2) < 60, `15s at 7.5s should be mid-crossing, got ${quick.x}px`);
  assert.ok(Math.abs(slow.x - W / 2) > 400, `30s at 7.5s should still be a quarter in, got ${slow.x}px`);
  const end = await drawAt('santa', 30, 29.9, 0.8);
  assert.ok(end.x - SANTA_HALF_WIDTH > W - 140, `the 30s pass should finish, not wrap: ${end.x}px`);
});

/** Drive the real renderer's add()/frame() seam with a stub canvas. */
async function rendererX(showingSeconds: number, elapsedSeconds: number): Promise<number> {
  (globalThis as { window?: unknown }).window = {
    devicePixelRatio: 1,
    addEventListener() {},
    removeEventListener() {},
  };
  const { createRenderer } = await import(RENDERER) as RendererModule;
  const calls: DrawCall[] = [];
  const context = stubContext(calls);
  const canvas = {
    clientWidth: W, clientHeight: H, width: 0, height: 0,
    getContext: () => context,
  };
  const renderer = createRenderer(canvas);
  const before = performance.now();
  const original = Math.random;
  Math.random = () => 0.2;
  try {
    renderer.add('witch', showingSeconds, { size: 64, density: 1, opacity: 1 });
  } finally {
    Math.random = original;
  }
  // Reading the clock before add() makes the sampled age a hair younger than
  // the requested one, never older, so the fade-out envelope cannot expire first.
  renderer.frame(elapsedSeconds, before + elapsedSeconds * 1000);
  renderer.dispose();
  assert.ok(calls.length > 0, 'the renderer should draw the witch');
  return calls[calls.length - 1]!.x;
}

/** Draw the harvest scene every frame at a given rate, then return leaf Ys. */
async function harvestLeafYs(fps: number, seconds: number): Promise<number[]> {
  const { createCharacterScene } = await import(MODULE) as CharacterSceneModule;
  const original = Math.random;
  Math.random = () => 0.2;
  try {
    const scene = createCharacterScene('harvest', { size: 64, durationSeconds: 15 });
    const calls: DrawCall[] = [];
    const steps = Math.round(fps * seconds);
    for (let step = 0; step < steps; step += 1) {
      calls.length = 0;
      scene.step(1 / fps, (step * 1000) / fps);
      scene.draw(recordingContext(calls), W, H, 1);
    }
    // The cornucopia is the first translate; the four leaves follow it.
    return calls.slice(-4).map((call) => call.y);
  } finally {
    Math.random = original;
  }
}

// The renderer caps a frame delta at 50 ms, so below ~20 fps its shared scene
// clock deliberately slows down to avoid jumps. These are the common display
// rates the leaf change is about.
test('harvest leaves fall at the same speed at 30, 60 and 120 Hz', async () => {
  const start = await harvestLeafYs(60, 1 / 60);
  const at60 = await harvestLeafYs(60, 2);
  const at30 = await harvestLeafYs(30, 2);
  const at120 = await harvestLeafYs(120, 2);
  assert.equal(at60.length, 4, 'all four leaves should be drawn');
  for (let leaf = 0; leaf < at60.length; leaf += 1) {
    // Without this baseline a frozen leaf would pass the equality checks below.
    assert.ok(at60[leaf]! - start[leaf]! > 20,
      `leaf ${leaf} should fall: ${start[leaf]}px to ${at60[leaf]}px in 2s`);
    assert.ok(Math.abs(at60[leaf]! - at30[leaf]!) < 0.5,
      `leaf ${leaf}: 60 Hz ${at60[leaf]}px vs 30 Hz ${at30[leaf]}px`);
    assert.ok(Math.abs(at60[leaf]! - at120[leaf]!) < 0.5,
      `leaf ${leaf}: 60 Hz ${at60[leaf]}px vs 120 Hz ${at120[leaf]}px`);
  }
});

test('the renderer paces the witch on the showing it was given', async () => {
  const quarter = await rendererX(6, 1.5);
  const ending = await rendererX(6, 5.8);
  const slowQuarter = await rendererX(30, 7.5);
  assert.ok(quarter > W * 0.7, `a 6s showing at 1.5s should be a quarter across, got ${quarter}px`);
  assert.ok(ending < 0, `a 6s showing should finish by 5.8s, got ${ending}px`);
  assert.ok(slowQuarter > W * 0.7, `a 30s showing at 7.5s should still be a quarter across, got ${slowQuarter}px`);
  assert.ok(Math.abs(slowQuarter - quarter) < 40, `the 30s quarter (${slowQuarter}px) should match the 6s quarter (${quarter}px)`);
});
