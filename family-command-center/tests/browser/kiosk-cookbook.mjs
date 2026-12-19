// Source-only browser regression for the Kiosk Studio Cookbook page.
// Run: node --import tsx tests/browser/kiosk-cookbook.mjs
// It signs a television in as a child profile, opens the Cookbook page, opens a
// recipe and returns to the list. No package build is used.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'vite';
import { buildApp } from '../../server/app.ts';
import { loadConfig } from '../../server/config.ts';
import { defaultKioskStudio } from '../../shared/kiosk-studio.ts';

// A one-pixel PNG is enough to prove the saved recipe photo reaches the wall.
const RECIPE_PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkMADAAAcAAf8B9gAAAABJRU5ErkJggg==';

const root = process.cwd();
// Outside the project, so the Vite dev server does not watch the browser
// profile and restart itself while the page loads.
const dir = mkdtempSync(path.join(tmpdir(), 'fcc-cookbook-'));
const freePort = async () => {
  const socket = createServer();
  await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  return port;
};
const localPort = await freePort();
const webDir = path.join(dir, 'web');
// Build the real web bundle once, then serve it from FCC itself: the browser
// talks to one origin and no dev-server proxy sits in the middle.
await build({
  configFile: path.join(root, 'vite.config.ts'),
  logLevel: 'error',
  build: { outDir: webDir, emptyOutDir: true },
});
const config = loadConfig({
  dataDir: dir,
  databasePath: path.join(dir, 'test.db'),
  backupDir: path.join(dir, 'backups'),
  webDistPath: webDir,
  host: '127.0.0.1',
  port: localPort,
  logLevel: 'error',
});
const app = await buildApp({ config, logger: false });
await app.listen({ host: '127.0.0.1', port: localPort });
const base = 'http://127.0.0.1:' + app.server.address().port;

const browserDir = path.join(dir, 'chrome');
const chrome = spawn('/usr/bin/google-chrome', [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
  '--no-first-run', '--disable-background-networking', '--no-proxy-server',
  '--remote-debugging-port=0', '--window-size=1600,1000',
  '--user-data-dir=' + browserDir, 'about:blank',
], { stdio: 'ignore' });

