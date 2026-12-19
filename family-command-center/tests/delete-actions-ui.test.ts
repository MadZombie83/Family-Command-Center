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

const { cleanup, fireEvent, render, waitFor } = await import('@testing-library/react');
const { MemoryRouter, Route, Routes } = await import('react-router-dom');
const { AppProvider } = await import('../web/src/lib/store.js');
const { ChoreRewards } = await import('../web/src/components/ChoreRewards.js');
const { CookbookPage } = await import('../web/src/pages/Cookbook.js');
const { TripsPage } = await import('../web/src/pages/Trips.js');
const { BillsPage } = await import('../web/src/pages/Bills.js');
const { GroceriesPage } = await import('../web/src/pages/Groceries.js');

function respond(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function bootstrap() {
  return {
    version: 'test',
    serverTime: '2026-12-17T12:00:00.000Z',
    setupRequired: false,
    household: {
      id: 'household-1',
      name: 'Test Home',
      timezone: 'UTC',
      rev: 1,
      settings: { rewardsEnabled: true, weekStartsOn: 0, use24Hour: false },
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

let fetchHandler: (url: string, method: string, init: RequestInit) => Response | Promise<Response> = () => respond({}, 404);
globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = String(input);
  const method = init.method ?? 'GET';
  if (url === '/api/bootstrap') return respond(bootstrap());
  if (url === '/api/sync/state') return respond({ rev: 1 });
  return fetchHandler(url, method, init);
}) as typeof fetch;

const deleteCalls: string[] = [];
let confirmCalls: string[] = [];
let confirmResult = true;

function installConfirm() {
  Object.defineProperty(dom.window, 'confirm', {
    configurable: true,
    writable: true,
    value: (message: string) => {
      confirmCalls.push(message);
      return confirmResult;
    },
  });
}

function app(children: ReturnType<typeof createElement>) {
  return render(createElement(AppProvider, null, createElement(MemoryRouter, null, children)));
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  dom.window.localStorage.clear();
  deleteCalls.length = 0;
  confirmCalls = [];
  confirmResult = true;
});
after(() => dom.window.close());

test('a parent can delete a reward from its edit dialog after confirming', async () => {
  installConfirm();
  let present = true;
  const reward = { id: 'rwd-1', title: 'Pizza night', description: 'Choose toppings', cost: 10, active: true, version: 1 };
  fetchHandler = (url, method) => {
    if (url === '/api/rewards' && method === 'GET') {
      return respond({
        enabled: true,
        canManage: true,
        rewards: present ? [reward] : [],
        members: [{
          profileId: 'profile-1', name: 'Admin', earned: 0, spent: 0, reserved: 0, available: 0,
          goal: null, requests: [],
        }],
      });
    }
    if (url === '/api/rewards/rwd-1?version=1' && method === 'DELETE') {
      deleteCalls.push(url);
      present = false;
      return respond({ ok: true });
    }
    return respond({ error: 'not_found', message: `Not found: ${url}` }, 404);
  };

  const view = app(createElement(ChoreRewards));
  fireEvent.click(await view.findByRole('button', { name: 'Edit' }));
  const del = await view.findByRole('button', { name: /Delete reward/i });

  confirmResult = false;
  fireEvent.click(del);
  assert.equal(deleteCalls.length, 0, 'cancel keeps the reward');
  assert.match(confirmCalls[0] ?? '', /Pizza night/);

  confirmResult = true;
  fireEvent.click(del);
  await waitFor(() => assert.deepEqual(deleteCalls, ['/api/rewards/rwd-1?version=1']));
  await waitFor(() => assert.equal(view.queryByRole('dialog', { name: 'Edit reward' }), null));
});

test('a custom recipe category can be deleted, while starter categories stay protected', async () => {
  installConfirm();
  let categories = ['Dinner', 'Miscellaneous', 'Sunday roast'];
  fetchHandler = (url, method) => {
    if (url === '/api/recipes/categories' && method === 'GET') return respond({ categories });
    if (url.startsWith('/api/recipes/categories?name=') && method === 'DELETE') {
      deleteCalls.push(url);
      categories = categories.filter((name) => name !== 'Sunday roast');
      return respond({ category: 'Sunday roast', movedRecipes: 1, categories });
    }
    if (url.startsWith('/api/recipes?') && method === 'GET') {
      return respond({ recipes: [], total: 0, categories });
    }
    return respond({ error: 'not_found', message: `Not found: ${url}` }, 404);
  };

  const view = render(createElement(AppProvider, null,
    createElement(MemoryRouter, { initialEntries: ['/cookbook'] },
      createElement(Routes, null,
        createElement(Route, { path: '/cookbook', element: createElement(CookbookPage) }),
      ),
    ),
  ));
  fireEvent.click(await view.findByRole('button', { name: /Manage categories/i }));
  assert.equal(view.queryByRole('button', { name: 'Delete category Dinner' }), null, 'starter categories cannot be deleted');
  fireEvent.click(await view.findByRole('button', { name: 'Delete category Sunday roast' }));

  await waitFor(() => assert.deepEqual(deleteCalls, ['/api/recipes/categories?name=Sunday%20roast']));
  assert.match(confirmCalls[0] ?? '', /Recipes in it move to Miscellaneous/i);
  await waitFor(() => assert.equal(view.queryByRole('button', { name: 'Delete category Sunday roast' }), null));
});

test('trip, itinerary, packing, task and meal delete controls call their endpoints', async () => {
  installConfirm();
  const today = new Date().toISOString().slice(0, 10);
  const end = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const trip = {
    id: 'trp-1', title: 'Camping', destination: 'Lake', startDate: today, endDate: end,
    notes: null, budgetCents: 0, participantIds: ['profile-1'], status: 'planning',
  };
  const detail = {
    trip,
    itinerary: [{
      id: 'iti-1', tripId: 'trp-1', date: today, time: null, title: 'Campsite', notes: null,
      isReservation: true, confirmation: null, costCents: 0, budgetCategory: 'Other', version: 1,
    }],
    packing: [{
      id: 'pk-1', tripId: 'trp-1', name: 'Tent', category: 'Shelter', quantity: null,
      needToBuy: false, assignedTo: null, packed: false, notes: null, groceryItemId: null, choreAssignmentId: null, version: 1,
    }],
    tasks: [{ id: 'tt-1', tripId: 'trp-1', title: 'Book site', assignedTo: null, done: false, version: 1 }],
    meals: [{ id: 'tm-1', date: today, mealType: 'dinner', title: 'Chili', assignedTo: null }],
    budget: { plannedCents: 0, limitCents: 0, lines: [] },
    packingStats: {
      total: 1, packed: 0, needToBuy: 0, percent: 0,
      byCategory: [{ category: 'Shelter', total: 1, packed: 0 }], byPerson: [],
    },
    reservations: { total: 1, confirmed: 1 },
    days: 3,
  };
  fetchHandler = (url, method) => {
    if (url === '/api/trips' && method === 'GET') {
      return respond({
        trips: [{ trip, days: 3, packed: 0, total: 1, percent: 0, reservations: { total: 1, confirmed: 1 }, plannedCents: 0 }],
        today,
      });
    }
    if (url === '/api/trips/trp-1' && method === 'GET') return respond(detail);
    if (url === '/api/packing-templates' && method === 'GET') return respond({ templates: [] });
    if (method === 'DELETE') {
      deleteCalls.push(url);
      return respond({ ok: true });
    }
    return respond({ error: 'not_found', message: `Not found: ${url}` }, 404);
  };

  const view = app(createElement(TripsPage));
  const actions: [string, string][] = [
    ['Delete itinerary item Campsite', '/api/trips/itinerary/iti-1'],
    ['Delete packing item Tent', '/api/trips/packing/pk-1'],
    ['Delete trip task Book site', '/api/trips/tasks/tt-1'],
    ['Delete trip meal Chili', '/api/trips/meals/tm-1'],
    ['Delete trip Camping', '/api/trips/trp-1'],
  ];
  for (const [label, path] of actions) {
    fireEvent.click(await view.findByRole('button', { name: label }));
    await waitFor(() => assert.ok(deleteCalls.includes(path), `expected delete call ${path}`));
  }
  assert.equal(deleteCalls.length, 5);
  assert.match(confirmCalls.at(-1) ?? '', /calendar event/i);
});

test('bills can be deleted and recorded payments can be removed', async () => {
  installConfirm();
  const today = new Date().toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const bill = {
    id: 'bil-1', name: 'Internet', provider: 'Xfinity', amountCents: 5000, category: 'Utilities',
    recurrence: 'MONTHLY', dueDate: today, autopay: false, notes: null, active: true, icon: null,
    createdAt: `${today}T00:00:00.000Z`, updatedAt: `${today}T00:00:00.000Z`, version: 1,
  };
  const payment = {
    id: 'pay-1', billId: 'bil-1', periodKey: today, amountCents: 5000, status: 'confirmed',
    paidAt: new Date().toISOString(), paidBy: 'profile-1', method: null, note: null, version: 1,
  };
  fetchHandler = (url, method) => {
    if (url.startsWith('/api/bills?month=') && method === 'GET') {
      return respond({
        month, today, locked: false, bills: [bill],
        monthOccurrences: [{ bill, dueDate: today, periodKey: today, payment, daysUntilDue: 0, overdue: false }],
        upcoming: [],
        summary: {
          month, dueThisMonthCents: 5000, confirmedThisMonthCents: 5000, unpaidCount: 0, overdueCount: 0,
          autopayUpcoming: 0, totalBudgetCents: 0, budgetLines: [], byCategory: { Utilities: 5000 },
        },
        budgets: [], expenses: [], categories: ['Utilities'],
      });
    }
    if (method === 'DELETE') {
      deleteCalls.push(url);
      return respond({ ok: true });
    }
    return respond({ error: 'not_found', message: `Not found: ${url}` }, 404);
  };

  const view = app(createElement(BillsPage));
  fireEvent.click(await view.findByRole('button', { name: 'Remove payment for Internet' }));
  await waitFor(() => assert.deepEqual(deleteCalls, [`/api/bills/bil-1/payments/${today}`]));
  fireEvent.click(await view.findByRole('button', { name: 'Delete bill Internet' }));
  await waitFor(() => assert.ok(deleteCalls.includes('/api/bills/bil-1')));
  assert.match(confirmCalls[0] ?? '', /recorded payment/i);
  assert.match(confirmCalls[1] ?? '', /recorded payments/i);
});

test('a grocery item added to a list has a delete control', async () => {
  installConfirm();
  const item = {
    id: 'grc-1', listId: 'lst-1', name: 'Milk', category: 'Other', quantity: '1 gal', unit: null,
    note: null, done: false, doneBy: null, doneAt: null, addedBy: 'profile-1', estPriceCents: null,
    createdAt: '2026-12-17T00:00:00.000Z', updatedAt: '2026-12-17T00:00:00.000Z', version: 1,
  };
  fetchHandler = (url, method) => {
    if (url.startsWith('/api/groceries?') && method === 'GET') {
      return respond({
        lists: [{
          id: 'lst-1', name: 'Household', store: null, kind: 'shopping', isDefault: true, sortOrder: 0,
          createdAt: '2026-12-17T00:00:00.000Z',
        }],
        listId: 'lst-1',
        items: [item],
        grouped: [{ name: 'Other', items: [item] }],
        recent: [], inventory: [], suggested: [],
        mealPlan: { id: 'mp-1', weekStart: '2026-12-13', entries: [] },
        totals: { total: 1, done: 0, estimatedCents: 0 },
      });
    }
    if (url === '/api/groceries/items/grc-1' && method === 'DELETE') {
      deleteCalls.push(url);
      return respond({ ok: true });
    }
    return respond({ error: 'not_found', message: `Not found: ${url}` }, 404);
  };

  const view = app(createElement(GroceriesPage, { tv: false }));
  fireEvent.click(await view.findByRole('button', { name: 'Delete Milk' }));
  await waitFor(() => assert.deepEqual(deleteCalls, ['/api/groceries/items/grc-1']));
  assert.match(confirmCalls[0] ?? '', /Milk/);
});
