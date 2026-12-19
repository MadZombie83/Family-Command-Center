import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { JSDOM } from 'jsdom';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { ModuleManager } from '../web/src/components/ModuleManager.js';
import { viewerModuleTarget } from '../web/src/lib/modules.js';
import {
  MODULE_IDS,
  defaultModuleState,
  defaultModuleVisibility,
  normalizeModuleState,
  normalizeModuleVisibility,
  type ModuleId,
  type ModuleState,
  type ModuleVisibility,
} from '../shared/modules.js';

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

after(() => {
  dom.window.close();
});

beforeEach(() => {
  dom.window.localStorage.clear();
  dom.window.sessionStorage.clear();
  document.body.innerHTML = '';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

function stateWith(active: ModuleId[]): ModuleState {
  return normalizeModuleState({
    version: 1,
    active,
    inactive: MODULE_IDS.filter((id) => !active.includes(id)),
  });
}

function renderManager(options: {
  modules?: ModuleState;
  visibility?: ModuleVisibility;
  onSave?: (next: { modules: ModuleState; visibility: ModuleVisibility }) => Promise<void> | void;
  variant?: 'settings' | 'setup';
  value?: ModuleState;
  onChange?: (modules: ModuleState) => void;
} = {}) {
  const saved: { modules: ModuleState; visibility: ModuleVisibility }[] = [];
  const notices: { message: string; tone: string }[] = [];
  const view = render(createElement(ModuleManager, {
    modules: options.modules ?? defaultModuleState(),
    visibility: options.visibility ?? defaultModuleVisibility(),
    profiles: [{ id: 'kid-1', name: 'Emma' }],
    displays: [{ id: 'kitchen', name: 'Kitchen' }],
    onSave: options.onSave ?? (async (next) => { saved.push(next); }),
    onNotify: (message: string, tone: 'success' | 'error' | 'info') => notices.push({ message, tone }),
    variant: options.variant,
    value: options.value,
    onChange: options.onChange,
  }));
  return { view, saved, notices };
}

function tile(view: ReturnType<typeof renderManager>['view'], id: ModuleId): HTMLElement {
  const element = view.container.querySelector<HTMLElement>(`[data-module-id="${id}"]`);
  assert.ok(element, `tile ${id} is present`);
  return element;
}

function sectionOrder(view: ReturnType<typeof renderManager>['view'], section: 'Active' | 'Inactive'): string[] {
  const list = view.getByRole('list', { name: `${section} modules` });
  return Array.from(list.querySelectorAll<HTMLElement>('[data-module-id]')).map((el) => el.dataset.moduleId ?? '');
}

function dropData(id: ModuleId) {
  return {
    effectAllowed: '',
    dropEffect: '',
    setData: () => {},
    getData: () => id,
  };
}

test('the organizer renders active and inactive tile sections, recognizable tiles and accessible move controls', () => {
  const { view } = renderManager({ modules: stateWith(['calendar', 'chores', 'groceries']) });
  const screen = within(view.container);
  assert.ok(screen.getByRole('heading', { name: /^active modules$/i }));
  assert.ok(screen.getByRole('heading', { name: /^inactive modules$/i }));
  assert.equal(sectionOrder(view, 'Active').join(','), 'calendar,chores,groceries');
  assert.equal(sectionOrder(view, 'Inactive').length, MODULE_IDS.length - 3);
  assert.match(view.container.textContent ?? '', /3 enabled/);
  assert.match(view.container.textContent ?? '', new RegExp(`${MODULE_IDS.length - 3} available`));

  const calendar = tile(view, 'calendar');
  assert.ok(calendar.classList.contains('module-tile--active'));
  assert.match(calendar.getAttribute('aria-label') ?? '', /Calendar, active, position 1 of 3/);
  assert.equal(calendar.getAttribute('draggable'), 'true');
  assert.equal(calendar.tabIndex, 0);
  assert.ok(screen.getByRole('button', { name: 'Move Calendar down' }));
  assert.ok(screen.getByRole('button', { name: 'Move Calendar up' }));
  assert.ok(screen.getByRole('button', { name: 'Disable Calendar' }));
  assert.ok(screen.getByRole('button', { name: 'Enable Weather' }));
  assert.ok(screen.getByRole('button', { name: /Save/i }));
  assert.ok(screen.getByRole('button', { name: /^Cancel$/ }));
  assert.ok(screen.getByRole('button', { name: /Undo/ }));
  assert.ok(screen.getByRole('button', { name: /Restore Defaults/ }));
  assert.equal((screen.getByRole('button', { name: /Save/i }) as HTMLButtonElement).disabled, true);
});

test('move buttons, keyboard activation, undo and cancel preserve order and state', async () => {
  const initial = stateWith(['calendar', 'chores', 'groceries']);
  const { view } = renderManager({ modules: initial });

  fireEvent.click(view.getByRole('button', { name: 'Move Calendar down' }));
  assert.equal(sectionOrder(view, 'Active').slice(0, 3).join(','), 'chores,calendar,groceries');

  fireEvent.click(view.getByRole('button', { name: 'Move Calendar up' }));
  assert.equal(sectionOrder(view, 'Active').slice(0, 3).join(','), 'calendar,chores,groceries');

  const calendar = tile(view, 'calendar');
  fireEvent.keyDown(calendar, { key: 'Enter' });
  assert.equal(sectionOrder(view, 'Active').slice(0, 3).join(','), 'chores,groceries');
  assert.equal(sectionOrder(view, 'Inactive').includes('calendar'), true);
  assert.equal(view.getByRole('button', { name: /Undo/ }).hasAttribute('disabled'), false);
  assert.equal((view.getByRole('button', { name: /Save/i }) as HTMLButtonElement).disabled, false);

  fireEvent.click(view.getByRole('button', { name: /Undo/ }));
  assert.equal(sectionOrder(view, 'Active').slice(0, 3).join(','), 'calendar,chores,groceries');
  assert.equal((view.getByRole('button', { name: /Save/i }) as HTMLButtonElement).disabled, true, 'undo back to saved is clean');

  fireEvent.click(view.getByRole('button', { name: 'Move Calendar down' }));
  fireEvent.click(view.getByRole('button', { name: /^Cancel$/ }));
  assert.equal(sectionOrder(view, 'Active').slice(0, 3).join(','), 'calendar,chores,groceries');
  assert.equal((view.getByRole('button', { name: /Save/i }) as HTMLButtonElement).disabled, true);
});

test('drag and drop moves tiles between sections and rearranges within a section', () => {
  const { view } = renderManager({ modules: stateWith(['calendar', 'chores', 'groceries', 'weather']) });

  // Drag an active tile downward into Inactive modules.
  const weather = tile(view, 'weather');
  fireEvent.dragStart(weather, { dataTransfer: dropData('weather') });
  const inactiveList = view.getByRole('list', { name: 'Inactive modules' });
  fireEvent.dragOver(inactiveList, { dataTransfer: dropData('weather') });
  fireEvent.drop(inactiveList, { dataTransfer: dropData('weather') });
  fireEvent.dragEnd(weather);
  assert.equal(sectionOrder(view, 'Inactive').includes('weather'), true);
  assert.equal(sectionOrder(view, 'Active').includes('weather'), false);

  // Drag an inactive tile upward into Active modules.
  const inactiveWeather = tile(view, 'weather');
  fireEvent.dragStart(inactiveWeather, { dataTransfer: dropData('weather') });
  fireEvent.drop(view.getByRole('list', { name: 'Active modules' }), { dataTransfer: dropData('weather') });
  fireEvent.dragEnd(inactiveWeather);
  assert.equal(sectionOrder(view, 'Active').includes('weather'), true);

  // Rearrange within Active by dropping on another tile's position.
  const activeCalendar = tile(view, 'calendar');
  fireEvent.dragStart(activeCalendar, { dataTransfer: dropData('calendar') });
  const activeGroceries = tile(view, 'groceries');
  fireEvent.dragOver(activeGroceries, { dataTransfer: dropData('calendar') });
  fireEvent.drop(activeGroceries, { dataTransfer: dropData('calendar') });
  fireEvent.dragEnd(activeCalendar);
  assert.equal(sectionOrder(view, 'Active').slice(0, 4).join(','), 'chores,groceries,calendar,weather');
});

test('disabling a module with active dependents asks first and turns off dependents with it', () => {
  const { view, saved } = renderManager({ modules: stateWith(['calendar', 'chores', 'groceries', 'rewards']) });

  fireEvent.click(view.getByRole('button', { name: 'Disable Chores' }));
  let dialog = view.getByRole('dialog', { name: /turn off related modules/i });
  assert.match(dialog.textContent ?? '', /Rewards/);
  assert.match(dialog.textContent ?? '', /depends on/);
  assert.match(dialog.textContent ?? '', /Chores/);
  fireEvent.click(within(dialog).getByRole('button', { name: /Keep Chores on/i }));
  assert.equal(view.queryByRole('dialog'), null);
  assert.equal(sectionOrder(view, 'Active').includes('chores'), true);
  assert.equal(sectionOrder(view, 'Active').includes('rewards'), true);
  assert.equal(sectionOrder(view, 'Active').includes('calendar'), true);
  assert.equal((view.getByRole('button', { name: /Save/i }) as HTMLButtonElement).disabled, true);

  fireEvent.click(view.getByRole('button', { name: 'Disable Chores' }));
  dialog = view.getByRole('dialog', { name: /turn off related modules/i });
  fireEvent.click(within(dialog).getByRole('button', { name: /Turn off Chores and Rewards/i }));
  assert.equal(view.queryByRole('dialog'), null);
  assert.equal(sectionOrder(view, 'Active').includes('chores'), false);
  assert.equal(sectionOrder(view, 'Active').includes('rewards'), false);
  assert.equal(sectionOrder(view, 'Inactive').includes('chores'), true);
  assert.equal(sectionOrder(view, 'Inactive').includes('rewards'), true);
  assert.equal(sectionOrder(view, 'Active').includes('calendar'), true, 'unrelated modules stay active');

  fireEvent.click(view.getByRole('button', { name: /Undo/ }));
  assert.equal(sectionOrder(view, 'Active').includes('chores'), true);
  assert.equal(sectionOrder(view, 'Active').includes('rewards'), true);
  assert.equal(saved.length, 0, 'nothing is saved before Save is pressed');
});

test('enabling a dependent module turns on its missing dependency automatically', () => {
  const { view } = renderManager({ modules: stateWith(['calendar', 'chores']) });
  assert.equal(sectionOrder(view, 'Active').includes('groceries'), false);
  assert.equal(sectionOrder(view, 'Active').includes('meals'), false);

  fireEvent.click(view.getByRole('button', { name: 'Enable Meal Planning' }));
  assert.equal(sectionOrder(view, 'Active').includes('groceries'), true);
  assert.equal(sectionOrder(view, 'Active').includes('meals'), true);
  assert.equal(sectionOrder(view, 'Inactive').includes('groceries'), false);
  assert.equal(sectionOrder(view, 'Inactive').includes('meals'), false);

  // Groceries and Meal Planning were inserted together at the end.
  const active = sectionOrder(view, 'Active');
  assert.equal(active[active.length - 2], 'groceries');
  assert.equal(active[active.length - 1], 'meals');
});

test('Save sends normalized modules and visibility; restoring defaults is undoable', async () => {
  const { view, saved, notices } = renderManager({ modules: stateWith(['calendar', 'chores']) });
  fireEvent.click(view.getByRole('button', { name: 'Move Calendar down' }));
  fireEvent.click(view.getByRole('button', { name: /Save/i }));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].modules.active, ['chores', 'calendar']);
  assert.equal(saved[0].modules.inactive.length, MODULE_IDS.length - 2);
  assert.deepEqual(saved[0].visibility, defaultModuleVisibility());
  assert.equal((view.getByRole('button', { name: /Save/i }) as HTMLButtonElement).disabled, true);
  assert.ok(notices.some((notice) => notice.tone === 'success'));

  fireEvent.click(view.getByRole('button', { name: /Restore Defaults/ }));
  assert.deepEqual(sectionOrder(view, 'Active'), defaultModuleState().active);
  assert.equal((view.getByRole('button', { name: /Undo/ }) as HTMLButtonElement).disabled, false);
  fireEvent.click(view.getByRole('button', { name: /Undo/ }));
  assert.deepEqual(sectionOrder(view, 'Active'), ['chores', 'calendar']);
});

