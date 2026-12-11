import test from 'node:test';
import assert from 'node:assert/strict';

/**
 * A television pays for every particle it draws. These checks hold the budget
 * the weather and ambient pages run on: one frame paints at most 1920 × 1080
 * canvas pixels and a storm keeps a bounded number of drops and flakes.
 *
 * The modules are browser code, so the checks import them by computed path and
 * draw onto a recording context that counts the work one frame asks for.
 */

class FakeImage {
  complete = true;
  decoding = '';
  src = '';
  naturalWidth = 100;
  naturalHeight = 100;
}
(globalThis as { Image?: unknown }).Image = FakeImage;

interface Counts { stroke: number; drawImage: number }

function countingContext(counts: Counts) {
  const gradient = { addColorStop() {} };
  const target: Record<string, unknown> = {
    save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, beginPath() {},
    closePath() {}, moveTo() {}, lineTo() {}, arc() {}, ellipse() {}, rect() {},
    quadraticCurveTo() {}, bezierCurveTo() {}, clip() {}, setTransform() {},
    fill() {}, fillRect() {}, clearRect() {}, putImageData() {},
    stroke() { counts.stroke += 1; },
    drawImage() { counts.drawImage += 1; },
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createPattern: () => null,
    measureText: () => ({ width: 10 }),
  };
  return new Proxy(target, {
    get(object, property) {
      const value = Reflect.get(object, property);
      return value === undefined ? () => undefined : value;
    },
  }) as unknown as CanvasRenderingContext2D;
}

interface WeatherModule {
  createWeatherScene(): {
    set(state: {
      condition: string; phase: string; intensity: string; windSpeed: number | null; emergency?: string | null;
    } | null): void;
    frame(ctx: CanvasRenderingContext2D, w: number, h: number, dt: number, time: number): void;
  };
}

const W = 1920;
const H = 1080;

async function countFrame(condition: string): Promise<Counts> {
  const { createWeatherScene } = await import('../web/src/lib/weather-scene.js') as WeatherModule;
  const scene = createWeatherScene();
  const counts: Counts = { stroke: 0, drawImage: 0 };
  const ctx = countingContext(counts);
  scene.set({ condition, phase: 'day', intensity: 'standard', windSpeed: 10 });
  // One settled frame: every particle exists by now, so this is the cost the
  // display pays for the rest of the showing.
  for (let frame = 0; frame < 3; frame += 1) {
    counts.stroke = 0;
    counts.drawImage = 0;
    scene.frame(ctx, W, H, 1 / 60, frame * 16.7);
  }
  return counts;
}

test('a 1080p rain sky stays inside its stroke budget', async () => {
  const { stroke } = await countFrame('rain');
  assert.ok(stroke > 0, 'rain should draw drops');
  // Each drop is two strokes; the sky caps the count at three times the preview
  // density, which is 390 drops rather than the 780 a 6× ramp asked for.
  assert.ok(stroke <= 800, `one rain frame took ${stroke} strokes`);
});

test('a 1080p snow sky stays inside its sprite budget', async () => {
  const { drawImage } = await countFrame('snow');
  assert.ok(drawImage > 0, 'snow should draw flakes');
  assert.ok(drawImage <= 1000, `one snow frame blitted ${drawImage} sprites`);
});

interface RendererModule {
  createRenderer(canvas: unknown): { dispose(): void };
}

test('the ambient canvas never paints more pixels than 1080p', async () => {
  (globalThis as { window?: unknown }).window = {
    devicePixelRatio: 2,
    addEventListener() {},
    removeEventListener() {},
  };
  const { createRenderer } = await import('../web/src/lib/display-effects-canvas.js') as RendererModule;
  for (const [clientWidth, clientHeight] of [[1920, 1080], [3840, 2160], [1280, 720]]) {
    const counts: Counts = { stroke: 0, drawImage: 0 };
    const canvas = {
      clientWidth, clientHeight, width: 0, height: 0,
      dataset: {} as Record<string, string>,
      getContext: () => countingContext(counts),
    };
    const renderer = createRenderer(canvas);
    const pixels = canvas.width * canvas.height;
    assert.ok(pixels <= 1920 * 1080,
      `${clientWidth}×${clientHeight} at 2× device pixels painted ${canvas.width}×${canvas.height}`);
    assert.ok(pixels > 0, 'the canvas should still have a backing store');
    renderer.dispose();
  }
});
