import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { JSDOM } from 'jsdom';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { KioskStudioManager } from '../web/src/components/KioskStudioManager.js';
import { defaultKioskStudio, layoutSlots, presetPage } from '../shared/kiosk-studio.js';
import { MODULE_IDS, normalizeModuleState, type ModuleId } from '../shared/modules.js';
import { previewUrl } from '../shared/kiosk-studio-editor.js';

/**
 * Mounted Page Manager checks. The pure editor rules are covered in
 * `kiosk-studio-editor.test.ts`; these tests keep the component wired to them:
 * a change that reads the wrong display key, clones the household default, or
 * shows the wrong iframe size fails here even when the helpers stay green.
 */
let dom: JSDOM;

beforeEach(() => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
  const globals = globalThis as unknown as Record<string, unknown>;
  // Node 21+ exposes a getter-only global navigator, so define over it.
  for (const [key, value] of Object.entries({
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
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
  // The preview stage is measured with clientWidth. JSDOM performs no layout,
  // so give it the width a real 640px stage would report.
  Object.defineProperty(dom.window.HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 640,
  });
});

afterEach(() => {
  cleanup();
  dom.window.close();
  const globals = globalThis as unknown as Record<string, unknown>;
  for (const key of [
    'window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event',
    'MouseEvent', 'KeyboardEvent', 'MutationObserver', 'getComputedStyle',
    'requestAnimationFrame', 'cancelAnimationFrame', 'IS_REACT_ACT_ENVIRONMENT',
  ]) {
    delete globals[key];
  }
});

function studioWithKitchen() {
  const studio = defaultKioskStudio();
  studio.enabled = true;
  const kitchen = presetPage('kitchen');
  studio.displays.push({
    id: 'kitchen',
    name: 'Kitchen',
    navigation: 'manual',
    idlePauseSeconds: 15,
    homePageId: kitchen.id,
    pages: [kitchen],
    textScale: 100,
    strongText: false,
  });
  return studio;
}

function renderManager(studio = studioWithKitchen()) {
  const saved: unknown[] = [];
  render(createElement(KioskStudioManager, {
    studio,
    onSave: async (next) => { saved.push(next); },
    onNotify: () => {},
  }));
  return { saved, studio };
}

test('the mounted Page Manager selects a display and clones that edited profile', () => {
  const { saved } = renderManager();
  const view = within(document.body);
  const editing = view.getByLabelText('Editing') as HTMLSelectElement;

  fireEvent.change(editing, { target: { value: 'kitchen' } });
  assert.equal(editing.value, 'kitchen');
  assert.equal((view.getByLabelText('Display name') as HTMLInputElement).value, 'Kitchen');
  assert.equal(
    (view.getByLabelText('Display URL key') as HTMLInputElement).value,
    '?kiosk=1&display=kitchen',
  );

  fireEvent.change(view.getByLabelText(/Navigation/), { target: { value: 'automatic' } });
  fireEvent.click(view.getByRole('button', { name: /Add display/ }));

  assert.equal(editing.value, 'display');
  assert.equal(
    (view.getByLabelText(/Navigation/) as HTMLSelectElement).value,
    'automatic',
    'the clone comes from the profile being edited, not the unsaved household default',
  );
  assert.equal((view.getByLabelText('Display name') as HTMLInputElement).value, 'Display 2');
  assert.equal(
    (view.getByLabelText('Display URL key') as HTMLInputElement).value,
    '?kiosk=1&display=display',
  );
  assert.equal(saved.length, 0, 'selecting and cloning do not save');
});

test('the mounted Page Manager Discard resets the selection and clears unsaved clones', () => {
  renderManager();
  const view = within(document.body);
  const editing = view.getByLabelText('Editing') as HTMLSelectElement;

  fireEvent.change(editing, { target: { value: 'kitchen' } });
  fireEvent.change(view.getByLabelText('Display name'), { target: { value: 'Kitchen wall' } });
  fireEvent.click(view.getByRole('button', { name: /Add display/ }));
  assert.equal(editing.value, 'display');

  const discard = view.getByRole('button', { name: 'Discard' }) as HTMLButtonElement;
  assert.equal(discard.disabled, false);
  fireEvent.click(discard);

  assert.equal(editing.value, '', 'a discarded display key cannot stay selected');
  assert.equal(view.queryByLabelText('Display name'), null, 'the household default has no display name');
  assert.equal((view.getByRole('button', { name: 'Discard' }) as HTMLButtonElement).disabled, true);
});

test('the mounted Page Manager preview opens the selected display at 1080p and portrait', () => {
  const { studio } = renderManager();
  const view = within(document.body);
  const kitchen = studio.displays[0]!;
  const page = kitchen.pages[0]!;

  fireEvent.change(view.getByLabelText('Editing'), { target: { value: 'kitchen' } });
  fireEvent.click(view.getByRole('button', { name: 'Edit' }));
  fireEvent.click(view.getByRole('button', { name: /Preview this page/ }));

  const dialog = view.getByRole('dialog');
  assert.equal(
    dialog.closest('.modal-backdrop')?.parentElement,
    document.body,
    'the preview dialog renders on document.body, above the Settings side panels',
  );
  const frame = within(dialog).getByTitle('Kiosk page preview') as HTMLIFrameElement;
  assert.equal(
    frame.getAttribute('src'),
    previewUrl(page.id, 'kitchen', null, {
      pageScale: 100,
      strongText: false,
      widgetScales: page.modules.map(() => 100),
    }),
  );
  const src = new URL(frame.getAttribute('src')!, 'http://localhost');
  assert.equal(src.searchParams.get('preview'), '1');
  assert.equal(src.searchParams.get('display'), 'kitchen');
  assert.equal(frame.style.width, '1920px');
  assert.equal(frame.style.height, '1080px');
  const scaleOf = (style: string) => Number(style.match(/scale\(([^)]+)\)/)?.[1]);
  assert.ok(Math.abs(scaleOf(frame.style.transform) - 640 / 1920) < 1e-6);

  fireEvent.change(within(dialog).getByLabelText('Target'), { target: { value: '2' } });
  assert.equal(frame.style.width, '1080px');
  assert.equal(frame.style.height, '1920px');
  assert.ok(Math.abs(scaleOf(frame.style.transform) - 640 / 1080) < 1e-6);

  fireEvent.click(within(dialog).getByRole('button', { name: 'Close preview' }));
  assert.equal(view.queryByRole('dialog'), null);
});

