import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createElement } from 'react';
import { JSDOM } from 'jsdom';

// AppearanceEditor imports the scene-pack component's stylesheet. Node's test
// runner does not load CSS, so answer that side-effect import with an empty module.
registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    return nextLoad(url, context);
  },
});

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost:8123/settings',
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

const { act, cleanup, fireEvent, render, waitFor } = await import('@testing-library/react');
const { MemoryRouter } = await import('react-router-dom');
const { AppProvider } = await import('../web/src/lib/store.js');
const { AppearanceEditor } = await import('../web/src/components/AppearanceEditor.js');
const { THEMES } = await import('../web/src/lib/themes.js');

function respond(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function look(id: string) {
  const theme = THEMES.find((item) => item.id === id);
  assert.ok(theme, `theme ${id} exists`);
  return {
    theme: { id, auto: false, darkId: id, lightId: 'warm', custom: theme.tokens },
    background: { kind: 'theme', value: 'theme' },
    tint: 0,
    tintMode: 'dark',
    blur: 0,
    panelOpacity: 100,
    preset: 'clear',
  };
}

function bootstrap(settings: Record<string, unknown>, permissions: Record<string, boolean>) {
  return {
    version: 'test',
    serverTime: '2026-12-17T12:00:00.000Z',
    setupRequired: false,
    household: {
      id: 'household-1', name: 'Test Home', timezone: 'America/Denver', rev: 1, settings,
    },
    profiles: [],
    loginProfiles: [],
    me: { id: 'profile-1', displayName: 'Admin', role: permissions.manage_household ? 'admin' : 'member', active: true },
    permissions,
    device: 'web',
    readOnly: false,
    financesLocked: false,
  };
}

let serverSettings: Record<string, unknown>;
let permissions: Record<string, boolean>;
let patches: { settings?: Record<string, unknown> }[];
let rev: number;

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? 'GET';
  if (url === '/api/bootstrap') return respond(bootstrap(serverSettings, permissions));
  if (url === '/api/sync/state') return respond({ rev });
  if (url === '/api/settings' && method === 'PATCH') {
    const body = JSON.parse(String(init?.body ?? '{}')) as { settings?: Record<string, unknown> };
    patches.push(body);
    serverSettings = { ...serverSettings, ...(body.settings ?? {}) };
    return respond({ ok: true, settings: serverSettings });
  }
  if (url === '/api/scene-packs') return respond({ packs: [] });
  return respond({ error: 'not_found', message: `Not found: ${url}` }, 404);
}) as typeof fetch;

beforeEach(() => {
  dom.window.localStorage.clear();
  dom.window.sessionStorage.clear();
  document.body.innerHTML = '';
  document.documentElement.dataset.mode = 'web';
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.themeMode;
  rev = 1;
  patches = [];
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});
after(() => dom.window.close());

function renderEditor() {
  return render(
    createElement(AppProvider, null,
      createElement(MemoryRouter, null, createElement(AppearanceEditor)),
    ),
  );
}

test('a manager can publish the private browser preview to all devices', async () => {
  dom.window.localStorage.setItem('fcc.appearance.v2', JSON.stringify(look('warm')));
  serverSettings = { displayAppearanceShared: true, displayAppearanceSharedAll: false };
  permissions = { manage_household: true };
  const view = renderEditor();

  const allButton = await view.findByRole('button', { name: /Apply to all devices/i });
  assert.ok(view.getByRole('switch', { name: /Use the household look on all devices/i }));
  fireEvent.click(allButton);

  await waitFor(() => assert.equal(patches.length, 1));
  assert.equal(patches[0]?.settings?.displayAppearanceShared, true);
  assert.equal(patches[0]?.settings?.displayAppearanceSharedAll, true);
  assert.equal(
    (patches[0]?.settings?.displayAppearance as { theme?: { id?: string } })?.theme?.id,
    'warm',
    'the current preview is published',
  );
  await waitFor(() => assert.equal(view.queryByRole('button', { name: /Save on this device only/i }), null));
  assert.equal(view.queryAllByRole('button', { name: /Apply to all devices/i }).length, 1);
});

test('a non-manager sees a read-only notice when all devices share one look', async () => {
  serverSettings = {
    displayAppearanceShared: true,
    displayAppearanceSharedAll: true,
    displayAppearance: look('forest'),
  };
  permissions = {};
  const view = renderEditor();

  await waitFor(() => {
    assert.match(document.body.textContent ?? '', /An administrator manages one look for every device/);
  });
  assert.equal(view.queryByRole('button', { name: /Apply to all devices/i }), null);
  assert.equal(view.container.querySelector('.appearance__actions'), null);
  assert.equal(view.container.querySelector('.appearance__section'), null);
});

test('external household changes resync the open editor and restore a private look when sharing turns off', async () => {
  dom.window.localStorage.setItem('fcc.appearance.v2', JSON.stringify(look('contrast')));
  serverSettings = {
    displayAppearanceShared: true,
    displayAppearanceSharedAll: true,
    displayAppearance: look('warm'),
  };
  permissions = { manage_household: true };
  const view = renderEditor();

  await waitFor(() => assert.equal(document.documentElement.dataset.theme, 'warm'));

  // Another manager changes the household look while this editor is open.
  serverSettings = { ...serverSettings, displayAppearance: look('forest') };
  rev = 2;
  await act(async () => {
    window.dispatchEvent(new dom.window.CustomEvent('fcc:change', {
      detail: { scopes: ['settings'], rev },
    }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await waitFor(() => assert.equal(document.documentElement.dataset.theme, 'forest'));

  // Another manager turns all-device sharing off. This browser returns to its
  // saved private look and the private save/Apply to TVs actions return.
  serverSettings = { ...serverSettings, displayAppearanceSharedAll: false };
  rev = 3;
  await act(async () => {
    window.dispatchEvent(new dom.window.CustomEvent('fcc:change', {
      detail: { scopes: ['settings'], rev },
    }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await waitFor(() => assert.equal(document.documentElement.dataset.theme, 'contrast'));
  assert.ok(view.getByRole('button', { name: /Apply to TVs and kiosks/i }));
  assert.ok(view.getByRole('button', { name: /Save on this device only/i }));
});
