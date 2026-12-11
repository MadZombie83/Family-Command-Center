import test from 'node:test';
import assert from 'node:assert/strict';
import { ambientWeatherState } from '../web/src/lib/ambient-weather.js';

const reading = { condition: 'snow' as const, phase: 'night' as const, windSpeed: 18 };
const base = { intensity: 'standard' as const, effects: true };

test('a live reading animates when the household switch is on', () => {
  assert.deepEqual(ambientWeatherState(reading, base), {
    condition: 'snow',
    phase: 'night',
    intensity: 'standard',
    windSpeed: 18,
  });
});

test('the weather-animation switch leaves the photograph still', () => {
  assert.equal(ambientWeatherState(reading, { ...base, effects: false }), null);
  assert.equal(ambientWeatherState(null, { ...base, effects: false }), null);
});

test('an official hazard overrides the animation switch and keeps the live condition', () => {
  assert.deepEqual(ambientWeatherState(reading, { ...base, effects: false, hazard: 'flood' }), {
    condition: 'snow',
    phase: 'night',
    intensity: 'standard',
    windSpeed: 18,
    emergency: 'flood',
  });
});

test('a hazard with no reading does not invent routine weather', () => {
  assert.deepEqual(ambientWeatherState(null, { ...base, hazard: 'tornado' }), {
    condition: undefined,
    phase: undefined,
    intensity: 'standard',
    windSpeed: null,
    emergency: 'tornado',
  });
});

test('a device preview wins, unless the whole scene is paused', () => {
  const preview = {
    condition: 'thunder' as const,
    phase: 'dusk' as const,
    intensity: 'full' as const,
    windSpeed: null,
  };
  assert.deepEqual(ambientWeatherState(reading, { ...base, preview }), preview);
  assert.equal(ambientWeatherState(reading, { ...base, preview, paused: true }), null);
});

test('a paused display clears the sky, including a hazard', () => {
  assert.equal(ambientWeatherState(reading, { ...base, paused: true }), null);
  assert.equal(ambientWeatherState(reading, { ...base, hazard: 'wildfire', paused: true }), null);
});