function studioWithProfile() {
  const studio = studioWithKitchen();
  studio.profiles.push({
    profileId: 'kid',
    selfEditable: false,
    navigation: 'hybrid',
    idlePauseSeconds: 45,
    homePageId: 'overview',
    pages: studio.pages.map((page) => ({ ...page, modules: [...page.modules] })),
  });
  return studio;
}

const KID = { id: 'kid', name: 'Sam', role: 'child' };

test('the Page Manager saves a profile page set and its self-edit choice', async () => {
  const studio = studioWithProfile();
  const saved: any[] = [];
  render(createElement(KioskStudioManager, {
    studio,
    profiles: [KID],
    onSave: async (next) => { saved.push(next); },
    onNotify: () => {},
  }));
  const view = within(document.body);

  fireEvent.change(view.getByLabelText('Editing'), { target: { value: 'profile:kid' } });
  const selfEdit = view.getByRole('switch', { name: 'Let Sam change their own pages' });
  assert.equal(selfEdit.getAttribute('aria-checked'), 'false');
  fireEvent.click(selfEdit);
  assert.equal(selfEdit.getAttribute('aria-checked'), 'true');

  fireEvent.change(view.getByLabelText(/Navigation/), { target: { value: 'manual' } });
  // The save is async: flush it inside act so no React work outlives the DOM.
  await act(async () => {
    fireEvent.click(view.getByRole('button', { name: /Save pages/ }));
  });

  const next = saved[0] as any;
  assert.equal(next.profiles.length, 1);
  assert.equal(next.profiles[0].profileId, 'kid');
  assert.equal(next.profiles[0].selfEditable, true);
  assert.equal(next.profiles[0].navigation, 'manual');
  assert.equal(next.navigation, 'hybrid', 'the household navigation is untouched');
  assert.equal(next.pages.length, studio.pages.length, 'the household pages are untouched');
});

