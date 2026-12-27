import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/settings/network',
  pretendToBeVisual: true,
});
const media = (query: string) => ({
  matches: false, media: query, onchange: null,
  addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; },
});
Object.defineProperty(dom.window, 'matchMedia', { value: media, configurable: true, writable: true });
// The QR canvas is unavailable in jsdom. A no-op 2d context lets the card render.
(dom.window.HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = () => new Proxy({}, {
  get: (_target, key) => key === 'fillStyle' ? '#fff' : () => undefined,
  set: () => true,
});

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

const { cleanup, fireEvent, render, waitFor } = await import('@testing-library/react');
const { LocalHttpsCard } = await import('../web/src/components/LocalHttpsCard.js');

const NOW = Date.parse('2026-12-20T12:00:00.000Z');
const realNow = Date.now;

function view(overrides: Record<string, unknown> = {}) {
  return {
    configured: true,
    enabled: true,
    running: true,
    url: 'https://fcc-lan.example.test:9443',
    domain: 'fcc-lan.example.test',
    port: 9443,
    certFile: '/data/certs/fullchain.pem',
    keyFile: '/data/keys/privkey.pem',
    certificateExpiresAt: new Date(NOW + 90 * 86_400_000).toISOString(),
    reason: null,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function setupFetch(handler: (url: string, method: string, body: any) => Response) {
  const calls: Array<{ url: string; method: string; body: any }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, method, body });
    return handler(url, method, body);
  }) as typeof fetch;
  return calls;
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  Date.now = realNow;
});
after(() => dom.window.close());

test('LAN HTTPS card shows the URL, QR, expiry warning, status errors and key path only', async () => {
  Date.now = () => NOW;
  const noop = () => undefined;
  const card = (localHttps: ReturnType<typeof view>) => createElement(LocalHttpsCard, {
    localHttps,
    environmentOverrides: ['FCC_LOCAL_HTTPS_DOMAIN'],
    busy: null,
    setBusy: noop,
    refresh: async () => undefined,
    notify: noop,
  });
  const viewRoot = render(card(view()));
  const url = 'https://fcc-lan.example.test:9443';
  assert.ok(viewRoot.getByRole('link', { name: url }));
  assert.match(viewRoot.container.textContent ?? '', /Certificate expires:/);
  assert.ok(viewRoot.getByRole('img', { name: 'LAN HTTPS address QR code' }));
  assert.equal((viewRoot.getByLabelText(/Private key file path/) as HTMLInputElement).value, '/data/keys/privkey.pem');
  assert.equal((viewRoot.container.textContent ?? '').includes('BEGIN PRIVATE KEY'), false);
  assert.match(viewRoot.container.textContent ?? '', /FCC_LOCAL_HTTPS_DOMAIN/);
  assert.match(viewRoot.container.textContent ?? '', /90 days left/);

  viewRoot.rerender(card(view({ certificateExpiresAt: new Date(NOW + 5 * 86_400_000).toISOString() })));
  assert.match(viewRoot.container.textContent ?? '', /certificate expires in 5 days/i);
  assert.match(viewRoot.container.textContent ?? '', /select Reload certificate/i);

  viewRoot.rerender(card(view({ certificateExpiresAt: new Date(NOW - 60_000).toISOString() })));
  assert.match(viewRoot.container.textContent ?? '', /has expired/i);

  viewRoot.rerender(card(view({
    configured: true, enabled: false, running: false, certificateExpiresAt: null,
    reason: 'The LAN HTTPS certificate does not match fcc-lan.example.test.',
  })));
  const alert = viewRoot.getByRole('alert');
  assert.match(alert.textContent ?? '', /does not match/);
});

test('Reload certificate calls the reload API and shows clear success and error messages', async () => {
  let refreshCalls = 0;
  const notes: Array<{ message: string; kind?: string }> = [];
  const props = {
    localHttps: view(), environmentOverrides: [], busy: null, setBusy: () => undefined,
    refresh: async () => { refreshCalls += 1; },
    notify: (message: string, kind?: 'info' | 'error' | 'success') => { notes.push({ message, kind }); },
  };
  const calls = setupFetch((url, method) => {
    if (url === '/api/installation/local-https/reload' && method === 'POST') {
      return jsonResponse({
        ok: true,
        localHttps: view(),
        installation: { localHttps: view() },
      });
    }
    return jsonResponse({ error: 'not_found', message: 'Not found' }, 404);
  });
  const result = render(createElement(LocalHttpsCard, props));
  fireEvent.click(result.getByRole('button', { name: /Reload certificate/ }));
  await waitFor(() => assert.equal(calls.length, 1));
  assert.equal(calls[0].url, '/api/installation/local-https/reload');
  assert.equal(calls[0].method, 'POST');
  await waitFor(() => assert.match(result.container.textContent ?? '', /Certificate checked\. LAN HTTPS is running\./));
  assert.equal(refreshCalls, 1);
  assert.equal(notes.at(-1)?.kind, 'success');

  globalThis.fetch = (async () => jsonResponse({
    error: 'local_https_not_running',
    message: 'LAN HTTPS is not running with the saved settings. Restart FCC, then select Reload certificate again.',
  }, 409)) as typeof fetch;
  cleanup();
  const failed = render(createElement(LocalHttpsCard, props));
  fireEvent.click(failed.getByRole('button', { name: /Reload certificate/ }));
  await waitFor(() => assert.match(failed.getByRole('alert').textContent ?? '', /Restart FCC/));
  assert.equal(notes.at(-1)?.kind, 'error');
});