test('profile and display visibility is edited separately from household activation and order', async () => {
  const { view, saved } = renderManager({ modules: defaultModuleState() });
  const scope = view.getByLabelText('Module editing scope') as HTMLSelectElement;
  assert.equal(scope.value, 'household');

  fireEvent.change(scope, { target: { value: 'profile:kid-1' } });
  assert.ok(view.getByRole('heading', { name: /^visible for emma$/i }));
  fireEvent.click(view.getByRole('button', { name: 'Hide Calendar from Emma' }));
  assert.equal(view.getByRole('button', { name: 'Show Calendar for Emma' }).getAttribute('aria-pressed'), 'false');
  fireEvent.change(scope, { target: { value: 'household' } });
  assert.deepEqual(sectionOrder(view, 'Active'), defaultModuleState().active, 'household order is untouched');

  fireEvent.change(scope, { target: { value: 'display:kitchen' } });
  fireEvent.click(view.getByRole('button', { name: 'Hide Weather from Kitchen' }));
  assert.equal(view.getByRole('button', { name: 'Show Weather for Kitchen' }).getAttribute('aria-pressed'), 'false');
  // Calendar was hidden only for Emma, so it is still visible on the Kitchen display.
  assert.ok(view.getByRole('button', { name: 'Hide Calendar from Kitchen' }));
  fireEvent.change(scope, { target: { value: 'profile:kid-1' } });
  assert.ok(view.getByRole('button', { name: 'Show Calendar for Emma' }));

  fireEvent.click(view.getByRole('button', { name: /Save/i }));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].visibility.profiles['kid-1'], ['calendar']);
  assert.deepEqual(saved[0].visibility.displays.kitchen, ['weather']);
  assert.deepEqual(saved[0].modules, defaultModuleState());
});

