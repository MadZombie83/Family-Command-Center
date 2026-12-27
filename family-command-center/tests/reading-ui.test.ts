import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { JSDOM } from 'jsdom';

/**
 * The reading row is the one place where a family member changes a page.
 * These checks keep the labels, error text and keyboard focus wired after a
 * refactor. The server and Carribrary behaviour is covered in reading.test.ts.
 *
 * The DOM must exist before React DOM is imported. Otherwise React falls back
 * to its old propertychange input polyfill, which jsdom does not implement.
 */
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/reading',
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

// Keep React's short focus timer, but let the toast timer expire now instead of
// holding the test process open for 6.5 seconds.
const realSetTimeout = dom.window.setTimeout.bind(dom.window);
(dom.window as unknown as { setTimeout: typeof setTimeout }).setTimeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
  if (!delay || delay < 100) return realSetTimeout(callback, delay, ...args);
  return 0;
}) as typeof setTimeout;

const { act, cleanup, fireEvent, render, waitFor, within } = await import('@testing-library/react');
const { MemoryRouter } = await import('react-router-dom');
const { AppProvider } = await import('../web/src/lib/store.js');
const { ReadingPage } = await import('../web/src/pages/Reading.js');
const { ReaderLinkSettings } = await import('../web/src/components/ReaderLinkSettings.js');

let progressFails = false;
let currentPage = 142;
let progressCalls = 0;
let readingLinked = true;
let linkError = '';
let linkSucceeds = false;
let readingRefreshError = '';
let readingCalls = 0;
let linkCalls = 0;
let linkGate: Promise<void> | null = null;
let previewBody: typeof PREVIEW;

const PREVIEW = {
  previewId: 'preview-1',
  expiresAt: '2026-12-09T12:10:00.000Z',
  serverUrl: 'https://library.example',
  libraryName: 'Test Library',
  reader: { id: 'reader-1', name: 'Reader' },
  profile: { id: 'profile-1', name: 'Reader' },
  grants: { progress: true, ratings: false, goal: false, loans: false, holds: false },
  progressConsent: true,
  openInCarribrary: 'https://library.example/account',
};

const TITLE = 'The Long Way to a Small, Angry Planet';
const ENTRY = {
  entryId: 'entry-1',
  copyId: 'copy-1',
  title: TITLE,
  author: 'Becky Chambers',
  coverUrl: 'https://covers.example/cover.jpg',
  status: 'reading',
  currentPage: 142,
  totalPages: 518,
  revision: 2,
  dueDate: '2026-12-20',
  updatedAt: '2026-12-09T12:00:00.000Z',
  finishedAt: '',
  rating: 4,
  startedDate: '2026-12-01',
  sessions: [],
};

