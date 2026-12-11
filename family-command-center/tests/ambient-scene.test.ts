import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ambientSceneYielded,
  claimAmbientScene,
  onAmbientSceneYield,
} from '../web/src/lib/ambient-scene.js';

test('a local ambient scene yields the global layer until it releases', () => {
  const seen: boolean[] = [];
  const stop = onAmbientSceneYield((yielded) => seen.push(yielded));
  assert.deepEqual(seen, [false], 'a late subscriber learns the current state');
  assert.equal(ambientSceneYielded(), false);

  const release = claimAmbientScene('kiosk-weather-a');
  assert.equal(ambientSceneYielded(), true);
  assert.deepEqual(seen, [false, true]);

  const releaseSecond = claimAmbientScene('kiosk-weather-b');
  assert.deepEqual(seen, [false, true], 'a second owner does not re-notify');

  release();
  assert.equal(ambientSceneYielded(), true, 'the remaining owner keeps the layer yielded');
  assert.deepEqual(seen, [false, true]);

  releaseSecond();
  assert.equal(ambientSceneYielded(), false);
  assert.deepEqual(seen, [false, true, false]);
  stop();
});

test('releasing the same claim twice is safe', () => {
  const release = claimAmbientScene('duplicate-release');
  release();
  release();
  assert.equal(ambientSceneYielded(), false);
});

test('a remounted scene re-claims cleanly after its first cleanup', () => {
  const first = claimAmbientScene('remount');
  first();
  assert.equal(ambientSceneYielded(), false);
  const second = claimAmbientScene('remount');
  assert.equal(ambientSceneYielded(), true);
  second();
  assert.equal(ambientSceneYielded(), false);
});
