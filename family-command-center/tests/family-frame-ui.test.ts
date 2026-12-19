import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createElement } from 'react';
import { JSDOM } from 'jsdom';
import type { FrameScreen } from '../shared/frame.js';

// FamilyFrameSettings imports shared UI modules that load CSS for Vite. Node's
// test runner does not load CSS, so answer that side-effect import with an empty module.
registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    return nextLoad(url, context);
  },
});

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/settings?section=frame',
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
const { FamilyFrameSettings } = await import('../web/src/components/FamilyFrameSettings.js');
const { tvDeletePlan, tvScreenDeletePath } = await import('../web/src/lib/tv-delete.js');

const defaultScreen: FrameScreen = {
  key: 'tv-hall',
  name: 'Hallway TV',
  albumId: null,
  albumName: null,
  startOnPhotos: false,
  idleMinutes: 0,
  slideshowSeconds: 12,
  interactionMode: 'display',
  pinInput: 'hybrid',
  kioskLocked: true,
  lastSeenAt: null,
};

let screens: FrameScreen[] = [];
let albums: { id: string; name: string; approvalRequired: boolean; photoCount: number; pendingCount: number; createdAt: string; updatedAt: string }[] = [];
let confirmCalls: string[] = [];
let confirmResult = true;
let deleteCalls: string[] = [];
let putCalls: string[] = [];
let putBodies: Record<string, unknown>[] = [];
let albumPhotos: Record<string, unknown>[] = [];
let storageSettings = { maxPhotoBytes: 12 * 1024 * 1024, maxTotalBytes: 2 * 1024 * 1024 * 1024, usedBytes: 0 };
let storagePuts: Record<string, unknown>[] = [];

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
      id: 'household-1', name: 'Test Home', timezone: 'America/Denver', rev: 1, settings: {},
    },
    profiles: [],
    loginProfiles: [],
    me: { id: 'profile-1', displayName: 'Admin', role: 'admin', active: true },
    permissions: { manage_household: true },
    device: 'web',
    readOnly: false,
    financesLocked: false,
  };
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? 'GET';
  if (url === '/api/bootstrap') return respond(bootstrap());
  if (url === '/api/sync/state') return respond({ rev: 1 });
  if (url === '/api/frame/invites') return respond({ invites: [] });
  if (url === '/api/frame/albums' && method === 'GET') return respond({ albums });
  if (url.startsWith('/api/frame/albums/') && method === 'GET') {
    const id = decodeURIComponent(url.slice('/api/frame/albums/'.length));
    const album = albums.find((entry) => entry.id === id);
    return respond({ album: album ?? null, photos: albumPhotos });
  }
  if (url === '/api/frame/storage' && method === 'GET') return respond(storageSettings);
  if (url === '/api/frame/storage' && method === 'PUT') {
    const body = JSON.parse(String(init?.body ?? '{}')) as Partial<typeof storageSettings>;
    storagePuts.push(body);
    storageSettings = { ...storageSettings, ...body };
    return respond(storageSettings);
  }
  if (url === '/api/frame/device' && method === 'PUT') {
    putCalls.push(url);
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    putBodies.push(body);
    return respond({
      key: String(body.key ?? ''),
      name: String(body.name ?? ''),
      albumId: (body.albumId as string | null | undefined) ?? null,
      startOnPhotos: false,
      idleMinutes: 0,
      slideshowSeconds: 12,
      interactionMode: 'display',
      pinInput: 'hybrid',
      kioskLocked: false,
      lastSeenAt: null,
      ...body,
    });
  }
  if (url.startsWith('/api/frame/device?')) {
    const key = new URLSearchParams(url.split('?')[1] ?? '').get('key') ?? '';
    return respond({
      key,
      name: '',
      albumId: null,
      startOnPhotos: false,
      idleMinutes: 0,
      slideshowSeconds: 12,
      interactionMode: 'display',
      pinInput: 'hybrid',
      kioskLocked: false,
      lastSeenAt: null,
    });
  }
  if (url === '/api/frame/devices' && method === 'GET') return respond({ screens });
  if (url.startsWith('/api/frame/devices/') && method === 'DELETE') {
    deleteCalls.push(url);
    const key = decodeURIComponent(url.slice('/api/frame/devices/'.length));
    screens = screens.filter((screen) => screen.key !== key);
    return respond({ ok: true });
  }
  return respond({ error: 'not_found', message: `Not found: ${url}` }, 404);
}) as typeof fetch;

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  dom.window.localStorage.clear();
  albumPhotos = [];
  storageSettings = { maxPhotoBytes: 12 * 1024 * 1024, maxTotalBytes: 2 * 1024 * 1024 * 1024, usedBytes: 0 };
  storagePuts = [];
});
after(() => dom.window.close());

