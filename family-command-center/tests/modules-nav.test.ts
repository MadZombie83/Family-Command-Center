import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { JSDOM } from 'jsdom';
import type { ModuleId, ModuleVisibility } from '../shared/modules.js';

/**
 * Integration checks for module availability outside the organizer itself:
 * sidebar order/filtering, route gating and the remembered display key.
 * The DOM must exist before React DOM is imported.
 */
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost:8123/',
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
  'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent',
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

const { cleanup, render, waitFor, within } = await import('@testing-library/react');
const { MemoryRouter } = await import('react-router-dom');
const { AppProvider } = await import('../web/src/lib/store.js');
const { BrandingProvider } = await import('../web/src/lib/branding.js');
const { ModuleGate, Sidebar } = await import('../web/src/components/Layout.js');
const {
  MODULE_IDS,
  defaultModuleState,
  defaultModuleVisibility,
  normalizeModuleState,
  normalizeModuleVisibility,
} = await import('../shared/modules.js');

function respond(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeBootstrap(options: {
  active?: ModuleId[];
  visibility?: ModuleVisibility;
  role?: string;
  permissions?: Record<string, boolean>;
} = {}) {
  const active = options.active ?? defaultModuleState().active;
  const modules = normalizeModuleState({
    version: 1,
    active,
    inactive: MODULE_IDS.filter((id) => !active.includes(id)),
  });
  return {
    version: 'test',
    serverTime: '2026-12-16T12:00:00.000Z',
    setupRequired: false,
    brandingName: 'Test Home',
    household: {
      id: 'household-1',
      name: 'Test Home',
      timezone: 'America/Denver',
      rev: 1,
      settings: {
        modules,
        moduleVisibility: options.visibility ?? defaultModuleVisibility(),
        rewardsEnabled: true,
      },
    },
    profiles: [],
    loginProfiles: [],
    me: { id: 'me', displayName: 'Alex', role: options.role ?? 'admin', active: true },
    permissions: options.permissions ?? { view_recipes: true, manage_household: true },
    device: 'web',
    readOnly: false,
    financesLocked: false,
    brandingRev: 0,
  };
}

let currentBootstrap = makeBootstrap();

function installFetch() {
  globalThis.fetch = async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path === '/api/bootstrap') return respond(currentBootstrap);
    if (path === '/api/messages/unread') return respond({ unread: 2 });
    return respond({ error: 'not_found' }, 404);
  };
}

function renderSidebar() {
  return render(
    createElement(AppProvider, null,
      createElement(BrandingProvider, null,
        createElement(MemoryRouter, null, createElement(Sidebar)),
      ),
    ),
  );
}

function renderGate(active: ModuleId[], visibility?: ModuleVisibility, role = 'admin') {
  currentBootstrap = makeBootstrap({
    active,
    visibility,
    role,
    permissions: role === 'admin' ? { view_recipes: true, manage_household: true } : {},
  });
  return render(
    createElement(AppProvider, null,
      createElement(MemoryRouter, { initialEntries: ['/chores'] },
        createElement(ModuleGate, {
          moduleId: 'chores' as ModuleId,
          children: createElement('div', null, 'Secret chores work'),
        }),
      ),
    ),
  );
}

beforeEach(() => {
  currentBootstrap = makeBootstrap();
  dom.window.localStorage.clear();
  dom.window.sessionStorage.clear();
  dom.window.history.replaceState({}, '', '/');
  document.body.innerHTML = '';
  installFetch();
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

after(() => {
  dom.window.close();
});

test('the sidebar follows active order and hides profile-visibility modules without leaking a remembered display key', async () => {
  const visibility = normalizeModuleVisibility({
    version: 1,
    profiles: { me: ['chores'] },
    displays: { kitchen: ['groceries'] },
  });
  currentBootstrap = makeBootstrap({
    active: ['trips', 'calendar', 'chores', 'groceries', 'messages', 'reading', 'frame', 'cookbook'],
    visibility,
  });
  // A remembered kiosk key belongs to TV/kiosk screens, not this web session.
  dom.window.localStorage.setItem('fcc.kiosk.display', 'kitchen');

  renderSidebar();
  await waitFor(() => within(document.body).getByRole('navigation', { name: 'Main' }));
  // Wait until the bootstrap response has been applied and the unread poll ran.
  await waitFor(() => within(document.body).getByLabelText('2 unread messages'));
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('.sidebar__nav .nav-item'));
  const labels = links.map((link) => link.getAttribute('aria-label'));
  assert.deepEqual(labels, [
    'Dashboard',
    'Trips',
    'Calendar',
    'Groceries',
    'Messages',
    'My Reading',
    'Photos',
    'Cookbook',
    'Settings',
    'Help',
  ]);
});

test('an inactive module route is gated with a manager link, and a hidden module stays out of navigation', async () => {
  renderGate(['calendar']);
  await waitFor(() => within(document.body).getByRole('heading', { name: /Chores is turned off/i }));
  assert.equal(within(document.body).queryByText('Secret chores work'), null);
  const link = within(document.body).getByRole('link', { name: /Open Modules/i });
  assert.equal(link.getAttribute('href'), '/settings?section=modules');
  cleanup();

  const hiddenForProfile = normalizeModuleVisibility({
    version: 1,
    profiles: { me: ['chores'] },
    displays: {},
  });
  renderGate(['calendar', 'chores'], hiddenForProfile);
  await waitFor(() => within(document.body).getByText('Chores is hidden here'));
  const hiddenView = within(document.body);
  assert.equal(hiddenView.queryByText('Secret chores work'), null);
  assert.ok(hiddenView.getByRole('link', { name: /Open Modules/i }), 'a manager can open the visibility settings');
});