test('LAN HTTPS card saves fields and can disable LAN HTTPS without sending private key contents', async () => {
  let refreshCalls = 0;
  const notes: Array<{ message: string; kind?: string }> = [];
  const calls = setupFetch((url, method) => {
    if (url === '/api/installation' && method === 'PATCH') {
      return jsonResponse({ restartScheduled: false, restartRequired: true });
    }
    return jsonResponse({ error: 'not_found', message: 'Not found' }, 404);
  });
  const props = {
    localHttps: view({ enabled: false, running: false, reason: 'The LAN HTTPS listener has not started.' }),
    environmentOverrides: [],
    busy: null,
    setBusy: () => undefined,
    refresh: async () => { refreshCalls += 1; },
    notify: (message: string, kind?: 'info' | 'error' | 'success') => { notes.push({ message, kind }); },
  };
  const result = render(createElement(LocalHttpsCard, props));
  fireEvent.change(result.getByLabelText(/LAN HTTPS host name/), { target: { value: 'New-Lan.Example.Test' } });
  fireEvent.change(result.getByLabelText(/LAN HTTPS port/), { target: { value: '9555' } });
  fireEvent.change(result.getByLabelText(/Full-chain certificate file/), { target: { value: '/data/new/fullchain.pem' } });
  fireEvent.change(result.getByLabelText(/Private key file path/), { target: { value: '/data/new/privkey.pem' } });
  fireEvent.click(result.getByRole('button', { name: /Save and restart/ }));
  await waitFor(() => assert.equal(calls.length, 1));
  assert.equal(calls[0].method, 'PATCH');
  assert.deepEqual(calls[0].body, {
    localHttpsDomain: 'New-Lan.Example.Test',
    localHttpsPort: 9555,
    localHttpsCertFile: '/data/new/fullchain.pem',
    localHttpsKeyFile: '/data/new/privkey.pem',
    restart: true,
  });
  assert.equal(JSON.stringify(calls[0].body).includes('BEGIN PRIVATE KEY'), false);
  await waitFor(() => assert.match(result.container.textContent ?? '', /Close and reopen Family Command Center/));
  assert.equal(refreshCalls, 1);
  assert.equal(notes.at(-1)?.kind, 'info');

  fireEvent.click(result.getByRole('switch', { name: 'Use LAN HTTPS' }));
  fireEvent.click(result.getByRole('button', { name: /Save and restart/ }));
  await waitFor(() => assert.equal(calls.length, 2));
  assert.equal(calls[1].body.localHttpsDomain, null);
  assert.equal(calls[1].body.localHttpsPort, 9555);
  assert.equal(calls[1].body.localHttpsCertFile, '/data/new/fullchain.pem');
  assert.equal(calls[1].body.localHttpsKeyFile, '/data/new/privkey.pem');

  // A required field problem is shown before a request is sent.
  cleanup();
  const missing = render(createElement(LocalHttpsCard, props));
  fireEvent.change(missing.getByLabelText(/LAN HTTPS host name/), { target: { value: '' } });
  fireEvent.click(missing.getByRole('button', { name: /Save and restart/ }));
  assert.match(missing.getAllByRole('alert').map((node) => node.textContent ?? '').join(' '), /Enter the LAN HTTPS host name/);
  assert.equal(calls.length, 2);
});

test('unsaved LAN HTTPS edits survive a background refresh with the same server values', async () => {
  const noop = () => undefined;
  const card = (localHttps: ReturnType<typeof view>) => createElement(LocalHttpsCard, {
    localHttps, environmentOverrides: [], busy: null, setBusy: noop,
    refresh: async () => undefined, notify: noop,
  });
  const result = render(card(view()));
  const domain = result.getByLabelText(/LAN HTTPS host name/) as HTMLInputElement;
  fireEvent.change(domain, { target: { value: 'typing.example.test' } });
  result.rerender(card(view({ certificateExpiresAt: new Date(NOW + 30 * 86_400_000).toISOString() })));
  assert.equal(domain.value, 'typing.example.test');

  result.rerender(card(view({ domain: 'saved.example.test' })));
  await waitFor(() => assert.equal(domain.value, 'saved.example.test'));
});

test('LAN HTTPS card disables changes away from localhost and explains why', () => {
  const noop = () => undefined;
  const result = render(createElement(LocalHttpsCard, {
    localHttps: view({ enabled: true, reason: null }), environmentOverrides: [], busy: null,
    setBusy: noop, refresh: async () => undefined, notify: noop, localSetup: false,
  }));
  assert.match(result.container.textContent ?? '', /Open Server setup at localhost/);
  assert.equal((result.getByRole('button', { name: /Save and restart/ }) as HTMLButtonElement).disabled, true);
  assert.equal((result.getByRole('button', { name: /Reload certificate/ }) as HTMLButtonElement).disabled, true);
  assert.equal((result.getByRole('switch', { name: 'Use LAN HTTPS' }) as HTMLButtonElement).disabled, true);
  assert.equal((result.getByLabelText(/LAN HTTPS host name/) as HTMLInputElement).disabled, true);
});

test('Reload certificate is disabled until the saved settings have a running controller', () => {
  const result = render(createElement(LocalHttpsCard, {
    localHttps: view({ enabled: false, running: false, reason: 'The LAN HTTPS listener has not started.' }),
    environmentOverrides: [], busy: null, setBusy: () => undefined,
    refresh: async () => undefined, notify: () => undefined,
  }));
  assert.equal((result.getByRole('button', { name: /Reload certificate/ }) as HTMLButtonElement).disabled, true);
});