test('a manager confirms before deleting a TV screen in Family Frame', async () => {
  screens = [defaultScreen];
  albums = [];
  confirmCalls = [];
  deleteCalls = [];
  putCalls = [];
  putBodies = [];
  confirmResult = false;
  Object.defineProperty(dom.window, 'confirm', {
    configurable: true,
    writable: true,
    value: (message: string) => {
      confirmCalls.push(message);
      return confirmResult;
    },
  });

  const view = render(
    createElement(AppProvider, null,
      createElement(MemoryRouter, null, createElement(FamilyFrameSettings)),
    ),
  );

  const button = await view.findByRole('button', { name: /Delete Hallway TV/i });
  fireEvent.click(button);
  assert.equal(confirmCalls.length, 1);
  assert.match(confirmCalls[0] ?? '', /Hallway TV/);
  assert.match(confirmCalls[0] ?? '', /signs that TV out and removes its screen settings/i);
  assert.equal(deleteCalls.length, 0, 'cancel keeps the TV');
  assert.ok(view.getByDisplayValue('Hallway TV'));

  confirmResult = true;
  fireEvent.click(view.getByRole('button', { name: /Delete Hallway TV/i }));
  await waitFor(() => assert.equal(deleteCalls.length, 1));
  assert.equal(deleteCalls[0], '/api/frame/devices/tv-hall');
  await waitFor(() => {
    assert.equal(view.queryByDisplayValue('Hallway TV'), null);
    assert.match(document.body.textContent ?? '', /No screens yet/);
  });
});

test('deleting the screen this browser uses clears its identity so the next album change does not recreate it', async () => {
  const currentKey = 'tv-kitchen-screen';
  dom.window.localStorage.setItem('fcc.frame.device', currentKey);
  screens = [{ ...defaultScreen, key: currentKey, name: 'Kitchen TV' }];
  albums = [
    { id: 'alb-1', name: 'Family', approvalRequired: false, photoCount: 0, pendingCount: 0, createdAt: '2026-12-17T12:00:00.000Z', updatedAt: '2026-12-17T12:00:00.000Z' },
    { id: 'alb-2', name: 'Holiday', approvalRequired: false, photoCount: 0, pendingCount: 0, createdAt: '2026-12-17T12:00:00.000Z', updatedAt: '2026-12-17T12:00:00.000Z' },
  ];
  deleteCalls = [];
  putCalls = [];
  putBodies = [];
  confirmCalls = [];
  confirmResult = true;
  Object.defineProperty(dom.window, 'confirm', {
    configurable: true,
    writable: true,
    value: (message: string) => {
      confirmCalls.push(message);
      return confirmResult;
    },
  });

  const view = render(
    createElement(AppProvider, null,
      createElement(MemoryRouter, null, createElement(FamilyFrameSettings)),
    ),
  );
  await view.findByLabelText('Album shown on this screen');
  fireEvent.click(view.getByRole('button', { name: /Delete Kitchen TV/i }));
  await waitFor(() => {
    assert.equal(deleteCalls.length, 1);
    assert.equal(dom.window.localStorage.getItem('fcc.frame.device'), null);
  });
  const select = view.getByLabelText('Album shown on this screen') as HTMLSelectElement;
  fireEvent.change(select, { target: { value: 'alb-2' } });
  await waitFor(() => assert.equal(select.value, 'alb-2'));
  assert.equal(putCalls.length, 0, 'changing the album does not put the deleted screen back');
});

test('a manager unlocks a tablet kiosk from the TV screens list', async () => {
  screens = [{ ...defaultScreen, key: 'tablet-hall', name: 'Hallway tablet', kioskLocked: true }];
  albums = [];
  confirmCalls = [];
  putCalls = [];
  putBodies = [];
  confirmResult = true;
  Object.defineProperty(dom.window, 'confirm', {
    configurable: true,
    writable: true,
    value: (message: string) => {
      confirmCalls.push(message);
      return confirmResult;
    },
  });

  const view = render(
    createElement(AppProvider, null,
      createElement(MemoryRouter, null, createElement(FamilyFrameSettings)),
    ),
  );
  const unlock = await view.findByRole('button', { name: /Unlock Hallway tablet/i });
  fireEvent.click(unlock);
  await waitFor(() => assert.equal(putBodies.length, 1));
  assert.equal(putBodies[0]?.key, 'tablet-hall');
  assert.equal(putBodies[0]?.kioskLocked, false);
  assert.match(confirmCalls[0] ?? '', /Hallway tablet/);
  await waitFor(() => assert.equal(view.queryByDisplayValue('Hallway tablet'), null));
});

