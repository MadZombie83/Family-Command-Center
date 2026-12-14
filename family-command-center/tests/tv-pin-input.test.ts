import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createTvPinKeyHandler,
  tvPinDigit,
  type TvPinKeyEvent,
} from '../web/src/lib/tv-pin.js';
import { normalizeFrameDeviceSettings, normalizeTvInteractionMode, normalizeTvPinInputMode } from '../shared/frame.js';

test('physical number keys map from the key name and both keyCode ranges', () => {
  assert.equal(tvPinDigit({ key: '7' }), '7');
  assert.equal(tvPinDigit({ key: 'Unidentified', keyCode: 52 }), '4');
  assert.equal(tvPinDigit({ key: 'Unidentified', keyCode: 103 }), '7');
  assert.equal(tvPinDigit({ key: 'ArrowUp', keyCode: 38 }), null);
});

test('a physical digit appends once and never needs a focused keypad', () => {
  const seen: string[] = [];
  let prevented = 0;
  const handler = createTvPinKeyHandler({
    mode: 'physical',
    onDigit: (digit) => seen.push(digit),
    isTextEntry: () => false,
    now: () => 1000,
  });
  handler({ key: '1', timeStamp: 1000, preventDefault: () => { prevented += 1; } });
  assert.deepEqual(seen, ['1']);
  assert.equal(prevented, 1);
});

test('the same native and browser event does not enter a digit twice', () => {
  const seen: string[] = [];
  const handler = createTvPinKeyHandler({
    mode: 'hybrid',
    onDigit: (digit) => seen.push(digit),
    isTextEntry: () => false,
  });
  const event = { key: '4', timeStamp: 2000 };
  handler(event);
  handler({ ...event, timeStamp: 2001 });
  assert.deepEqual(seen, ['4']);
  // A real second press after the duplicate window is a second digit.
  handler({ key: '4', timeStamp: 2200 });
  assert.deepEqual(seen, ['4', '4']);
});

test('held keys repeat nothing, and a different digit is accepted at once', () => {
  const seen: string[] = [];
  const handler = createTvPinKeyHandler({
    mode: 'physical',
    onDigit: (digit) => seen.push(digit),
    isTextEntry: () => false,
  });
  handler({ key: '2', timeStamp: 3000 });
  handler({ key: '2', timeStamp: 3001, repeat: true });
  handler({ key: '3', timeStamp: 3002 });
  assert.deepEqual(seen, ['2', '3']);
});

test('keypad mode ignores physical digits completely', () => {
  let calls = 0;
  const handler = createTvPinKeyHandler({
    mode: 'keypad',
    onDigit: () => { calls += 1; },
    isTextEntry: () => false,
  });
  assert.equal(handler({ key: '5', timeStamp: 4000 }), false);
  assert.equal(calls, 0);
});

test('a text field keeps its own typing', () => {
  let calls = 0;
  const handler = createTvPinKeyHandler({
    mode: 'hybrid',
    onDigit: () => { calls += 1; },
    isTextEntry: () => true,
  });
  handler({ key: '5', timeStamp: 5000 });
  assert.equal(calls, 0);
});

test('Backspace and Escape are consumed only when the screen handles them', () => {
  let deletes = 0;
  let closes = 0;
  const handler = createTvPinKeyHandler({
    mode: 'physical',
    onDigit: () => {},
    onBackspace: () => { deletes += 1; },
    onEscape: () => { closes += 1; },
    isTextEntry: () => false,
  });
  handler({ key: 'Backspace', keyCode: 8 });
  handler({ key: 'Escape', keyCode: 27 });
  assert.equal(deletes, 1);
  assert.equal(closes, 1);
});

test('screen interaction and PIN preferences normalize to safe defaults', () => {
  const defaults = normalizeFrameDeviceSettings({ key: 'screen-1' });
  assert.equal(defaults.interactionMode, 'display');
  assert.equal(defaults.pinInput, 'hybrid');

  const chosen = normalizeFrameDeviceSettings({
    key: 'screen-1',
    interactionMode: 'remote',
    pinInput: 'physical',
  });
  assert.equal(chosen.interactionMode, 'remote');
  assert.equal(chosen.pinInput, 'physical');

  assert.equal(normalizeTvInteractionMode('touch'), 'touch');
  assert.equal(normalizeTvInteractionMode('everything'), 'display');
  assert.equal(normalizeTvPinInputMode('keypad'), 'keypad');
  assert.equal(normalizeTvPinInputMode('anything'), 'hybrid');
});