test('a profile with no saved pages starts from the household pages plus My day', async () => {
  const studio = studioWithKitchen();
  const saved: any[] = [];
  render(createElement(KioskStudioManager, {
    studio,
    profiles: [KID],
    onSave: async (next) => { saved.push(next); },
    onNotify: () => {},
  }));
  const view = within(document.body);

  fireEvent.change(view.getByLabelText('Editing'), { target: { value: 'profile:kid' } });
  assert.equal(
    (view.getByRole('switch', { name: 'Let Sam change their own pages' }) as HTMLButtonElement).getAttribute('aria-checked'),
    'false',
    'a child starts locked until a manager allows self-edit',
  );
  await act(async () => {
    fireEvent.click(view.getByRole('button', { name: /Save pages/ }));
  });

  const next = saved[0] as any;
  assert.equal(next.profiles.length, 1);
  assert.equal(next.profiles[0].profileId, 'kid');
  assert.equal(next.profiles[0].selfEditable, false);
  assert.deepEqual(
    next.profiles[0].pages.map((page: any) => page.id),
    ['my-day', ...studio.pages.map((page) => page.id)],
    'the profile keeps the household pages and gets its own day',
  );
  assert.equal(next.profiles[0].homePageId, 'my-day', 'the profile opens on its own day');
});

test('the self-edit switch takes the first tap after a profile is picked', () => {
  // Settings rebuilds the studio and the profile list on every render, so the
  // Page Manager must not treat that as a reason to reset the draft.
  const studio = studioWithProfile();
  const freshProps = () => ({
    studio: JSON.parse(JSON.stringify(studio)),
    profiles: [{ ...KID }],
    onSave: async () => {},
    onNotify: () => {},
  });
  const { rerender } = render(createElement(KioskStudioManager, freshProps() as never));
  const view = within(document.body);

  fireEvent.change(view.getByLabelText('Editing'), { target: { value: 'profile:kid' } });
  rerender(createElement(KioskStudioManager, freshProps() as never));
  const selfEdit = view.getByRole('switch', { name: 'Let Sam change their own pages' });
  assert.equal(selfEdit.getAttribute('aria-checked'), 'false');

  fireEvent.click(selfEdit);
  assert.equal(selfEdit.getAttribute('aria-checked'), 'true', 'the first tap is applied');
  rerender(createElement(KioskStudioManager, freshProps() as never));
  assert.equal(
    view.getByRole('switch', { name: 'Let Sam change their own pages' }).getAttribute('aria-checked'),
    'true',
    'a re-render from Settings does not take the change back',
  );
});

test('profile scope edits only the signed-in profile and hides manager controls', async () => {
  const studio = studioWithProfile();
  const saved: any[] = [];
  render(createElement(KioskStudioManager, {
    studio,
    profiles: [KID],
    currentProfileId: 'kid',
    scope: 'profile',
    onSave: async (next) => { saved.push(next); },
    onNotify: () => {},
  }));
  const view = within(document.body);

  assert.equal((view.getByLabelText('Editing profile') as HTMLInputElement).value, 'Profile · Sam');
  assert.equal(view.queryByRole('button', { name: /Add display/ }), null);
  assert.equal(
    view.queryByRole('switch', { name: 'Let Sam change their own pages' }),
    null,
    'a profile cannot change its own permission',
  );

  fireEvent.change(view.getByLabelText(/Navigation/), { target: { value: 'automatic' } });
  await act(async () => {
    fireEvent.click(view.getByRole('button', { name: /Save pages/ }));
  });

  const next = saved[0] as any;
  assert.equal(next.profiles.find((entry: any) => entry.profileId === 'kid').navigation, 'automatic');
  assert.equal(next.navigation, 'hybrid', 'the household settings stay as they were');
  assert.equal(next.profiles[0].selfEditable, false);
});

function openPageByName(pageName: string): HTMLElement {
  const inputs = Array.from(document.querySelectorAll<HTMLInputElement>('input.studio-page__name'));
  const input = inputs.find((item) => item.value === pageName);
  assert.ok(input, `${pageName} is in the editor`);
  const article = input.closest('.studio-page') as HTMLElement;
  fireEvent.click(within(article).getByRole('button', { name: /Edit/ }));
  return article;
}

function fakeDataTransfer() {
  const store: Record<string, string> = {};
  return {
    effectAllowed: '',
    dropEffect: '',
    setData(type: string, value: string) { store[type] = value; },
    getData(type: string) { return store[type] ?? ''; },
  };
}

