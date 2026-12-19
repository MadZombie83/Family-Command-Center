import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createElement } from 'react';
import { JSDOM } from 'jsdom';
import type { AlertsSnapshot } from '../shared/alerts.js';

// AlertsPage imports its shared stylesheet for the Vite build. Node's test
// runner does not load CSS, so answer that side-effect import with an empty
// module while the real component runs in JSDOM.
registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    return nextLoad(url, context);
  },
});

/**
 * The Alerts page must not pair an outage warning with "No active official
 * alerts". This mounts the real page and shared feed against a stale snapshot,
 * then checks that the no-alert notice returns after a successful refresh.
 */
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/alerts',
  pretendToBeVisual: true,
});
const globals = globalThis as unknown as Record<string, unknown>;
for (const [key, value] of Object.entries({
  window: dom.window,
  document: dom.window.document,
  navigator: dom.window.navigator,
  localStorage: dom.window.localStorage,
  sessionStorage: dom.window.sessionStorage,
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

const { cleanup, fireEvent, render, waitFor, within } = await import('@testing-library/react');
const { MemoryRouter } = await import('react-router-dom');
const { AppProvider } = await import('../web/src/lib/store.js');
const { AlertsPage } = await import('../web/src/pages/Alerts.js');

const updatedAt = '2026-12-16T12:00:00.000Z';
const location = {
  id: 'loc-1', label: 'Home', latitude: 40.03, longitude: -105.25,
  state: 'CO', zone: 'COZ039', timezone: 'America/Denver', createdAt: updatedAt,
};
const stale: AlertsSnapshot = {
  configured: true,
  locations: [location],
  alerts: [],
  updatedAt,
  stale: true,
  error: 'NWS alerts unreachable',
  source: 'NWS',
};
const fresh: AlertsSnapshot = { ...stale, stale: false, error: null };

function respond(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function bootstrap() {
  return {
    version: 'test',
    serverTime: updatedAt,
    setupRequired: false,
    household: {
      id: 'household-1', name: 'Test Home', timezone: 'America/Denver', rev: 1,
      settings: {},
    },
    profiles: [],
    loginProfiles: [],
    me: { id: 'profile-1', displayName: 'Admin', role: 'admin', active: true },
    permissions: { manage_alert_locations: true },
    device: 'web',
    readOnly: false,
    financesLocked: false,
  };
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const path = String(input);
  if (path === '/api/bootstrap') return respond(bootstrap());
  if (path === '/api/alerts') return respond(stale);
  if (path === '/api/alerts/refresh' && init?.method === 'POST') return respond(fresh);
  if (path === '/api/sync/state') return respond({ rev: 1 });
  return respond({ error: 'not_found', message: 'Not found' }, 404);
}) as typeof fetch;

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});
after(() => dom.window.close());

test('a failed NWS alerts feed is not shown as "no active alerts", even while weather works', async () => {
  render(
    createElement(AppProvider, null,
      createElement(MemoryRouter, null, createElement(AlertsPage)),
    ),
  );
  const view = within(document.body);
  await waitFor(() => {
    assert.match(document.body.textContent ?? '', /This is an outage, not an all-clear/);
  });
  assert.ok(view.getByText(/The official alert feed could not be checked/));
  assert.equal(view.queryByText(/No active official alerts for your saved places right now/), null,
    'an outage is not an all-clear');

  fireEvent.click(view.getByRole('button', { name: /Check now/ }));
  await waitFor(() => {
    assert.ok(view.getByText(/No active official alerts for your saved places right now/));
  });
  assert.equal(view.queryByText(/This is an outage, not an all-clear/), null);
});
