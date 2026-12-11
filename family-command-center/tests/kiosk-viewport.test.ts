import test from 'node:test';
import assert from 'node:assert/strict';
import { kioskCanvasScale } from '../shared/kiosk-viewport.js';

test('the kiosk canvas keeps a 16:9 picture on television resolutions', () => {
  assert.equal(kioskCanvasScale(1920, 1080), 1);
  const sevenTwenty = kioskCanvasScale(1280, 720);
  assert.ok(sevenTwenty !== null && Math.abs(sevenTwenty - 2 / 3) < 0.0001, '720p scales the 1080p canvas instead of cropping it');
  const laptop = kioskCanvasScale(1366, 768);
  assert.ok(laptop !== null && Math.abs(laptop - 768 / 1080) < 0.0001);
  const wide = kioskCanvasScale(2560, 1080);
  assert.equal(wide, 1, 'an ultrawide display keeps the full 1080p height and letterboxes');
  const threeTwo = kioskCanvasScale(1280, 800);
  assert.ok(threeTwo !== null && Math.abs(threeTwo - 2 / 3) < 0.0001, 'a taller window scales by width and letterboxes');
});

test('portrait, small, and preview layouts keep their responsive size', () => {
  assert.equal(kioskCanvasScale(1080, 1920), null, 'portrait never uses the landscape canvas');
  assert.equal(kioskCanvasScale(1024, 768), null, 'small tablets use the responsive layout');
  assert.equal(kioskCanvasScale(1279, 720), null, 'the canvas starts at 1280px');
  assert.equal(kioskCanvasScale(Number.NaN, 1080), null);
});
