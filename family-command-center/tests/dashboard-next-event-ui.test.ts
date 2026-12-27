import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createElement } from 'react';
import { JSDOM } from 'jsdom';

// These pages import CSS for Vite. Node's test runner does not load CSS, so
// answer those side-effect imports with an empty module.
registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    return nextLoad(url, context);
  },
});

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/',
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

const { cleanup, render, waitFor } = await import('@testing-library/react');
const { MemoryRouter } = await import('react-router-dom');
const { AppProvider } = await import('../web/src/lib/store.js');
const { BrandingProvider } = await import('../web/src/lib/branding.js');
const { DashboardPage } = await import('../web/src/pages/Dashboard.js');

function respond(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function bootstrap() {
  return {
    version: 'test',
    serverTime: '2026-12-20T12:00:00.000Z',
    setupRequired: false,
    household: {
      id: 'household-1',
      name: 'Test Home',
      timezone: 'UTC',
      rev: 1,
      settings: {
        rewardsEnabled: true, weekStartsOn: 0, use24Hour: false,
        eventCategories: [
          { id: 'family', label: 'Family', color: '#38bdf8' },
          { id: 'holiday', label: 'Holiday', color: '#8b5cf6' },
        ],
      },
    },
    profiles: [
      { id: 'profile-1', displayName: 'Admin', role: 'admin', color: '#38bdf8', avatar: 'A', active: true, sortOrder: 0, version: 1 },
    ],
    loginProfiles: [],
    me: { id: 'profile-1', displayName: 'Admin', role: 'admin', color: '#38bdf8', avatar: 'A', active: true, sortOrder: 0, version: 1 },
    permissions: {
      manage_household: true, manage_profiles: true, view_events: true, edit_events: true, create_events: true,
      invite_guests: true, view_chores: true, assign_chores: true, approve_chores: true, manage_rewards: true,
      view_groceries: true, edit_groceries: true, view_finances: true, edit_finances: true,
      view_recipes: true, edit_recipes: true, import_recipes: true,
    },
    device: 'web',
    readOnly: false,
    financesLocked: false,
  };
}

function event(allDay: boolean) {
  return {
    id: allDay ? 'evt-all-day' : 'evt-midnight',
    title: allDay ? 'Winter break' : 'Midnight flight',
    description: null,
    location: null,
    startsAt: '2026-12-20T00:00:00.000Z',
    endsAt: allDay ? '2026-12-20T23:59:00.000Z' : '2026-12-20T01:00:00.000Z',
    allDay,
    category: allDay ? 'holiday' : 'family',
    createdBy: 'profile-1',
    participantIds: ['profile-1'],
    recurrence: null,
    seriesId: allDay ? 'evt-all-day' : 'evt-midnight',
    status: 'confirmed',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    version: 1,
    invitees: [],
    reminders: [],
    tripId: null,
    occurrenceId: allDay ? 'evt-all-day:2026-12-20' : 'evt-midnight:2026-12-20',
    occurrenceDate: '2026-12-20',
    isRecurring: false,
  };
}

function dashboard(allDay: boolean) {
  return {
    now: '2026-12-20T12:00:00.000Z',
    today: '2026-12-20',
    appointments: [event(allDay)],
    upcoming: [],
    choresByProfile: [],
    choresDueToday: 0,
    choresDoneToday: 0,
    awaitingApproval: 0,
    grocery: { canView: true, listId: null, total: 0, remaining: 0, items: [], categories: [] },
    bills: { canView: true, locked: false, count: 0, items: [], overdueCount: 0, monthTotalCents: 0, budgetRemainingCents: null },
    trips: [],
    streak: null,
    weather: null,
  };
}

let nextEventAllDay = true;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url === '/api/bootstrap') return respond(bootstrap());
  if (url === '/api/branding') return respond({ error: 'not_found', message: 'Not found' }, 404);
  if (url === '/api/dashboard') return respond(dashboard(nextEventAllDay));
  if (url === '/api/sync/state') return respond({ rev: 1 });
  return respond({ error: 'not_found', message: `Not found: ${url}` }, 404);
}) as typeof fetch;

function renderDashboard() {
  return render(createElement(AppProvider, null,
    createElement(BrandingProvider, null,
      createElement(MemoryRouter, null, createElement(DashboardPage, { tv: false })),
    ),
  ));
}

function nextEventTile(container: HTMLElement): HTMLElement {
  const tile = Array.from(container.querySelectorAll<HTMLElement>('.stat'))
    .find((stat) => stat.querySelector('.stat__label')?.textContent === 'Next event');
  assert.ok(tile, 'the Next event tile is present');
  return tile;
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  dom.window.localStorage.clear();
});
after(() => dom.window.close());

test('Next event tile shows All day for an all-day event and 12:00 AM for a timed midnight event', async () => {
  nextEventAllDay = true;
  const allDayView = renderDashboard();
  await waitFor(() => assert.equal(nextEventTile(allDayView.container).querySelector('.stat__value')?.textContent, 'All day'));
  assert.equal(nextEventTile(allDayView.container).querySelector('.stat__sub')?.textContent, 'Winter break');
  const allDayAppointments = Array.from(allDayView.container.querySelectorAll('.row-item--event .row-item__time'))
    .map((node) => node.textContent);
  assert.deepEqual(allDayAppointments, ['All day'], 'Appointments also shows All day');

  cleanup();
  document.body.innerHTML = '';
  nextEventAllDay = false;
  const midnightView = renderDashboard();
  await waitFor(() => assert.equal(nextEventTile(midnightView.container).querySelector('.stat__value')?.textContent, '12:00 AM'));
  assert.equal(nextEventTile(midnightView.container).querySelector('.stat__sub')?.textContent, 'Midnight flight');
  const midnightAppointments = Array.from(midnightView.container.querySelectorAll('.row-item--event .row-item__time'))
    .map((node) => node.textContent);
  assert.deepEqual(midnightAppointments, ['12:00 AM'], 'Appointments keeps the clock time for a timed event');
});
