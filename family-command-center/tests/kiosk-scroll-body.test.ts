import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { JSDOM } from 'jsdom';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { KioskScrollBody } from '../web/src/components/kiosk/KioskScrollBody.js';
import { KioskViewport } from '../web/src/components/kiosk/KioskViewport.js';

let dom: JSDOM;

beforeEach(() => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/?kiosk=1' });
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
  // JSDOM does no layout. A body with 500px of content in a 200px slot is an
  // overflowing panel; the component must expose it as a focusable scroll area.
  Object.defineProperty(dom.window.HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get: () => 500,
  });
  Object.defineProperty(dom.window.HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 200,
  });
});

afterEach(() => {
  cleanup();
  dom.window.close();
  const globals = globalThis as unknown as Record<string, unknown>;
  for (const key of [
    'window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event',
    'KeyboardEvent', 'MutationObserver', 'getComputedStyle',
    'requestAnimationFrame', 'cancelAnimationFrame', 'IS_REACT_ACT_ENVIRONMENT',
  ]) {
    delete globals[key];
  }
});

test('an overflowing kiosk panel is focusable and remote Down scrolls it', async () => {
  render(createElement(KioskScrollBody, { label: 'Appointments', children: 'Long household list' }));
  const body = await waitFor(() => within(document.body).getByRole('group', { name: 'Appointments content' }));
  assert.equal(body.tabIndex, 0);
  body.scrollTop = 0;
  fireEvent.keyDown(body, { key: 'ArrowDown', keyCode: 40 });
  assert.equal(body.scrollTop, 156, 'one remote press moves most of a panel height');
});

test('a panel that fits is not a focus target', async () => {
  Object.defineProperty(dom.window.HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get: () => 120,
  });
  render(createElement(KioskScrollBody, { label: 'Next trip', children: 'One short trip' }));
  const body = await waitFor(() => within(document.body).getByRole('group', { name: 'Next trip content' }));
  assert.equal(body.getAttribute('tabindex'), null);
});

test('remote Up moves back, and edge keys can move focus out', async () => {
  render(createElement(KioskScrollBody, { label: 'Chores', children: 'Long chore list' }));
  const body = await waitFor(() => within(document.body).getByRole('group', { name: 'Chores content' }));
  body.scrollTop = 200;
  fireEvent.keyDown(body, { key: 'ArrowUp', keyCode: 38 });
  assert.equal(body.scrollTop, 44);
  body.scrollTop = 0;
  assert.equal(fireEvent.keyDown(body, { key: 'ArrowUp', keyCode: 38 }), true, 'Up at the top is left for focus movement');
});

test('a landscape television uses one scaled 16:9 canvas', () => {
  Object.defineProperty(dom.window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(dom.window, 'innerHeight', { configurable: true, value: 720 });
  const view = render(createElement(KioskViewport, { children: 'Kiosk' }));
  const root = view.container.querySelector<HTMLElement>('.kiosk-root');
  assert.ok(root);
  assert.ok(root.classList.contains('kiosk-root--scaled'));
  assert.ok(Math.abs(Number(root.style.getPropertyValue('--kiosk-scale')) - 2 / 3) < 1e-9);
});

test('the 4:3 Page Manager preview keeps its responsive layout', () => {
  Object.defineProperty(dom.window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(dom.window, 'innerHeight', { configurable: true, value: 960 });
  const view = render(createElement(KioskViewport, { fixedAspect: false, children: 'Kiosk preview' }));
  assert.equal(view.container.querySelector('.kiosk-root--scaled'), null);
});