const checks = [];
let ws;
try {
  const activeFile = path.join(browserDir, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(activeFile); i++) await delay(100);
  assert.ok(existsSync(activeFile), 'Chrome debugging port is ready');
  const debugPort = readFileSync(activeFile, 'utf8').split('\n')[0];
  const targets = await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json();
  ws = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 1;
  const pending = new Map();
  const exceptions = [];
  ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.method === 'Runtime.exceptionThrown') exceptions.push(data.params.exceptionDetails.text);
    if (!data.id) return;
    const callbacks = pending.get(data.id);
    if (!callbacks) return;
    pending.delete(data.id);
    if (data.error) callbacks.reject(new Error(JSON.stringify(data.error)));
    else callbacks.resolve(data.result);
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const waitFor = async (expression, attempts = 150) => {
    for (let i = 0; i < attempts; i++) {
      if (await evaluate(expression)) return;
      await delay(100);
    }
    throw new Error('Timed out waiting for: ' + expression + '\n' + await evaluate('document.body.innerText'));
  };
  const screenshot = async (name) => {
    const result = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    writeFileSync(path.join(dir, name), Buffer.from(result.data, 'base64'));
    console.log('Screenshot: ' + path.join(dir, name));
  };
  await call('Page.enable');
  await call('Network.enable');
  await call('Runtime.enable');

  /* ------------------------- household, recipe, TV ------------------------- */
  const setup = await fetch(base + '/api/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      householdName: 'Cookbook Household', adminName: 'Cookbook Admin',
      timezone: 'America/New_York', password: 'cookbook-browser-password', pin: '1234',
    }),
  });
  assert.equal(setup.status, 200, await setup.clone().text());
  const adminCookie = setup.headers.get('set-cookie').split(';')[0];
  const admin = async (url, method = 'GET', body) => {
    const response = await fetch(base + url, {
      method,
      headers: { cookie: adminCookie, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.ok(response.ok, await response.clone().text());
    return response.json();
  };
  const child = (await admin('/api/profiles', 'POST', {
    displayName: 'Cookbook Kid', role: 'child', avatar: '🐢', color: '#22c55e', pin: '5678',
  })).profile;
  await admin('/api/recipes', 'POST', {
    title: 'Kiosk lemon cake', description: 'A cake for the wall.',
    ingredients: [{ name: 'flour', quantity: '200', unit: 'g' }, { name: 'lemons', quantity: '2', unit: '' }],
    instructions: ['Beat the batter.', 'Bake until golden.'],
    servings: '8 slices', prepMinutes: 15, cookMinutes: 35, category: 'Dessert',
    dietaryLabels: [], sourceUrl: '', sourceAttribution: 'Family test kitchen',
    photo: RECIPE_PHOTO, notes: 'Cool before slicing.', favorite: false,
  });
  await admin('/api/recipes', 'POST', {
    title: 'Kiosk apple tart', description: 'No saved photo.',
    ingredients: [{ name: 'apples', quantity: '3', unit: '' }],
    instructions: ['Slice the apples.', 'Bake the tart.'],
    servings: '6 slices', prepMinutes: 10, cookMinutes: 25, category: 'Dessert',
    dietaryLabels: [], sourceUrl: '', sourceAttribution: 'Family test kitchen',
    photo: null, notes: '', favorite: false,
  });

  // A television signs in through the normal device connection, then the child
  // chooses their profile. This is the case the Cookbook page must serve.
  const withOrigin = (url, body, cookie) => fetch(base + url, {
    method: 'POST',
    headers: { origin: base, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
  const start = await (await withOrigin('/api/device-connect/start', {}, adminCookie)).json();
  assert.equal((await withOrigin('/api/device-connect/approve', { token: new URL(start.approvalUrl).hash.slice(1) }, adminCookie)).status, 200);
  const redeemed = await withOrigin('/api/device-connect/redeem', { token: start.token });
  assert.equal(redeemed.status, 200);
  const tvCookie = redeemed.headers.get('set-cookie').split(';')[0];

  /* ------------------------------ the screen ------------------------------- */
  // A short dwell (the shortest allowed) makes rotation easy to observe: the
  // wall tries to change page every ten seconds, unless a recipe is open.
  const studio = defaultKioskStudio();
  studio.pages = studio.pages.map((page) => ({ ...page, dwellSeconds: 10 }));
  // No long pause after a key press, so rotation is easy to watch too.
  studio.idlePauseSeconds = 10;
  const saved = await fetch(base + '/api/settings', {
    method: 'PATCH',
    headers: { cookie: adminCookie, 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ settings: { kioskStudio: studio, kioskStudioRev: 0 } }),
  });
  assert.equal(saved.status, 200, await saved.clone().text());

  const [cookieName, cookieValue] = tvCookie.split('=');
  await call('Network.setCookie', { name: cookieName, value: cookieValue, url: base });
  await call('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  const key = async (name, code) => {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name, windowsVirtualKeyCode: code });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code });
    await delay(200);
  };
  const currentPageLabel = () => evaluate(`document.querySelector('.kiosk-pager__dot[aria-current="page"]')?.getAttribute('aria-label') ?? ''`);
  await call('Page.navigate', { url: base + '/?tv=1&page=cookbook' });
  await waitFor(`document.readyState === 'complete'`);

  // The television asks who is watching. Choose the child, as a person would
  // with the remote.
  await waitFor(`document.querySelector('[data-focus-key="viewer-${child.id}"]') !== null`);
  await evaluate(`document.querySelector('[data-focus-key="viewer-${child.id}"]').click()`);
  await waitFor(`document.querySelector('[role="dialog"]') !== null`);
  for (const digit of ['5', '6', '7', '8']) {
    await evaluate(`document.querySelector('[role="dialog"] [aria-label="${digit}"]').click()`);
  }
  await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find((button) => button.innerText.trim() === 'Continue').click()`);

  await waitFor(`document.querySelector('[aria-label="Show Cookbook"]') !== null`);
  await evaluate(`document.querySelector('[aria-label="Show Cookbook"]').click()`);

  // The list, not the "unavailable" message.
  await waitFor(`document.querySelectorAll('.kiosk-cookbook__row').length > 0`);
  const recipes = await (await fetch(base + '/api/recipes', { headers: { cookie: tvCookie } })).json();
  assert.equal(recipes.recipes.some((item) => item.title === 'Kiosk lemon cake'), true,
    'the chosen TV profile reads the same recipe list as the Cookbook');
  const listText = await evaluate('document.body.innerText');
  assert.ok(listText.includes('Kiosk lemon cake'), 'the cookbook list shows the recipe');
  assert.equal(listText.includes('Cookbook unavailable'), false, 'a TV profile never sees the unavailable message');
  assert.ok(await evaluate(`document.querySelector('.kiosk-panel--cookbook') !== null`));
  checks.push('a signed-in TV profile sees the cookbook list');
  await screenshot('cookbook-list.png');

  // A recipe with no saved photo must not leave an empty picture frame.
  await evaluate(`[...document.querySelectorAll('.kiosk-cookbook__row')]
    .find((row) => row.textContent.includes('Kiosk apple tart')).click()`);
  await waitFor(`document.body.innerText.includes('Bake the tart.')`);
  assert.equal(await evaluate(`document.querySelector('.kiosk-recipe__photo') !== null`), false,
    'a recipe without a photo shows no picture frame');
  await key('Escape', 27);
  await waitFor(`document.querySelectorAll('.kiosk-cookbook__row').length > 0`);
  checks.push('a recipe without a photo shows no empty frame');

  // Open the recipe.
  await evaluate(`[...document.querySelectorAll('.kiosk-cookbook__row')]
    .find((row) => row.textContent.includes('Kiosk lemon cake')).click()`);
  await waitFor(`document.querySelector('.kiosk-cookbook__back') !== null && document.body.innerText.includes('Bake until golden.')`);
  const recipeText = (await evaluate('document.body.innerText')).toLowerCase();
  for (const expected of ['kiosk lemon cake', 'ingredients', '200 g flour', 'method', 'beat the batter.', 'cool before slicing.']) {
    assert.ok(recipeText.includes(expected), 'the open recipe shows ' + expected);
  }
  assert.ok(await evaluate(`document.querySelector('[data-kiosk-pause]') !== null`), 'the open recipe pauses rotation');
  await waitFor(`(() => { const img = document.querySelector('.kiosk-recipe__photo img'); return Boolean(img && img.complete && img.naturalWidth > 0); })()`);
  assert.ok(await evaluate(`document.querySelector('.kiosk-recipe__photo img').getAttribute('src').startsWith('/api/recipes/')`), 'the saved photo comes from the recipe photo route');
  const photoBox = await evaluate(`(() => { const box = document.querySelector('.kiosk-recipe__photo').getBoundingClientRect(); return { width: box.width, height: box.height, left: box.left }; })()`);
  assert.ok(photoBox.width >= 300 && photoBox.height >= 200, 'the recipe photo has a useful size on the wall, got ' + photoBox.width + '×' + photoBox.height);
  const textLeft = await evaluate(`document.querySelector('.kiosk-recipe__text').getBoundingClientRect().left`);
  assert.ok(photoBox.left > textLeft, 'the photo sits beside the recipe text');
  const ingredientPx = await evaluate(`parseFloat(getComputedStyle(document.querySelector('.kiosk-recipe__ingredients')).fontSize)`);
  assert.ok(ingredientPx >= 24, 'the open recipe uses large type on a full page, got ' + ingredientPx + 'px');
  const methodPx = await evaluate(`parseFloat(getComputedStyle(document.querySelector('.kiosk-cookbook__steps')).fontSize)`);
  assert.ok(methodPx >= 24, 'the method uses large type on a full page, got ' + methodPx + 'px');
  const titlePx = await evaluate(`parseFloat(getComputedStyle(document.querySelector('.kiosk-panel--cookbook .kiosk-panel__head h2')).fontSize)`);
  assert.ok(titlePx >= 32, 'the recipe title is large on a full page, got ' + titlePx + 'px');
  checks.push('a recipe opens with ingredients, method and its saved photo at reading size');
  await screenshot('cookbook-recipe.png');

  // The wall must not rotate away while the recipe is open: with a ten-second
  // dwell, twenty-five seconds without a change proves the page holds.
  const openPage = await currentPageLabel();
  assert.ok(openPage.includes('Cookbook'), 'the open recipe sits on the Cookbook page');
  await delay(25_000);
  assert.ok(await evaluate(`document.body.innerText.includes('Bake until golden.')`), 'the open recipe is still on screen after two dwells');
  assert.equal(await currentPageLabel(), openPage, 'the kiosk did not rotate away');
  checks.push('the page does not rotate while a recipe is open');

  // Back closes the recipe first.
  await key('Escape', 27);
  await waitFor(`document.querySelectorAll('.kiosk-cookbook__row').length > 0 && !document.body.innerText.includes('Bake until golden.')`);
  assert.ok(await evaluate(`document.querySelector('.kiosk-root') !== null`), 'the first Back keeps the kiosk open');
  checks.push('Back returns to the list and leaves the kiosk open');

  // With the recipe closed, the wall rotates again after the quiet spell.
  await waitFor(`document.querySelector('.kiosk-pager__dot[aria-current="page"]')?.getAttribute('aria-label') !== ${JSON.stringify(openPage)}`, 450);
  checks.push('rotation resumes once the recipe is closed');

  // The next Back leaves the kiosk.
  await key('Escape', 27);
  await waitFor(`document.querySelector('.kiosk-root') === null`);
  checks.push('the next Back exits the kiosk');

  assert.deepEqual(exceptions, [], 'the page ran without script errors');
  console.log('OK: ' + checks.join('; '));
} finally {
  try { ws?.close(); } catch { /* already closed */ }
  chrome.kill('SIGKILL');
  await app.close();
  rmSync(path.join(dir, 'chrome'), { recursive: true, force: true });
}
