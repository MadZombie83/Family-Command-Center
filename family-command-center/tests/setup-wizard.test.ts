import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { JSDOM } from 'jsdom';
import { MODULE_IDS } from '../shared/modules.js';

/**
 * The DOM must exist before React DOM is imported. Otherwise React falls back
 * to its old propertychange input polyfill, which jsdom does not implement.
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

// Keep React's short focus timer, but let long toast timers expire immediately
// instead of holding the test process open for several seconds.
const realSetTimeout = dom.window.setTimeout.bind(dom.window);
(dom.window as unknown as { setTimeout: typeof setTimeout }).setTimeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
  if (!delay || delay < 100) return realSetTimeout(callback, delay, ...args);
  return 0;
}) as typeof setTimeout;

const { cleanup, fireEvent, render, waitFor } = await import('@testing-library/react');
const { AppProvider } = await import('../web/src/lib/store.js');
const { SetupPage } = await import('../web/src/pages/Setup.js');

let calls: { url: string; method: string; body: Record<string, unknown> | null }[] = [];
let configured = false;
let rejectSetup = false;

beforeEach(() => {
  configured = false;
  rejectSetup = false;
  calls = [];
  dom.window.localStorage.clear();
  dom.window.sessionStorage.clear();
  document.body.innerHTML = '';
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null;
    calls.push({ url, method, body });
    if (url === '/api/bootstrap') {
      return new Response(JSON.stringify(configured
        ? {
            serverTime: new Date().toISOString(), setupRequired: false,
            brandingName: 'Family Command Center', household: null, profiles: [], loginProfiles: [],
            me: null, permissions: null, device: null, readOnly: false, financesLocked: false,
          }
        : {
            serverTime: new Date().toISOString(), setupRequired: true,
            brandingName: 'Family Command Center', household: null, profiles: [], loginProfiles: [],
            me: null, permissions: null, device: null, readOnly: false, financesLocked: false,
          }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url === '/api/setup' && method === 'POST') {
      if (rejectSetup) {
        return new Response(JSON.stringify({
          error: 'validation_failed',
          message: 'householdName: Too small: expected string to have >=1 characters',
        }), { status: 400, headers: { 'content-type': 'application/json' } });
      }
      configured = true;
      return new Response(JSON.stringify({ ok: true, token: 'test-token' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ error: 'not_found', message: 'Not found' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

after(() => {
  dom.window.close();
});

function setupView() {
  return render(createElement(AppProvider, null, createElement(SetupPage)));
}

test('guided setup asks one plain question at a time, checks answers, and creates the home', async () => {
  const view = setupView();
  const { getByRole, getByLabelText, queryByRole } = view;

  // Welcome screen: clear start button and no technical fields.
  await waitFor(() => getByRole('heading', { name: /let’s set up your home/i }));
  assert.equal(queryByRole('textbox'), null, 'the welcome screen asks nothing yet');
  fireEvent.click(getByRole('button', { name: /let’s start/i }));

  // Step 1: family name. An empty answer explains what to do and keeps focus.
  await waitFor(() => getByRole('heading', { name: /what should we call your family/i }));
  const family = getByLabelText('Family name') as HTMLInputElement;
  fireEvent.click(getByRole('button', { name: /next/i }));
  assert.match(getByRole('alert').textContent ?? '', /type your family name to continue/i);
  assert.equal(document.activeElement, family);
  fireEvent.change(family, { target: { value: '  The Miller Family  ' } });
  assert.equal(queryByRole('alert'), null);
  fireEvent.click(getByRole('button', { name: /next/i }));

  // Step 2: your name.
  await waitFor(() => getByRole('heading', { name: /what is your name/i }));
  fireEvent.change(getByLabelText('Your name'), { target: { value: '  Casey  ' } });
  fireEvent.click(getByRole('button', { name: /next/i }));

  // Step 3: password with a live rule and show/hide control.
  await waitFor(() => getByRole('heading', { name: /make a password/i }));
  const password = getByLabelText('Password') as HTMLInputElement;
  fireEvent.change(password, { target: { value: 'short' } });
  fireEvent.click(getByRole('button', { name: /next/i }));
  assert.match(getByRole('alert').textContent ?? '', /use at least 8 characters/i);
  assert.ok((password.getAttribute('aria-describedby') ?? '').split(' ').includes('setup-error'), 'the field points to its error message');
  fireEvent.change(password, { target: { value: 'correct-horse-battery' } });
  assert.equal(password.getAttribute('aria-invalid'), null);
  fireEvent.click(getByRole('button', { name: /show password/i }));
  assert.equal(password.type, 'text');
  fireEvent.click(getByRole('button', { name: /hide password/i }));
  assert.equal(password.type, 'password');
  fireEvent.click(getByRole('button', { name: /next/i }));

  // Step 4: optional PIN. Short numbers show a friendly error; letters are removed.
  await waitFor(() => getByRole('heading', { name: /add a quick pin/i }));
  const pin = getByLabelText('Quick PIN (optional)') as HTMLInputElement;
  assert.equal(getByRole('button', { name: /skip for now/i }) !== null, true);
  fireEvent.change(pin, { target: { value: '12' } });
  fireEvent.click(getByRole('button', { name: /next/i }));
  assert.match(getByRole('alert').textContent ?? '', /use 4 to 8 numbers/i);
  fireEvent.change(pin, { target: { value: '12ab34' } });
  assert.equal(pin.value, '1234');
  fireEvent.click(getByRole('button', { name: /next/i }));

  // Step 5: detected time zone with an optional change control.
  await waitFor(() => getByRole('heading', { name: /is this your time zone/i }));
  fireEvent.click(getByRole('button', { name: /change time zone/i }));
  fireEvent.change(getByLabelText('Time zone'), { target: { value: 'America/New_York' } });
  assert.match(view.container.textContent ?? '', /Eastern Time — New York/);
  fireEvent.click(getByRole('button', { name: /next/i }));

  // Step 6: example data choices.
  await waitFor(() => getByRole('heading', { name: /would you like example data/i }));
  const sample = getByRole('radio', { name: /add example data/i }) as HTMLInputElement;
  assert.equal(sample.checked, false);
  fireEvent.click(sample);
  assert.equal(sample.checked, true);
  fireEvent.click(getByRole('button', { name: /next/i }));

  // Step 7: module organizer. The same tile organizer as Settings.
  await waitFor(() => getByRole('heading', { name: /make fcc your own/i }));
  assert.ok(getByRole('heading', { name: /^active modules$/i }));
  assert.ok(getByRole('heading', { name: /^inactive modules$/i }));
  fireEvent.click(getByRole('button', { name: /^next$/i }));

  // Review: all answers are visible, secrets are not, and Edit jumps straight back.
  await waitFor(() => getByRole('heading', { name: /check your answers/i }));
  const reviewText = view.container.textContent ?? '';
  assert.ok(reviewText.includes('The Miller Family'));
  assert.ok(reviewText.includes('Casey'));
  assert.ok(reviewText.includes('Eastern Time — New York'));
  assert.equal(reviewText.includes('correct-horse-battery'), false, 'the password is never shown in the review');
  assert.equal(reviewText.includes('1234'), false, 'the PIN is never shown in the review');
  fireEvent.click(getByRole('button', { name: /edit family name/i }));
  await waitFor(() => getByRole('heading', { name: /what should we call your family/i }));
  fireEvent.change(getByLabelText('Family name'), { target: { value: 'The Miller Home' } });
  fireEvent.click(getByRole('button', { name: /save and review/i }));
  await waitFor(() => getByRole('heading', { name: /check your answers/i }));
  assert.ok((view.container.textContent ?? '').includes('The Miller Home'));

  // Cancel during an edit restores the saved answer, even after clearing it.
  fireEvent.click(getByRole('button', { name: /edit family name/i }));
  await waitFor(() => getByRole('heading', { name: /what should we call your family/i }));
  fireEvent.change(getByLabelText('Family name'), { target: { value: '' } });
  fireEvent.click(getByRole('button', { name: /cancel/i }));
  await waitFor(() => getByRole('heading', { name: /check your answers/i }));
  assert.ok((view.container.textContent ?? '').includes('The Miller Home'));

  // Saving an empty edit stays on the field and explains the fix.
  fireEvent.click(getByRole('button', { name: /edit family name/i }));
  await waitFor(() => getByRole('heading', { name: /what should we call your family/i }));
  fireEvent.change(getByLabelText('Family name'), { target: { value: '   ' } });
  fireEvent.click(getByRole('button', { name: /save and review/i }));
  assert.match(getByRole('alert').textContent ?? '', /type your family name/i);
  assert.ok(getByRole('heading', { name: /what should we call your family/i }));
  fireEvent.change(getByLabelText('Family name'), { target: { value: 'The Miller Home' } });
  fireEvent.click(getByRole('button', { name: /save and review/i }));
  await waitFor(() => getByRole('heading', { name: /check your answers/i }));

  // Finish: one POST with trimmed names and the chosen options, then a clear done page.
  fireEvent.click(getByRole('button', { name: /create our home/i }));
  await waitFor(() => getByRole('heading', { name: /your home is ready/i }));
  const setupCalls = calls.filter((call) => call.url === '/api/setup' && call.method === 'POST');
  assert.equal(setupCalls.length, 1);
  assert.deepEqual(setupCalls[0].body, {
    householdName: 'The Miller Home',
    timezone: 'America/New_York',
    adminName: 'Casey',
    password: 'correct-horse-battery',
    pin: '1234',
    loadSampleData: true,
    modules: [...MODULE_IDS],
  });
  assert.equal(view.container.textContent?.includes('correct-horse-battery'), false);
  assert.equal(view.container.textContent?.includes('1234'), false);

  // The done page waits for the person, then refreshes into the app.
  const bootstrapBefore = calls.filter((call) => call.url === '/api/bootstrap').length;
  fireEvent.click(getByRole('button', { name: /open our home/i }));
  await waitFor(() => assert.ok(calls.filter((call) => call.url === '/api/bootstrap').length > bootstrapBefore));
});

test('the optional PIN and example data can be skipped', async () => {
  const view = setupView();
  const { getByRole, getByLabelText } = view;
  await waitFor(() => getByRole('button', { name: /let’s start/i }));
  fireEvent.click(getByRole('button', { name: /let’s start/i }));
  await waitFor(() => getByRole('heading', { name: /what should we call your family/i }));
  fireEvent.change(getByLabelText('Family name'), { target: { value: 'Small House' } });
  fireEvent.click(getByRole('button', { name: /next/i }));
  await waitFor(() => getByRole('heading', { name: /what is your name/i }));
  fireEvent.change(getByLabelText('Your name'), { target: { value: 'Sam' } });
  fireEvent.click(getByRole('button', { name: /next/i }));
  await waitFor(() => getByRole('heading', { name: /make a password/i }));
  fireEvent.change(getByLabelText('Password'), { target: { value: '12345678' } });
  fireEvent.click(getByRole('button', { name: /next/i }));
  await waitFor(() => getByRole('heading', { name: /add a quick pin/i }));
  fireEvent.click(getByRole('button', { name: /skip for now/i }));
  await waitFor(() => getByRole('heading', { name: /is this your time zone/i }));
  fireEvent.click(getByRole('button', { name: /next/i }));
  await waitFor(() => getByRole('heading', { name: /would you like example data/i }));
  assert.equal((getByRole('radio', { name: /start with an empty home/i }) as HTMLInputElement).checked, true);
  fireEvent.click(getByRole('button', { name: /next/i }));
  await waitFor(() => getByRole('heading', { name: /make fcc your own/i }));
  fireEvent.click(getByRole('button', { name: /^next$/i }));
  await waitFor(() => getByRole('heading', { name: /check your answers/i }));
  assert.ok((view.container.textContent ?? '').includes('Not added'));
  fireEvent.click(getByRole('button', { name: /create our home/i }));
  await waitFor(() => getByRole('heading', { name: /your home is ready/i }));
  const setupCall = calls.find((call) => call.url === '/api/setup' && call.method === 'POST');
  assert.ok(setupCall?.body);
  assert.equal('pin' in setupCall.body, false, 'an empty PIN is left out of the request');
  assert.equal(setupCall.body.loadSampleData, false);
});

test('a server problem shows plain words and keeps the review open', async () => {
  const view = setupView();
  const { getByRole, getByLabelText } = view;
  await waitFor(() => getByRole('button', { name: /let’s start/i }));
  fireEvent.click(getByRole('button', { name: /let’s start/i }));
  await waitFor(() => getByRole('heading', { name: /what should we call your family/i }));
  fireEvent.change(getByLabelText('Family name'), { target: { value: 'Small House' } });
  fireEvent.click(getByRole('button', { name: /next/i }));
  await waitFor(() => getByRole('heading', { name: /what is your name/i }));
  fireEvent.change(getByLabelText('Your name'), { target: { value: 'Sam' } });
  fireEvent.click(getByRole('button', { name: /next/i }));
  await waitFor(() => getByRole('heading', { name: /make a password/i }));
  fireEvent.change(getByLabelText('Password'), { target: { value: '12345678' } });
  fireEvent.click(getByRole('button', { name: /next/i }));
  await waitFor(() => getByRole('heading', { name: /add a quick pin/i }));
  fireEvent.click(getByRole('button', { name: /skip for now/i }));
  await waitFor(() => getByRole('heading', { name: /is this your time zone/i }));
  fireEvent.click(getByRole('button', { name: /next/i }));
  await waitFor(() => getByRole('heading', { name: /would you like example data/i }));
  fireEvent.click(getByRole('button', { name: /next/i }));
  await waitFor(() => getByRole('heading', { name: /make fcc your own/i }));
  fireEvent.click(getByRole('button', { name: /^next$/i }));
  await waitFor(() => getByRole('heading', { name: /check your answers/i }));
  rejectSetup = true;
  fireEvent.click(getByRole('button', { name: /create our home/i }));
  const alert = await waitFor(() => getByRole('alert'));
  assert.equal(alert.textContent?.includes('householdName'), false, 'raw server field names are hidden');
  assert.match(alert.textContent ?? '', /some answers need a small fix/i);
  assert.ok(getByRole('heading', { name: /check your answers/i }));
  rejectSetup = false;
  fireEvent.click(getByRole('button', { name: /create our home/i }));
  await waitFor(() => getByRole('heading', { name: /your home is ready/i }));
});