test('Restore Defaults is scoped to the active visibility view and locks edits while saving', async () => {
  let releaseSave: (() => void) | null = null;
  const pending = new Promise<void>((resolve) => { releaseSave = resolve; });
  const { view } = renderManager({
    modules: stateWith(['calendar', 'chores']),
    visibility: normalizeModuleVisibility({
      version: 1,
      profiles: { 'kid-1': ['calendar'] },
      displays: { kitchen: ['chores'] },
    }),
    onSave: () => pending,
  });
  const scope = view.getByLabelText('Module editing scope') as HTMLSelectElement;

  fireEvent.change(scope, { target: { value: 'profile:kid-1' } });
  fireEvent.click(view.getByRole('button', { name: /Restore Defaults/ }));
  assert.ok(view.getByRole('button', { name: 'Hide Calendar from Emma' }), 'the profile visibility is restored');
  fireEvent.change(scope, { target: { value: 'display:kitchen' } });
  assert.ok(view.getByRole('button', { name: 'Show Chores for Kitchen' }), 'other targets are untouched');
  fireEvent.change(scope, { target: { value: 'profile:kid-1' } });
  assert.ok(view.getByRole('button', { name: 'Hide Calendar from Emma' }));

  // Restoring household defaults leaves per-target visibility alone.
  fireEvent.change(scope, { target: { value: 'household' } });
  fireEvent.click(view.getByRole('button', { name: /Restore Defaults/ }));
  assert.deepEqual(sectionOrder(view, 'Active'), defaultModuleState().active);
  fireEvent.change(scope, { target: { value: 'display:kitchen' } });
  assert.ok(view.getByRole('button', { name: 'Show Chores for Kitchen' }));

  // While a Save is in flight, action buttons lock and tile edits are ignored.
  fireEvent.change(scope, { target: { value: 'household' } });
  fireEvent.click(view.getByRole('button', { name: 'Disable Weather' }));
  const orderBeforeSave = sectionOrder(view, 'Active');
  fireEvent.click(view.getByRole('button', { name: /Save/i }));
  assert.equal((view.getByRole('button', { name: /Undo/ }) as HTMLButtonElement).disabled, true);
  assert.equal((view.getByRole('button', { name: /Restore Defaults/ }) as HTMLButtonElement).disabled, true);
  assert.equal((view.getByRole('button', { name: /^Cancel$/ }) as HTMLButtonElement).disabled, true);
  fireEvent.click(view.getByRole('button', { name: 'Move Calendar down' }));
  assert.deepEqual(sectionOrder(view, 'Active'), orderBeforeSave);
  await act(async () => {
    releaseSave?.();
    await pending;
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

test('the remembered kiosk display key only applies to kiosk and TV screens or an explicit display query', () => {
  dom.window.localStorage.setItem('fcc.kiosk.display', 'kitchen');
  dom.window.history.replaceState({}, '', '/');
  document.documentElement.dataset.mode = 'web';
  assert.equal(viewerModuleTarget({ me: { id: 'kid' }, device: 'web' }).displayId, null);
  assert.equal(viewerModuleTarget({ me: { id: 'kid' }, device: 'web', tvFamilyMode: true }).displayId, null);

  dom.window.history.replaceState({}, '', '/?display=living');
  assert.deepEqual(viewerModuleTarget({ me: { id: 'kid' }, device: 'web' }), {
    profileId: 'kid',
    displayId: 'living',
  });

  dom.window.history.replaceState({}, '', '/?kiosk=1');
  assert.deepEqual(viewerModuleTarget({ me: { id: 'kid' }, device: 'web' }), {
    profileId: 'kid',
    displayId: 'kitchen',
  });

  dom.window.history.replaceState({}, '', '/');
  document.documentElement.dataset.mode = 'tv';
  assert.deepEqual(viewerModuleTarget({ me: { id: 'kid' }, device: 'web' }), {
    profileId: 'kid',
    displayId: 'kitchen',
  });
  assert.deepEqual(viewerModuleTarget({ me: { id: 'kid' }, device: 'tv', tvFamilyMode: true }), {
    profileId: null,
    displayId: 'kitchen',
  });
  delete document.documentElement.dataset.mode;
});

test('the setup variant is controlled by the wizard, supports Undo and Restore Defaults, and has no Save or Cancel', () => {
  let current = stateWith(['calendar', 'chores']);
  const changes: ModuleState[] = [];
  const view = render(createElement(ModuleManager, {
    variant: 'setup',
    value: current,
    onChange: (next: ModuleState) => {
      current = next;
      changes.push(next);
    },
  }));
  const screen = within(view.container);
  assert.equal(screen.queryByRole('button', { name: /^Save$/i }), null);
  assert.equal(screen.queryByRole('button', { name: /^Cancel$/i }), null);
  assert.ok(screen.getByRole('button', { name: /Undo/ }));
  assert.ok(screen.getByRole('button', { name: /Restore Defaults/ }));

  fireEvent.click(screen.getByRole('button', { name: 'Enable Weather' }));
  assert.equal(sectionOrder(view, 'Active').includes('weather'), true);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].active.includes('weather'), true);

  fireEvent.click(screen.getByRole('button', { name: /Undo/ }));
  assert.equal(sectionOrder(view, 'Active').includes('weather'), false);
  assert.equal(changes.length, 2);
  assert.equal(changes[1].active.includes('weather'), false);

  fireEvent.click(screen.getByRole('button', { name: /Restore Defaults/ }));
  assert.deepEqual(sectionOrder(view, 'Active'), defaultModuleState().active);
});
