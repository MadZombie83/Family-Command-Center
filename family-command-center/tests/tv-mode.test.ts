import test from 'node:test';
import assert from 'node:assert/strict';

test('TV shell query parameters lock only trusted values, keep the lock after navigation and never redirect to an untrusted page', async () => {
  const assigned: string[] = [];
  const historyGo: number[] = [];
  let closed = 0;
  const location = {
    href: 'https://home.example/app',
    origin: 'https://home.example',
    search: '',
    assign: (url: string) => { assigned.push(url); },
  };
  const window = {
    location,
    history: { state: { idx: 1 }, go: (delta: number) => { historyGo.push(delta); } },
    setTimeout: (callback: () => void) => { callback(); return 0; },
    close: () => { closed += 1; },
  };
  const stored = new Map<string, string>();
  const sessionStorage = {
    setItem: (key: string, value: string) => { stored.set(key, value); },
    getItem: (key: string) => stored.get(key) ?? null,
  };
  const navigator = { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120 Safari/537.36' };
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const previousSessionStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'window', { value: window, configurable: true });
  Object.defineProperty(globalThis, 'navigator', { value: navigator, configurable: true });
  Object.defineProperty(globalThis, 'sessionStorage', { value: sessionStorage, configurable: true });
  try {
    const tvMode = await import('../web/src/lib/tv-mode.js');
    location.search = '?shell=tizen';
    assert.equal(tvMode.isTvModeLocked(), false, 'a shell query alone does not lock an ordinary browser');
    assert.equal(stored.size, 0, 'an explicit TV flag is required before the shell is remembered');
    location.search = '?tv=1&shell=untrusted';
    assert.equal(tvMode.isTvModeLocked(), false, 'an unknown shell value is ignored');
    assert.equal(stored.size, 0);
    location.search = '?tv=1&shell=tizen';
    assert.equal(tvMode.isTvModeLocked(), true, 'an explicit TV page with an allowed shell is a TV surface');
    assert.equal(stored.get('fcc.tvShell'), 'tizen');
    location.search = '';
    assert.equal(tvMode.isTvModeLocked(), true, 'the TV lock survives a route change that drops the query');
    stored.set('fcc.tvShell', 'untrusted');
    assert.equal(tvMode.isTvModeLocked(), false, 'a saved unknown shell value is ignored');
    stored.clear();
    location.search = '?tv=1&shell=untrusted';
    assert.equal(tvMode.isTvModeLocked(), false);
    navigator.userAgent = 'Mozilla/5.0 (SMART-TV; Tizen 6.0)';
    location.search = '';
    assert.equal(tvMode.isTvModeLocked(), true, 'Tizen hardware stays in TV mode');
    navigator.userAgent = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120 Safari/537.36';
    stored.clear();
    location.search = '?shellUrl=' + encodeURIComponent('https://evil.example/launcher');
    tvMode.exitTvApp();
    assert.deepEqual(assigned, [], 'an unrelated shellUrl is never opened');
    assert.deepEqual(historyGo, [-2], 'the untrusted URL falls back to history');
    assert.equal(closed, 1);

    location.search = '?shellUrl=' + encodeURIComponent('https://home.example/?tv=1');
    tvMode.exitTvApp();
    assert.deepEqual(assigned, ['https://home.example/?tv=1'], 'a same-origin launcher is accepted');

    location.search = '?shellUrl=' + encodeURIComponent('http://localhost:8080/index.html');
    tvMode.exitTvApp();
    assert.deepEqual(assigned, ['https://home.example/?tv=1', 'http://localhost:8080/index.html'],
      'a loopback launcher is accepted');

    location.search = '?shellUrl=' + encodeURIComponent('http://user:pass@localhost:8080/index.html');
    tvMode.exitTvApp();
    assert.equal(assigned.length, 2, 'a launcher URL with credentials is refused');
    assert.equal(tvMode.trustedShellUrl('file:///launcher/index.html'), null);
    assert.equal(tvMode.trustedShellUrl('javascript:alert(1)'), null);
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else delete (globalThis as { window?: unknown }).window;
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
    if (previousSessionStorage) Object.defineProperty(globalThis, 'sessionStorage', previousSessionStorage);
    else delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
  }
});