test('module tiles can be dragged between panels and columns, and dropped on Remove', async () => {
  const studio = studioWithKitchen();
  const saved: any[] = [];
  render(createElement(KioskStudioManager, {
    studio,
    onSave: async (next) => { saved.push(next); },
    onNotify: () => {},
  }));
  const view = within(document.body);
  const article = openPageByName('Family overview');
  const dataTransfer = fakeDataTransfer();

  const slot0Tile = article.querySelector('[data-studio-slot="0"] [data-studio-drag="slot"]') as HTMLElement;
  const slot1 = article.querySelector('[data-studio-slot="1"]') as HTMLElement;
  assert.ok(slot0Tile && slot1);
  fireEvent.dragStart(slot0Tile, { dataTransfer });
  fireEvent.dragOver(slot1, { dataTransfer });
  fireEvent.drop(slot1, { dataTransfer });

  await act(async () => {
    fireEvent.click(view.getByRole('button', { name: /Save pages/ }));
  });
  const swapped = (saved[0] as any).pages.find((page: any) => page.id === 'overview');
  assert.deepEqual(swapped.modules, ['calendar', 'chores'], 'the two columns swap places');

  const movedTile = article.querySelector('[data-studio-slot="0"] [data-studio-drag="slot"]') as HTMLElement;
  const removeZone = article.querySelector('[data-studio-drop="remove"]') as HTMLElement;
  assert.ok(movedTile && removeZone);
  fireEvent.dragStart(movedTile, { dataTransfer });
  fireEvent.dragOver(removeZone, { dataTransfer });
  fireEvent.drop(removeZone, { dataTransfer });

  await act(async () => {
    fireEvent.click(view.getByRole('button', { name: /Save pages/ }));
  });
  const removed = (saved[1] as any).pages.find((page: any) => page.id === 'overview');
  assert.deepEqual(removed.modules, [null, 'chores'], 'dropping on Remove takes the module off the page');
});

test('a module tile from the palette can be dragged onto an empty panel to add it', async () => {
  const studio = studioWithKitchen();
  const saved: any[] = [];
  render(createElement(KioskStudioManager, {
    studio,
    onSave: async (next) => { saved.push(next); },
    onNotify: () => {},
  }));
  const view = within(document.body);
  const article = openPageByName('Family overview');

  fireEvent.click(within(article).getByRole('button', { name: /Remove Full calendar from Right/i }));
  const paletteTile = article.querySelector('[data-studio-palette="module"][data-module-id="photos"]') as HTMLElement;
  const rightSlot = article.querySelector('[data-studio-slot="1"]') as HTMLElement;
  assert.ok(paletteTile && rightSlot);
  const dataTransfer = fakeDataTransfer();
  fireEvent.dragStart(paletteTile, { dataTransfer });
  fireEvent.dragOver(rightSlot, { dataTransfer });
  fireEvent.drop(rightSlot, { dataTransfer });

  await act(async () => {
    fireEvent.click(view.getByRole('button', { name: /Save pages/ }));
  });
  const page = (saved[0] as any).pages.find((item: any) => item.id === 'overview');
  assert.deepEqual(page.modules, ['chores', 'photos']);
});

test('the Page Manager edits the calendar view and per-display visibility', async () => {
  const studio = studioWithKitchen();
  const base = studio.displays[0]!;
  studio.displays.push({
    ...base,
    id: 'living',
    name: 'Living room',
    pages: base.pages.map((page) => ({ ...page, modules: [...page.modules] })),
  });
  const saved: any[] = [];
  render(createElement(KioskStudioManager, {
    studio,
    onSave: async (next) => { saved.push(next); },
    onNotify: () => {},
  }));
  const view = within(document.body);
  const nameInput = (view.getAllByLabelText('Page name') as HTMLInputElement[])
    .find((input) => input.value === 'Family calendar');
  assert.ok(nameInput, 'the calendar page is in the editor');
  const article = nameInput.closest('.studio-page') as HTMLElement;
  fireEvent.click(within(article).getByRole('button', { name: /Edit/ }));

  const calendarView = within(article).getByLabelText(/Calendar view/) as HTMLSelectElement;
  assert.equal(calendarView.value, 'month');
  fireEvent.change(calendarView, { target: { value: 'week' } });
  assert.equal(calendarView.value, 'week');
  assert.ok(within(article).getByText(/Read-only/), 'the module declarations are shown');

  const householdDefault = within(article).getByRole('checkbox', { name: 'Household default' }) as HTMLInputElement;
  const kitchen = within(article).getByRole('checkbox', { name: 'Kitchen' }) as HTMLInputElement;
  const living = within(article).getByRole('checkbox', { name: 'Living room' }) as HTMLInputElement;
  assert.equal(householdDefault.checked, true);
  assert.equal(kitchen.checked, true);
  assert.equal(living.checked, true);
  fireEvent.click(kitchen);
  assert.equal(kitchen.checked, false, 'Kitchen hides the calendar page');
  assert.equal(householdDefault.checked, true);
  assert.equal(living.checked, true);
  assert.equal(living.disabled, false);
  fireEvent.click(householdDefault);
  assert.equal(householdDefault.checked, false, 'the household default can be hidden separately');
  assert.equal(living.checked, true);
  assert.equal(living.disabled, true, 'the last visible screen stays selected');

  await act(async () => {
    fireEvent.click(view.getByRole('button', { name: /Save pages/ }));
  });
  const next = saved[0] as any;
  const page = next.pages.find((item: any) => item.id === 'calendar');
  assert.equal(page.options.calendar.view, 'week');
  assert.deepEqual(page.visibleOnDisplays, ['living']);
});

