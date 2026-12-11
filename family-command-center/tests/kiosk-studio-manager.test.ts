import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { JSDOM } from 'jsdom';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { KioskStudioManager } from '../web/src/components/KioskStudioManager.js';
import { defaultKioskStudio, presetPage } from '../shared/kiosk-studio.js';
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
  const frame = within(dialog).getByTitle('Kiosk page preview') as HTMLIFrameElement;
  assert.equal(frame.getAttribute('src'), previewUrl(page.id, 'kitchen'));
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
