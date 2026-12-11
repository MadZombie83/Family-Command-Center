import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { JSDOM } from 'jsdom';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { TvPairingPage } from '../web/src/pages/TvPairing.js';

let dom: JSDOM;

beforeEach(() => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/?tv=1' });
  const globals = globalThis as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries({
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
  })) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  for (const key of [
    'HTMLElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MutationObserver',
    'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame',
  ]) {
    globals[key] = (dom.window as unknown as Record<string, unknown>)[key];
  }
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  cleanup();
  dom.window.close();
  const globals = globalThis as unknown as Record<string, unknown>;
  for (const key of [
    'window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event',
    'KeyboardEvent', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame',
    'cancelAnimationFrame', 'IS_REACT_ACT_ENVIRONMENT',
  ]) {
    delete globals[key];
  }
});

test('a TV can sign in with a PIN instead of phone approval', () => {
  let asked = 0;
  const view = render(createElement(TvPairingPage, { onPin: () => { asked += 1; } }));
  // Phone approval stays the first choice, and the PIN keypad is one press away.
  assert.equal(view.getByRole('link', { name: /qr code/i }).getAttribute('href'), '/tv-connect');
  fireEvent.click(view.getByRole('button', { name: /enter a pin/i }));
  assert.equal(asked, 1);
});