test('the Page Manager hides turned-off modules and marks a display-hidden selected slot unavailable', () => {
  const active: ModuleId[] = ['calendar', 'chores', 'meals', 'groceries'];
  const modules = normalizeModuleState({
    version: 1,
    active,
    inactive: MODULE_IDS.filter((id) => !active.includes(id)),
  });
  const moduleVisibility = {
    version: 1 as const,
    profiles: {},
    displays: { kitchen: ['meals' as ModuleId] },
  };
  render(createElement(KioskStudioManager, {
    studio: studioWithKitchen(),
    moduleSettings: { modules, moduleVisibility, rewardsEnabled: true },
    onSave: async () => {},
    onNotify: () => {},
  }));
  const view = within(document.body);
  assert.match(view.getByRole('status').textContent ?? '', /turned off or hidden for this target/i);

  const openPage = (pageName: string, optionLabel: string) => {
    const nameInput = (view.getAllByLabelText('Page name') as HTMLInputElement[])
      .find((input) => input.value === pageName);
    assert.ok(nameInput, `${pageName} is in the editor`);
    const article = nameInput.closest('.studio-page') as HTMLElement;
    fireEvent.click(within(article).getByRole('button', { name: /Edit/ }));
    const select = within(article).getAllByRole('combobox')
      .find((candidate) => Array.from(candidate.querySelectorAll('option')).some((option) => (option.textContent ?? '').startsWith(optionLabel)));
    assert.ok(select, `the ${optionLabel} slot select is present`);
    return select as HTMLSelectElement;
  };

  const householdSelect = openPage('Family calendar', 'Full calendar');
  const householdOptions = Array.from(householdSelect.options).map((option) => option.textContent ?? '');
  assert.ok(householdOptions.includes('Full calendar'));
  assert.ok(householdOptions.includes('Chores & rewards'));
  assert.equal(householdOptions.some((label) => /Weather|Cookbook|Low stock|Family Frame|Bills|Budgets|Next trip/.test(label)), false);

  fireEvent.change(view.getByLabelText('Editing'), { target: { value: 'kitchen' } });
  const kitchenSelect = openPage('Kitchen', 'Meal plan');
  assert.equal(kitchenSelect.value, 'meals', 'the hidden selected module stays saved in the slot');
  assert.equal(kitchenSelect.selectedOptions[0]?.disabled, true);
  assert.match(kitchenSelect.selectedOptions[0]?.textContent ?? '', /turned off or hidden/i);
});

test('the Page Manager can limit a page to the only named display', async () => {
  const studio = studioWithKitchen();
  const saved: any[] = [];
  render(createElement(KioskStudioManager, {
    studio,
    onSave: async (next) => { saved.push(next); },
    onNotify: () => {},
  }));
  const view = within(document.body);
  const nameInput = (view.getAllByLabelText('Page name') as HTMLInputElement[])
    .find((input) => input.value === 'Family calendar');
  assert.ok(nameInput);
  const article = nameInput.closest('.studio-page') as HTMLElement;
  fireEvent.click(within(article).getByRole('button', { name: /Edit/ }));
  const householdDefault = within(article).getByRole('checkbox', { name: 'Household default' }) as HTMLInputElement;
  const kitchen = within(article).getByRole('checkbox', { name: 'Kitchen' }) as HTMLInputElement;
  assert.equal(householdDefault.checked, true);
  assert.equal(kitchen.checked, true);
  fireEvent.click(householdDefault);
  assert.equal(householdDefault.checked, false);
  assert.equal(kitchen.checked, true);
  assert.equal(kitchen.disabled, true, 'Kitchen is now the only visible screen');
  await act(async () => {
    fireEvent.click(view.getByRole('button', { name: /Save pages/ }));
  });
  const page = (saved[0] as any).pages.find((item: any) => item.id === 'calendar');
  assert.deepEqual(page.visibleOnDisplays, ['kitchen']);
});