function respond(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function readingStatus() {
  if (!readingLinked) return { linked: false, status: 'unlinked' };
  return {
    linked: true,
    status: 'active',
    serverUrl: 'https://library.example',
    libraryName: 'Test Library',
    reader: { id: 'reader-1', name: 'Reader' },
    profile: { id: 'profile-1', name: 'Reader' },
    lastSyncAt: '2026-12-09T12:00:00.000Z',
    year: 2026,
    annualGoal: 24,
    completedThisYear: 7,
    entries: [{ ...ENTRY, currentPage }],
    loans: [],
    holds: [],
    pending: [],
  };
}

function bootstrap() {
  return {
    version: 'test',
    serverTime: '2026-12-09T12:00:00.000Z',
    setupRequired: false,
    brandingName: 'Test Home',
    household: {
      id: 'household-1',
      name: 'Test Home',
      timezone: 'America/Denver',
      rev: 1,
      settings: {},
    },
    profiles: [],
    loginProfiles: [],
    me: { id: 'profile-1', displayName: 'Reader', role: 'admin', active: true },
    permissions: {},
    device: 'web',
    readOnly: false,
    financesLocked: false,
  };
}

beforeEach(() => {
  progressFails = false;
  currentPage = 142;
  progressCalls = 0;
  readingLinked = true;
  linkError = '';
  linkSucceeds = false;
  readingRefreshError = '';
  readingCalls = 0;
  linkCalls = 0;
  linkGate = null;
  previewBody = PREVIEW;
  dom.window.localStorage.clear();
  document.body.innerHTML = '';

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === '/api/bootstrap') return respond(bootstrap());
    if (path === '/api/reading') {
      readingCalls += 1;
      if (readingRefreshError) return respond({ error: 'refresh_failed', message: readingRefreshError }, 500);
      return respond(readingStatus());
    }
    if (path === '/api/reading/link/preview') return respond(previewBody);
    if (path === '/api/reading/link') {
      linkCalls += 1;
      if (linkGate) await linkGate;
      if (linkSucceeds) {
        readingLinked = true;
        return respond({ linked: true });
      }
      return respond({ error: 'link_failed', message: linkError || 'That link could not be saved.' }, 409);
    }
    if (path === '/api/reading/progress') {
      progressCalls += 1;
      if (progressFails) {
        return respond({ error: 'Reading progress changed in Carribrary.', message: 'Reading progress changed in Carribrary.' }, 409);
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as { currentPage?: number };
      currentPage = body.currentPage ?? currentPage;
      return respond({ committed: true, entry: { ...ENTRY, currentPage } });
    }
    if (path === '/api/sync/state') return respond({ rev: 1 });
    return respond({ error: 'not found' }, 404);
  };
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

after(() => {
  dom.window.close();
});

async function renderReading() {
  render(
    createElement(AppProvider, null,
      createElement(MemoryRouter, null, createElement(ReadingPage)),
    ),
  );
  const group = await waitFor(
    () => within(document.body).getByRole('group', { name: TITLE }),
    { timeout: 3000 },
  );
  return { scope: within(group), element: group };
}

test('the reading row names its fields, progress and help', async () => {
  const { scope: row, element } = await renderReading();
  assert.ok(row.getByRole('heading', { level: 3, name: TITLE }));
  const openCarribrary = document.querySelector('a[href="https://library.example"]') as HTMLAnchorElement | null;
  assert.ok(openCarribrary, 'My Reading links to the configured Carribrary address');
  assert.match(openCarribrary.textContent ?? '', /Open Carribrary/);
  assert.equal(openCarribrary.target, '_blank');
  assert.match(openCarribrary.rel, /noopener/);

  const cover = element.querySelector('img.reading-cover');
  assert.ok(cover, 'the Carribrary cover is shown beside the title');
  assert.equal(cover.getAttribute('alt'), '', 'the title next to it names the book');
  assert.match(cover.getAttribute('src') ?? '', /^\/api\/reading\/cover\/entry-1\?v=2$/);
  const shelfHead = element.closest('.panel')?.querySelector('.panel__head');
  assert.ok(shelfHead, 'the linked shelf has a header');
  assert.match(shelfHead.textContent ?? '', /Test Library/, 'the library name stays beside its mark');
  const mark = shelfHead.querySelector('.panel__icon img');
  assert.ok(mark, 'the connected library mark sits in the shelf corner');
  assert.equal(mark.getAttribute('src'), '/api/reading/library-icon?v=2');
  assert.equal(mark.getAttribute('alt'), '', 'the library name gives the mark its meaning');
  assert.equal(document.querySelector('.reading-library-chip'), null, 'the clipped page-header chip is gone');
  fireEvent.error(mark);
  await waitFor(() => assert.equal(shelfHead.querySelector('.panel__icon img'), null));
  assert.match(shelfHead.textContent ?? '', /Test Library/, 'a missing library mark leaves the name in place');
  assert.ok(shelfHead.querySelector('.reading-library-mark__fallback'), 'a book symbol replaces a missing mark');

  const current = row.getByLabelText(`Current page for ${TITLE}`) as HTMLInputElement;
  const total = row.getByLabelText(`Total pages for ${TITLE}`) as HTMLInputElement;
  assert.equal(current.value, '142');
  assert.equal(total.value, '518');
  assert.equal(current.closest('label')?.querySelector('span')?.textContent, 'Current page');
  assert.equal(total.closest('label')?.querySelector('span')?.textContent, 'Total pages');

  const help = row.getByText(/checked before every save/);
  assert.ok(help.id, 'the help text has an id');
  assert.ok((current.getAttribute('aria-describedby') ?? '').split(' ').includes(help.id));
  assert.ok((total.getAttribute('aria-describedby') ?? '').split(' ').includes(help.id));
  assert.equal(current.getAttribute('aria-invalid'), null);
  assert.equal(total.getAttribute('aria-invalid'), null);

  const progress = row.getByRole('progressbar', { name: `Reading progress for ${TITLE}` });
  assert.equal(progress.getAttribute('aria-valuemin'), '0');
  assert.equal(progress.getAttribute('aria-valuemax'), '100');
  assert.equal(progress.getAttribute('aria-valuenow'), '27');
  assert.equal(progress.getAttribute('aria-valuetext'), '142 of 518 pages, 27%');
});

test('the reading row announces a page error and keeps focus on the field', async () => {
  const { scope: row } = await renderReading();
  const current = row.getByLabelText(`Current page for ${TITLE}`) as HTMLInputElement;
  const save = row.getByRole('button', { name: 'Save page' }) as HTMLButtonElement;
  current.focus();
  fireEvent.change(current, { target: { value: '600' } });

  const alert = await row.findByRole('alert');
  assert.equal(alert.textContent, 'The current page cannot be after the last page.');
  assert.equal(current.getAttribute('aria-invalid'), 'true');
  assert.ok((current.getAttribute('aria-describedby') ?? '').split(' ').includes(alert.id));
  assert.equal(save.disabled, true);
  assert.equal(document.activeElement, current);
});

test('a failed save keeps its error visible and returns focus to Save', async () => {
  const { scope: row, element } = await renderReading();
  const current = row.getByLabelText(`Current page for ${TITLE}`) as HTMLInputElement;
  const save = row.getByRole('button', { name: 'Save page' }) as HTMLButtonElement;
  progressFails = true;
  current.focus();
  fireEvent.change(current, { target: { value: '150' } });
  await waitFor(() => assert.equal(current.value, '150'));
  save.focus();
  fireEvent.click(save);

  const alert = await row.findByRole('alert');
  assert.equal(alert.textContent, 'Reading progress changed in Carribrary.');
  await waitFor(() => assert.equal(document.activeElement, save));
  assert.equal(save.disabled, false);
  assert.equal(element.getAttribute('aria-busy'), 'false');
  assert.equal(current.value, '150', 'a refresh does not discard the page the reader entered');
  assert.equal(progressCalls, 1);
});

test('a failed link confirmation keeps its error in the preview and returns focus', async () => {
  readingLinked = false;
  linkError = 'Carribrary rejected the link. The code may have expired.';
  render(
    createElement(AppProvider, null,
      createElement(MemoryRouter, null, createElement(ReaderLinkSettings)),
    ),
  );
  const view = within(document.body);
  const server = await waitFor(() => view.getByLabelText('Carribrary server') as HTMLInputElement);
  const code = view.getByLabelText('One-time code') as HTMLInputElement;
  fireEvent.change(server, { target: { value: 'https://library.example' } });
  fireEvent.change(code, { target: { value: 'ABCD1234' } });
  fireEvent.click(view.getByRole('button', { name: 'Check code' }));

  const region = await view.findByRole('region', { name: 'Confirm Carribrary connection' });
  const confirm = within(region).getByRole('button', { name: 'Link this reader' }) as HTMLButtonElement;
  const cancel = within(region).getByRole('button', { name: 'Cancel' }) as HTMLButtonElement;
  await waitFor(() => assert.equal(document.activeElement, region));

  let releaseLink = () => {};
  linkGate = new Promise<void>((resolve) => { releaseLink = resolve; });
  fireEvent.click(confirm);
  await waitFor(() => assert.equal(cancel.disabled, true));
  fireEvent.click(cancel);
  assert.equal(view.getByRole('region', { name: 'Confirm Carribrary connection' }), region, 'Cancel cannot remove the panel while the link is in flight');
  releaseLink();
  linkGate = null;

  const alert = await within(region).findByRole('alert');
  assert.equal(alert.textContent, 'Carribrary rejected the link. The code may have expired.');
  await waitFor(() => assert.equal(document.activeElement, confirm));
  assert.equal(view.getByRole('region', { name: 'Confirm Carribrary connection' }), region);
  assert.equal(within(region).getByRole('alert'), alert);
  assert.equal(confirm.getAttribute('aria-describedby'), alert.id);
  assert.equal(confirm.disabled, false);
});

test('a successful link closes the panel and focuses the section title', async () => {
  readingLinked = false;
  linkSucceeds = true;
  render(
    createElement(AppProvider, null,
      createElement(MemoryRouter, null, createElement(ReaderLinkSettings)),
    ),
  );
  const view = within(document.body);
  const server = await waitFor(() => view.getByLabelText('Carribrary server') as HTMLInputElement);
  const code = view.getByLabelText('One-time code') as HTMLInputElement;
  fireEvent.change(server, { target: { value: 'https://library.example' } });
  fireEvent.change(code, { target: { value: 'ABCD1234' } });
  fireEvent.click(view.getByRole('button', { name: 'Check code' }));

  const region = await view.findByRole('region', { name: 'Confirm Carribrary connection' });
  const callsBefore = readingCalls;
  await act(async () => {
    fireEvent.click(within(region).getByRole('button', { name: 'Link this reader' }));
  });

  await waitFor(() => assert.equal(view.queryByRole('region', { name: 'Confirm Carribrary connection' }), null));
  await waitFor(() => assert.equal(document.activeElement, view.getByRole('heading', { name: 'Carribrary reading' })));
  assert.equal(linkCalls, 1);
  assert.equal(readingCalls, callsBefore + 1, 'a successful link refreshes the reading list once');
  assert.ok(view.getByRole('link', { name: 'My Reading' }));
});

test('Retry refresh closes the panel without sending a second link request', async () => {
  readingLinked = false;
  linkSucceeds = true;
  render(
    createElement(AppProvider, null,
      createElement(MemoryRouter, null, createElement(ReaderLinkSettings)),
    ),
  );
  const view = within(document.body);
  const server = await waitFor(() => view.getByLabelText('Carribrary server') as HTMLInputElement);
  const code = view.getByLabelText('One-time code') as HTMLInputElement;
  fireEvent.change(server, { target: { value: 'https://library.example' } });
  fireEvent.change(code, { target: { value: 'ABCD1234' } });
  fireEvent.click(view.getByRole('button', { name: 'Check code' }));

  const region = await view.findByRole('region', { name: 'Confirm Carribrary connection' });
  const confirm = within(region).getByRole('button', { name: 'Link this reader' }) as HTMLButtonElement;
  const callsBefore = readingCalls;
  readingRefreshError = 'Reading list unavailable.';
  fireEvent.click(confirm);
  await within(region).findByRole('alert');
  await waitFor(() => assert.equal(document.activeElement, confirm));
  assert.equal(within(region).getByRole('button', { name: 'Retry refresh' }), confirm);
  assert.equal(linkCalls, 1);
  assert.equal(readingCalls, callsBefore + 1);

  readingRefreshError = '';
  await act(async () => {
    fireEvent.click(confirm);
  });

  await waitFor(() => assert.equal(view.queryByRole('region', { name: 'Confirm Carribrary connection' }), null));
  await waitFor(() => assert.equal(document.activeElement, view.getByRole('heading', { name: 'Carribrary reading' })));
  assert.equal(linkCalls, 1, 'retry refresh does not send a second link request');
  assert.equal(readingCalls, callsBefore + 2, 'retry refresh requests the reading list again');
});

test('a failed reading refresh after linking keeps its error and returns focus', async () => {
  readingLinked = false;
  linkSucceeds = true;
  render(
    createElement(AppProvider, null,
      createElement(MemoryRouter, null, createElement(ReaderLinkSettings)),
    ),
  );
  const view = within(document.body);
  const server = await waitFor(() => view.getByLabelText('Carribrary server') as HTMLInputElement);
  const code = view.getByLabelText('One-time code') as HTMLInputElement;
  fireEvent.change(server, { target: { value: 'https://library.example' } });
  fireEvent.change(code, { target: { value: 'ABCD1234' } });
  fireEvent.click(view.getByRole('button', { name: 'Check code' }));

  const region = await view.findByRole('region', { name: 'Confirm Carribrary connection' });
  const confirm = within(region).getByRole('button', { name: 'Link this reader' }) as HTMLButtonElement;
  readingRefreshError = 'Reading list unavailable.';
  fireEvent.click(confirm);

  const alert = await within(region).findByRole('alert');
  assert.equal(alert.textContent, 'The link was saved, but the reading list did not refresh. Reading list unavailable.');
  await waitFor(() => assert.equal(document.activeElement, confirm));
  assert.equal(view.getByRole('region', { name: 'Confirm Carribrary connection' }), region);
  assert.equal(within(region).getByRole('button', { name: 'Retry refresh' }), confirm);
  assert.equal(confirm.getAttribute('aria-describedby'), alert.id);
  assert.equal(confirm.disabled, false);
  assert.equal(linkCalls, 1);
});

test('a successful save clears the old error and keeps focus on Save', async () => {
  const { scope: row } = await renderReading();
  const current = row.getByLabelText(`Current page for ${TITLE}`) as HTMLInputElement;
  const save = row.getByRole('button', { name: 'Save page' }) as HTMLButtonElement;

  progressFails = true;
  current.focus();
  fireEvent.change(current, { target: { value: '150' } });
  await waitFor(() => assert.equal(current.value, '150'));
  save.focus();
  fireEvent.click(save);
  await row.findByRole('alert');
  await waitFor(() => assert.equal(save.disabled, false));

  progressFails = false;
  save.focus();
  fireEvent.click(save);
  await waitFor(() => assert.equal(row.queryByRole('alert'), null));
  await waitFor(() => assert.equal(document.activeElement, save));
  assert.equal(progressCalls, 2);
  assert.equal(current.value, '150');
});

test('a preview without progress consent shows Open in Carribrary and refuses to link', async () => {
  readingLinked = false;
  previewBody = {
    ...PREVIEW,
    grants: { progress: false, ratings: false, goal: false, loans: false, holds: false },
    progressConsent: false,
  };
  render(
    createElement(AppProvider, null,
      createElement(MemoryRouter, null, createElement(ReaderLinkSettings)),
    ),
  );
  const view = within(document.body);
  const server = await waitFor(() => view.getByLabelText('Carribrary server') as HTMLInputElement);
  const code = view.getByLabelText('One-time code') as HTMLInputElement;
  fireEvent.change(server, { target: { value: 'https://library.example' } });
  fireEvent.change(code, { target: { value: 'ABCD1234' } });
  fireEvent.click(view.getByRole('button', { name: 'Check code' }));

  const region = await view.findByRole('region', { name: 'Confirm Carribrary connection' });
  assert.match(region.textContent ?? '', /has not allowed progress sharing/i);
  assert.match(region.textContent ?? '', /nothing was linked/i);
  const open = within(region).getByRole('link', { name: /Open in Carribrary/i }) as HTMLAnchorElement;
  assert.equal(open.getAttribute('href'), 'https://library.example/account');
  const confirm = within(region).getByRole('button', { name: 'Link this reader' }) as HTMLButtonElement;
  assert.equal(confirm.disabled, true, 'a link without progress consent cannot be confirmed');
  const linksBefore = linkCalls;
  fireEvent.click(confirm);
  assert.equal(linkCalls, linksBefore, 'a disabled confirm sends no link request');
});
