import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createElement } from 'react';
import { JSDOM } from 'jsdom';

// The component imports shared UI modules that load CSS for Vite. Node's test
// runner does not load CSS, so answer that side-effect import with an empty module.
registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    return nextLoad(url, context);
  },
});

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/settings?section=studio',
  pretendToBeVisual: true,
});
const media = (query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addListener() {},
  removeListener() {},
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() { return false; },
});
Object.defineProperty(dom.window, 'matchMedia', { value: media, configurable: true, writable: true });

const globals = globalThis as unknown as Record<string, unknown>;
for (const [key, value] of Object.entries({
  window: dom.window,
  document: dom.window.document,
  navigator: dom.window.navigator,
  localStorage: dom.window.localStorage,
  sessionStorage: dom.window.sessionStorage,
  matchMedia: media,
})) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
for (const key of [
  'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MouseEvent', 'KeyboardEvent',
  'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame',
]) {
  globals[key] = (dom.window as unknown as Record<string, unknown>)[key];
}
globals.IS_REACT_ACT_ENVIRONMENT = true;

class FakeEventSource {
  onerror: (() => void) | null = null;
  addEventListener() {}
  close() {}
}
globals.EventSource = FakeEventSource;

const { cleanup, fireEvent, render, waitFor } = await import('@testing-library/react');
const { MemoryRouter } = await import('react-router-dom');
const { AppProvider } = await import('../web/src/lib/store.js');
const { KioskDeviceLock } = await import('../web/src/components/KioskDeviceLock.js');

const KEY = 'frame_test_tablet';
let bootstrapCalls = 0;
let putBodies: Record<string, unknown>[] = [];
let deviceLocked = false;

function respond(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function bootstrap() {
  bootstrapCalls += 1;
  return {
    version: 'test',
    serverTime: '2026-12-18T12:00:00.000Z',
    setupRequired: false,
    household: {
      id: 'household-1', name: 'Test Home', timezone: 'America/Denver', rev: 1, settings: {},
    },
    profiles: [],
    loginProfiles: [],
    me: { id: 'parent-1', displayName: 'Parent', role: 'parent', active: true },
    permissions: { manage_household: false },
    device: 'web',
    readOnly: false,
    financesLocked: false,
    kioskLocked: deviceLocked,
  };
}

function device() {
  return {
    key: KEY,
    name: 'Kitchen tablet',
    albumId: null,
    startOnPhotos: false,
    idleMinutes: 0,
    slideshowSeconds: 12,
    interactionMode: 'display',
    pinInput: 'hybrid',
    kioskLocked: deviceLocked,
    lastSeenAt: null,
  };
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? 'GET';
  if (url === '/api/bootstrap') return respond(bootstrap());
  if (url === '/api/sync/state') return respond({ rev: 1 });
  if (url === '/api/frame/device' && method === 'PUT') {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    putBodies.push(body);
    deviceLocked = Boolean(body.kioskLocked);
    return respond({ ...device(), ...body, kioskLocked: deviceLocked });
  }
  if (url.startsWith('/api/frame/device?') && method === 'GET') return respond(device());
  return respond({ error: 'not_found', message: `Not found: ${url}` }, 404);
}) as typeof fetch;

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  dom.window.localStorage.clear();
  dom.window.history.replaceState(null, '', '/settings?section=studio');
  bootstrapCalls = 0;
  putBodies = [];
  deviceLocked = false;
});
after(() => dom.window.close());

test('a parent locks this tablet into Kiosk Studio and returns to the home path', async () => {
  dom.window.localStorage.setItem('fcc.frame.device', KEY);
  const view = render(
    createElement(AppProvider, null,
      createElement(MemoryRouter, null, createElement(KioskDeviceLock)),
    ),
  );

  const toggle = await view.findByRole('switch', { name: 'Lock this device into Kiosk Studio' });
  await waitFor(() => assert.equal(toggle.getAttribute('aria-checked'), 'false', 'a normal tablet starts unlocked'));
  fireEvent.click(toggle);

  await waitFor(() => assert.equal(putBodies.length, 1));
  assert.equal(putBodies[0]?.key, KEY);
  assert.equal(putBodies[0]?.kioskLocked, true);
  await waitFor(() => assert.equal(dom.window.location.pathname, '/'));
  await waitFor(() => assert.ok(bootstrapCalls >= 2, 'the server lock state is refreshed in the app'));
  assert.equal(toggle.getAttribute('aria-checked'), 'true');
  await waitFor(() => assert.match(document.body.textContent ?? '', /locked into Kiosk Studio and counts as a TV screen/i));
});