function pageArticle(view: ReturnType<typeof within>, pageName: string): HTMLElement {
  const input = (view.getAllByLabelText('Page name') as HTMLInputElement[])
    .find((entry) => entry.value === pageName);
  assert.ok(input, `${pageName} is in the editor`);
  return input.closest('.studio-page') as HTMLElement;
}

test('the mounted Page Manager edits display, slide and panel text scaling independently', async () => {
  const { saved } = renderManager();
  const view = within(document.body);
  fireEvent.change(view.getByLabelText('Editing'), { target: { value: 'kitchen' } });
  const section = view.getByRole('region', { name: 'Display text scaling' });
  const slider = within(section).getByLabelText('Display text scale') as HTMLInputElement;
  assert.equal(slider.min, '75');
  assert.equal(slider.max, '200');
  assert.equal(slider.step, '5');
  assert.equal(slider.value, '100');

  fireEvent.click(within(section).getByRole('button', { name: /Across the Room/ }));
  assert.equal(slider.value, '130');
  assert.match(section.textContent ?? '', /Across the Room · 130%/);
  fireEvent.input(slider, { target: { value: '155' } });
  assert.equal(slider.value, '155');
  const heavy = within(section).getByRole('switch', { name: 'Increase font weight for this display' });
  assert.equal(heavy.getAttribute('aria-checked'), 'false');
  fireEvent.click(heavy);
  assert.equal(heavy.getAttribute('aria-checked'), 'true');

  const article = pageArticle(view, 'Kitchen');
  fireEvent.click(within(article).getByRole('button', { name: /Edit/ }));
  const slideScale = within(article).getByLabelText('Text scale for Kitchen') as HTMLSelectElement;
  assert.equal(slideScale.value, '');
  assert.match(slideScale.options[0]?.textContent ?? '', /Inherit display \(155%\)/);
  fireEvent.change(slideScale, { target: { value: '150' } });
  const slideWeight = within(article).getByLabelText('Font weight for Kitchen') as HTMLSelectElement;
  fireEvent.change(slideWeight, { target: { value: 'strong' } });
  const widgetScale = (within(article).getAllByLabelText(/Text scale for .* in /) as HTMLSelectElement[])[0]!;
  assert.match(widgetScale.options[0]?.textContent ?? '', /Inherit slide \(150%\)/);
  fireEvent.change(widgetScale, { target: { value: '170' } });

  await act(async () => {
    fireEvent.click(view.getByRole('button', { name: /Save pages/ }));
  });
  const next = saved[0] as any;
  const display = next.displays.find((entry: any) => entry.id === 'kitchen');
  assert.equal(display.textScale, 155);
  assert.equal(display.strongText, true);
  const page = display.pages.find((entry: any) => entry.id === 'kitchen');
  assert.equal(page.textScale, 150);
  assert.equal(page.strongText, true);
  assert.equal(page.moduleTextScales[0], 170);
  assert.ok(page.moduleTextScales.slice(1).every((scale: number | null) => scale === null));
  assert.equal(next.textScale, 100, 'the household default keeps its own text scaling');
  assert.equal(next.strongText, false);
  assert.ok(next.pages.every((entry: any) => entry.textScale === null && entry.strongText === null));
});

