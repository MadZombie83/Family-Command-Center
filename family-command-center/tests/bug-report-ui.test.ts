import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost:8123/settings?tab=private#top',
  pretendToBeVisual: true,
});
const globals = globalThis as unknown as Record<string, unknown>;
for (const [key, value] of Object.entries({
  window: dom.window,
  document: dom.window.document,
  navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  MouseEvent: dom.window.MouseEvent,
  KeyboardEvent: dom.window.KeyboardEvent,
  MutationObserver: dom.window.MutationObserver,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
})) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
globals.IS_REACT_ACT_ENVIRONMENT = true;

const { act, cleanup, fireEvent, render, within } = await import('@testing-library/react');
const { BugReportDialog } = await import('../web/src/components/BugReportDialog.js');
const { recentErrors } = await import('../web/src/lib/bug-report.js');

afterEach(() => {
  cleanup();
  recentErrors.clear();
  delete (dom.window as unknown as Record<string, unknown>).open;
  delete (navigator as unknown as Record<string, unknown>).clipboard;
});

after(() => dom.window.close());

function openDialog() {
  let closed = 0;
  const view = render(
    createElement(BugReportDialog, { open: true, version: '1.0.0', onClose: () => { closed += 1; } }),
  );
  return { ...view, closed: () => closed };
}

test('dialog collects diagnostics, previews them and appends the user notes', async () => {
  recentErrors.add('Boom at /home/alice/private.csv for alice@example.com');
  const { findByRole, getByLabelText, closed } = openDialog();
  const dialog = await findByRole('dialog');
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  assert.equal(dialog.getAttribute('aria-label'), 'Report a bug');

  const preview = getByLabelText('Collected diagnostic report') as HTMLTextAreaElement;
  assert.match(preview.value, /Family Command Center bug report/);
  assert.match(preview.value, /Version: 1\.0\.0/);
  assert.match(preview.value, /Current view: \/settings/);
  assert.match(preview.value, /Boom at \[redacted-path\] for \[redacted-email\]/);
  assert.equal(preview.value.includes('alice'), false);

  const notes = getByLabelText('What happened? (optional)') as HTMLTextAreaElement;
  fireEvent.change(notes, { target: { value: 'Calendar did not save' } });
  assert.doesNotMatch(getByLabelText('Collected diagnostic report').textContent ?? '', /Calendar did not save/, 'preview stays diagnostics only');
  assert.equal(notes.value, 'Calendar did not save');

  const copied: string[] = [];
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async (text: string) => { copied.push(text); } },
    configurable: true,
  });
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: /Copy report/ }));
  });
  assert.equal(await within(dialog).findByRole('status').then((node) => node.textContent), 'Report copied to clipboard.');
  assert.equal(copied.length, 1);
  assert.match(copied[0], /Collected on this device only/);
  assert.match(copied[0], /What happened \(added by the user\):\nCalendar did not save/);

  const downloads: string[] = [];
  const blobs: Blob[] = [];
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = (blob: Blob) => {
    blobs.push(blob);
    return 'blob:bug-report';
  };
  URL.revokeObjectURL = () => undefined;
  const clicks: HTMLAnchorElement[] = [];
  const originalClick = dom.window.HTMLAnchorElement.prototype.click;
  dom.window.HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) {
    clicks.push(this);
    downloads.push(this.download);
  };
  try {
    fireEvent.click(within(dialog).getByRole('button', { name: /Download report/ }));
  } finally {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    dom.window.HTMLAnchorElement.prototype.click = originalClick;
  }
  assert.equal(downloads.length, 1);
  assert.match(downloads[0], /^bug-report-family-command-center-1\.0\.0-\d{8}T\d{6}Z\.txt$/);
  assert.equal(clicks[0]?.href, 'blob:bug-report');
  assert.equal(blobs.length, 1);

  const opened: string[] = [];
  Object.defineProperty(dom.window, 'open', {
    value: (url: string) => { opened.push(url); return null; },
    configurable: true,
  });
  fireEvent.click(within(dialog).getByRole('button', { name: /Open GitHub issue/ }));
  assert.equal(opened.length, 1);
  const issue = new URL(opened[0] ?? '');
  assert.equal(issue.origin + issue.pathname, 'https://github.com/MadZombie83/Family-Command-Center/issues/new');
  assert.equal(issue.searchParams.get('title'), '[Bug] Calendar did not save');
  assert.match(issue.searchParams.get('body') ?? '', /Calendar did not save/);
  assert.match(issue.searchParams.get('body') ?? '', /Version: 1\.0\.0/);

  fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' }).at(-1)!);
  assert.equal(closed(), 1);
});

test('Escape closes the dialog and clipboard failure falls back without throwing', async () => {
  const { findByRole, getByRole, closed } = openDialog();
  const dialog = await findByRole('dialog');
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async () => { throw new Error('denied'); } },
    configurable: true,
  });
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: /Copy report/ }));
  });
  const status = getByRole('status').textContent ?? '';
  assert.match(status, /copied|Select the preview/i);
  fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(closed(), 1);
});