test('a manager saves configurable storage limits from Family Frame advanced settings', async () => {
  albums = [{
    id: 'alb-family', name: 'Family', approvalRequired: false, photoCount: 0, pendingCount: 0,
    createdAt: '2026-12-17T12:00:00.000Z', updatedAt: '2026-12-17T12:00:00.000Z',
  }];
  storagePuts = [];
  putCalls = [];
  putBodies = [];
  const view = render(
    createElement(AppProvider, null,
      createElement(MemoryRouter, null, createElement(FamilyFrameSettings)),
    ),
  );
  const albumSelect = await view.findByLabelText('Album shown on this screen');
  fireEvent.change(albumSelect, { target: { value: 'alb-family' } });
  await waitFor(() => assert.match(document.body.textContent ?? '', /Photos in Family/));
  const advanced = view.getByRole('switch', { name: 'Advanced settings' });
  fireEvent.click(advanced);
  await waitFor(() => assert.match(document.body.textContent ?? '', /Photo storage limits/));
  const photoLimit = view.getByLabelText('Largest photo limit in MB') as HTMLInputElement;
  const totalLimit = view.getByLabelText('Total photo storage limit in MB') as HTMLInputElement;
  await waitFor(() => {
    assert.equal(photoLimit.value, '12');
    assert.equal(totalLimit.value, '2048');
  });
  fireEvent.change(photoLimit, { target: { value: '20' } });
  fireEvent.change(totalLimit, { target: { value: '1500' } });
  fireEvent.click(view.getByRole('button', { name: 'Save limits' }));
  await waitFor(() => assert.equal(storagePuts.length, 1));
  assert.deepEqual(storagePuts[0], {
    maxPhotoBytes: 20 * 1024 * 1024,
    maxTotalBytes: 1500 * 1024 * 1024,
  });
});

test('a manager sees prepared thumbnails and dropping a wrong file shows a clear retryable error', async () => {
  albums = [{
    id: 'alb-family', name: 'Family', approvalRequired: false, photoCount: 1, pendingCount: 0,
    createdAt: '2026-12-17T12:00:00.000Z', updatedAt: '2026-12-17T12:00:00.000Z',
  }];
  albumPhotos = [{
    id: 'photo-1', albumId: 'alb-family', status: 'approved', guestName: null,
    uploadedAt: '2026-12-17T12:00:00.000Z', bytes: 2048, width: 48, height: 32,
    fileUrl: '/api/frame/photos/photo-1/file?v=t',
    thumbnailUrl: '/api/frame/photos/photo-1/file?v=t&variant=thumbnail',
    displayUrl: '/api/frame/photos/photo-1/file?v=t&variant=display',
  }];
  putCalls = [];
  putBodies = [];

  const view = render(
    createElement(AppProvider, null,
      createElement(MemoryRouter, null, createElement(FamilyFrameSettings)),
    ),
  );
  const albumSelect = await view.findByLabelText('Album shown on this screen');
  fireEvent.change(albumSelect, { target: { value: 'alb-family' } });
  await waitFor(() => assert.match(document.body.textContent ?? '', /Photos in Family/));
  const thumbnail = document.querySelector('.frame-grid img') as HTMLImageElement | null;
  assert.ok(thumbnail, 'the album shows its photo');
  assert.equal(thumbnail.getAttribute('src'), '/api/frame/photos/photo-1/file?v=t&variant=thumbnail');

  const dropRoot = document.querySelector('.frame-settings') as HTMLElement;
  const badFile = new dom.window.File(['not a photo'], 'notes.txt', { type: 'text/plain' });
  const dataTransfer = { types: ['Files'], files: [badFile], dropEffect: 'copy' };
  fireEvent.dragEnter(dropRoot, { dataTransfer });
  assert.match(document.body.textContent ?? '', /Drop photos to add them to Family/);
  fireEvent.drop(dropRoot, { dataTransfer });
  await waitFor(() => assert.match(document.body.textContent ?? '', /Use a JPEG or PNG photo\./));
  assert.ok(view.getByRole('button', { name: 'Retry notes.txt' }), 'a failed upload keeps a Retry control');
  assert.equal(document.querySelector('.frame-dropzone'), null, 'the drop overlay closes after dropping');
});

test('TV delete plans use screen deletion for managers and sign-out for other owners', () => {
  const manager = { id: 's1', device: 'tv', deviceKey: 'tv-hall' };
  assert.deepEqual(tvDeletePlan('parent', manager), {
    deleteTv: true, screenKey: 'tv-hall', path: '/api/frame/devices/tv-hall', label: 'Delete TV',
  });
  assert.equal(tvScreenDeletePath('a/b'), '/api/frame/devices/a%2Fb');
  assert.deepEqual(tvDeletePlan('child', manager), {
    deleteTv: false, screenKey: null, path: '/api/devices/s1', label: 'Sign out',
  });
  assert.deepEqual(tvDeletePlan('admin', { id: 's2', device: 'tv', deviceKey: null }), {
    deleteTv: true, screenKey: null, path: '/api/devices/s2', label: 'Delete TV',
  });
  assert.deepEqual(tvDeletePlan('admin', { id: 's3', device: 'web', deviceKey: null }), {
    deleteTv: false, screenKey: null, path: '/api/devices/s3', label: 'Sign out',
  });
});