test('the mounted Page Manager keeps cloned displays independent and persists each scale', async () => {
  const studio = studioWithKitchen();
  studio.displays[0]!.textScale = 135;
  studio.displays[0]!.strongText = true;
  const { saved } = renderManager(studio);
  const view = within(document.body);
  fireEvent.change(view.getByLabelText('Editing'), { target: { value: 'kitchen' } });
  fireEvent.click(view.getByRole('button', { name: /Add display/ }));
  assert.equal((view.getByLabelText('Editing') as HTMLSelectElement).value, 'display');
  const section = view.getByRole('region', { name: 'Display text scaling' });
  const slider = within(section).getByLabelText('Display text scale') as HTMLInputElement;
  assert.equal(slider.value, '135', 'the new display starts with the edited display scale');
  assert.equal(
    within(section).getByRole('switch', { name: 'Increase font weight for this display' }).getAttribute('aria-checked'),
    'true',
  );
  fireEvent.input(slider, { target: { value: '95' } });
  await act(async () => {
    fireEvent.click(view.getByRole('button', { name: /Save pages/ }));
  });
  const next = saved[0] as any;
  assert.equal(next.displays.find((entry: any) => entry.id === 'kitchen').textScale, 135);
  assert.equal(next.displays.find((entry: any) => entry.id === 'kitchen').strongText, true);
  assert.equal(next.displays.find((entry: any) => entry.id === 'display').textScale, 95);
  assert.equal(next.displays.find((entry: any) => entry.id === 'display').strongText, true);
});

test('the mounted Page Manager previews draft text live and restores inherited defaults', async () => {
  const studio = studioWithKitchen();
  const kitchen = studio.displays[0]!;
  kitchen.textScale = 130;
  kitchen.strongText = true;
  const page = kitchen.pages[0]!;
  const slots = layoutSlots(page.layout).length;
  page.textScale = null;
  page.strongText = null;
  page.moduleTextScales = Array.from({ length: slots }, (_, index) => index === 0 ? 170 : null);
  const { saved } = renderManager(studio);
  const view = within(document.body);
  fireEvent.change(view.getByLabelText('Editing'), { target: { value: 'kitchen' } });

  const article = pageArticle(view, 'Kitchen');
  fireEvent.click(within(article).getByRole('button', { name: /Edit/ }));
  fireEvent.click(within(article).getByRole('button', { name: /Preview this page/ }));
  const dialog = view.getByRole('dialog');
  const frame = within(dialog).getByTitle('Kiosk page preview') as HTMLIFrameElement;
  assert.equal(
    frame.getAttribute('src'),
    previewUrl(page.id, 'kitchen', null, {
      pageScale: 130,
      strongText: true,
      widgetScales: Array.from({ length: slots }, (_, index) => index === 0 ? 170 : 130),
    }),
    'preview carries the saved display and widget text settings',
  );

  const section = view.getByRole('region', { name: 'Display text scaling' });
  fireEvent.click(within(section).getByRole('button', { name: /Extra Large/ }));
  assert.equal((within(section).getByLabelText('Display text scale') as HTMLInputElement).value, '150');
  const live = new URL(frame.getAttribute('src')!, 'http://localhost');
  assert.equal(live.searchParams.get('textScale'), '150');
  assert.equal(live.searchParams.get('strongText'), '1');
  assert.equal(live.searchParams.get('widgetScales'), ['170', ...Array(slots - 1).fill('150')].join('.'));
  fireEvent.click(within(section).getByRole('switch', { name: 'Increase font weight for this display' }));
  const normalWeight = new URL(frame.getAttribute('src')!, 'http://localhost');
  assert.equal(normalWeight.searchParams.get('strongText'), '0');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close preview' }));

  fireEvent.click(within(article).getByRole('button', { name: /Use display defaults/ }));
  assert.equal((within(article).getByLabelText('Text scale for Kitchen') as HTMLSelectElement).value, '');
  assert.equal((within(article).getByLabelText('Font weight for Kitchen') as HTMLSelectElement).value, '');
  fireEvent.click(within(section).getByRole('button', { name: 'Restore defaults' }));
  assert.equal((within(section).getByLabelText('Display text scale') as HTMLInputElement).value, '100');
  assert.equal(
    within(section).getByRole('switch', { name: 'Increase font weight for this display' }).getAttribute('aria-checked'),
    'false',
  );
  await act(async () => {
    fireEvent.click(view.getByRole('button', { name: /Save pages/ }));
  });
  const next = saved[0] as any;
  const savedDisplay = next.displays.find((entry: any) => entry.id === 'kitchen');
  assert.equal(savedDisplay.textScale, 100);
  assert.equal(savedDisplay.strongText, false);
  const savedPage = savedDisplay.pages.find((entry: any) => entry.id === 'kitchen');
  assert.equal(savedPage.textScale, null);
  assert.equal(savedPage.strongText, null);
  assert.ok(savedPage.moduleTextScales.every((scale: number | null) => scale === null));
});
