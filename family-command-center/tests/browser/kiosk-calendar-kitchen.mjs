// Source-only browser regression for Kiosk Studio calendar views and the
// Kitchen recipe/ingredient workflow.
// Run: node --import tsx tests/browser/kiosk-calendar-kitchen.mjs
// Set KEEP_DIR=1 to keep screenshots for inspection.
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

const root = process.cwd();
const dir = mkdtempSync(path.join(tmpdir(), 'fcc-kiosk-kitchen-'));
const freePort = async () => {
  const socket = createServer();
  await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  return port;
};
const localPort = await freePort();
const webDir = path.join(dir, 'web');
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
    const file = path.join(dir, name);
    writeFileSync(file, Buffer.from(result.data, 'base64'));
    console.log('Screenshot: ' + file);
  };
  await call('Page.enable');
  await call('Network.enable');
  await call('Runtime.enable');

  /* ---------------------- household, recipe, meal, events ------------------ */
  const timezone = 'America/New_York';
  const setupResponse = await fetch(base + '/api/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      householdName: 'Kiosk Kitchen Household', adminName: 'Kiosk Admin',
      timezone, password: 'kiosk-browser-password', pin: '1234',
    }),
  });
  assert.equal(setupResponse.status, 200, await setupResponse.clone().text());
  const setup = await setupResponse.json();
  const adminCookie = setupResponse.headers.get('set-cookie').split(';')[0];
  const admin = async (url, method = 'GET', body) => {
    const response = await fetch(base + url, {
      method,
      headers: { cookie: adminCookie, origin: base, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.ok(response.ok, await response.clone().text());
    return response.json();
  };
  const adminId = setup.me?.id ?? (await admin('/api/bootstrap')).me.id;
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const [ty, tm, td] = today.split('-').map(Number);
  const dayOfWeek = new Date(Date.UTC(ty, tm - 1, td)).getUTCDay();
  const weekDate = (offset) => {
    const value = new Date(Date.UTC(ty, tm - 1, td - dayOfWeek + offset));
    return value.toISOString().slice(0, 10);
  };
  const picnicDate = weekDate(3) === today ? weekDate(4) : weekDate(3);
  const earlierDate = td > 1 ? `${ty}-${String(tm).padStart(2, '0')}-01` : null;
  const fixtureEvents = [['Kiosk dentist', today], ['Week picnic', picnicDate]];
  if (earlierDate) fixtureEvents.push(['Earlier checkup', earlierDate]);
  const fixtureEventRecords = [];
  for (const [title, date] of fixtureEvents) {
    const created = await admin('/api/events', 'POST', {
      title, date, startTime: '17:00', endTime: '18:00', participantIds: [adminId],
    });
    fixtureEventRecords.push({ id: created.event.id, title, date });
  }
  const recipe = (await admin('/api/recipes', 'POST', {
    title: 'Kiosk stew', description: 'A stew for the wall.',
    ingredients: [{ name: 'carrots', quantity: '2', unit: 'cups' }, { name: 'onions', quantity: '1', unit: '' }],
    instructions: ['Chop and simmer.'], servings: '4 bowls', prepMinutes: 10, cookMinutes: 30,
    category: 'Dinner', dietaryLabels: [], sourceUrl: '', sourceAttribution: '', photo: null,
    notes: 'Stir now and then.', favorite: false,
  })).recipe;
  await admin('/api/meals', 'PUT', {
    date: today, mealType: 'dinner', title: recipe.title,
    recipe: { id: recipe.id, version: recipe.version },
    baseServings: 4, servings: 4, assignedTo: adminId,
  });

  const setCalendarView = async (view) => {
    const studio = defaultKioskStudio();
    studio.pages = studio.pages.map((page) => ({
      ...page,
      dwellSeconds: 300,
      ...(page.id === 'calendar' ? { options: { ...(page.options ?? {}), calendar: { view } } } : {}),
    }));
    studio.idlePauseSeconds = 30;
    const current = await admin('/api/settings');
    await admin('/api/settings', 'PATCH', {
      settings: { kioskStudio: studio, kioskStudioRev: current.settings?.kioskStudioRev ?? 0 },
    });
  };

  // A paired TV in remote mode signs in as the administrator, so the Kitchen
  // ingredient action is available exactly as it is on an interactive screen.
  const tvKey = 'kiosk-browser-tv';
  await admin('/api/frame/device', 'PUT', {
    key: tvKey, name: 'Browser TV', interactionMode: 'remote', pinInput: 'keypad',
  });
  const tvLogin = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base, 'x-fcc-tv-key': tvKey },
    body: JSON.stringify({ profileId: adminId, secret: '1234', device: 'tv' }),
  });
  assert.equal(tvLogin.status, 200, await tvLogin.clone().text());
  const tvCookie = tvLogin.headers.get('set-cookie').split(';')[0];
  const tvPost = async (url, body) => {
    const response = await fetch(base + url, {
      method: 'POST',
      headers: { cookie: tvCookie, 'content-type': 'application/json', origin: base },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 200, await response.clone().text());
  };
  await tvPost('/api/tv/lock', {});
  await tvPost('/api/tv/profile', { profileId: adminId, secret: '1234' });
  const [cookieName, cookieValue] = tvCookie.split('=');
  await call('Network.setCookie', { name: cookieName, value: cookieValue, url: base });
  await call('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  const openPage = async (view, page) => {
    await setCalendarView(view);
    await call('Page.navigate', { url: `${base}/?tv=1&kiosk=1&page=${page}` });
    await waitFor(`document.readyState === 'complete' && document.querySelector('.kiosk-root') !== null`);
  };
  const key = async (name, code) => {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name, windowsVirtualKeyCode: code });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code });
    await delay(200);
  };

  /* ------------------------------ week view -------------------------------- */
  await openPage('week', 'calendar');
  await waitFor(`document.querySelector('[data-calendar-view="week"]') !== null`);
  assert.equal(await evaluate(`document.querySelectorAll('.kiosk-calendar-week__day').length`), 7,
    'the week view has seven day columns');
  const weekText = await evaluate('document.body.innerText');
  assert.ok(weekText.includes('Kiosk dentist'), 'the week view shows a today event');
  assert.ok(weekText.includes('Week picnic'), 'the week view shows a later event in the same week');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.kiosk-calendar-week')).display`), 'grid',
    'the week view uses a seven-column grid');
  assert.ok(await evaluate(`document.querySelectorAll('.kiosk-calendar-event__person').length > 0`),
    'week events show family member avatars');
  assert.ok(weekText.includes('Kiosk Admin'), 'the week legend names family members');
  checks.push('week view shows seven days with events across the week and member identity');
  await screenshot('calendar-week.png');

  /* ------------------------------- day view -------------------------------- */
  await openPage('day', 'calendar');
  await waitFor(`document.querySelector('[data-calendar-view="day"]') !== null`);
  const dayText = await evaluate('document.body.innerText');
  assert.ok(dayText.includes('Kiosk dentist'), 'the day view shows today');
  assert.equal(dayText.includes('Week picnic'), false, 'the day view leaves out other days');
  checks.push('day view shows today only');
  await screenshot('calendar-day.png');

  /* ------------------------------ month view ------------------------------- */
  await openPage('month', 'calendar');
  await waitFor(`document.querySelector('[data-calendar-view="month"]') !== null`);
  const monthText = await evaluate('document.body.innerText');
  assert.ok(monthText.includes('Kiosk dentist'), 'the month view still shows today');
  if (earlierDate) {
    assert.ok(await evaluate(`[...document.querySelectorAll('.kiosk-agenda h3')].some((el) => el.textContent.trim() === 'Earlier this month')`),
      'the month agenda lists earlier days under Earlier this month');
    assert.ok(await evaluate(`[...document.querySelectorAll('.kiosk-agenda__title')].some((el) => el.textContent.trim() === 'Earlier checkup')`),
      'an earlier-month event has a full-title agenda row');
    const monthCounts = await evaluate(`(() => ({
      agenda: document.querySelectorAll('.kiosk-agenda__title').length,
      panel: Number.parseInt(document.querySelector('.kiosk-panel--calendar-board .kiosk-count')?.textContent ?? '', 10),
    }))()`);
    assert.equal(monthCounts.agenda, monthCounts.panel, 'the month agenda lists every event in the month');
  }
  checks.push('month view keeps today and lists earlier-month events with full agenda titles');

  // Edge case for the TV month agenda: show only earlier-month events. It must
  // not show a false "Nothing on the calendar." message or an empty Upcoming
  // heading, and the Earlier this month rows must remain.
  if (earlierDate) {
    for (const record of fixtureEventRecords) {
      if (record.title !== 'Earlier checkup') await admin(`/api/events/${record.id}`, 'DELETE');
    }
    await openPage('month', 'calendar');
    await waitFor(`document.querySelector('[data-calendar-view="month"]') !== null`);
    const pastOnly = await evaluate(`(() => ({
      headings: [...document.querySelectorAll('.kiosk-agenda h3')].map((el) => el.textContent.trim()),
      titles: [...document.querySelectorAll('.kiosk-agenda__title')].map((el) => el.textContent.trim()),
      text: document.querySelector('.kiosk-agenda')?.innerText ?? '',
    }))()`);
    assert.deepEqual(pastOnly.headings, ['Earlier this month'], 'a past-only agenda shows only the Earlier this month heading');
    assert.equal(pastOnly.text.includes('Nothing on the calendar.'), false, 'a past-only agenda does not claim the calendar is empty');
    assert.ok(pastOnly.titles.includes('Earlier checkup'), 'a past-only agenda keeps its earlier event');
    checks.push('past-only month agenda shows Earlier this month without a false empty state');
  }

  // Today-only agenda: no empty Coming up heading, and no empty-state text.
  for (const record of fixtureEventRecords) {
    await admin(`/api/events/${record.id}`, 'DELETE').catch(() => undefined);
  }
  const todayOnly = await admin('/api/events', 'POST', {
    title: 'Today only', date: today, startTime: '17:00', endTime: '18:00', participantIds: [adminId],
  });
  await openPage('month', 'calendar');
  await waitFor(`document.querySelector('[data-calendar-view="month"]') !== null`);
  const todayOnlyView = await evaluate(`(() => ({
    headings: [...document.querySelectorAll('.kiosk-agenda h3')].map((el) => el.textContent.trim()),
    titles: [...document.querySelectorAll('.kiosk-agenda__title')].map((el) => el.textContent.trim()),
    text: document.querySelector('.kiosk-agenda')?.innerText ?? '',
  }))()`);
  assert.deepEqual(todayOnlyView.headings, ['Today'], 'a today-only agenda has no empty Coming up or Upcoming heading');
  assert.equal(todayOnlyView.text.includes('Nothing on the calendar.'), false, 'a today-only agenda is not empty');
  assert.ok(todayOnlyView.titles.includes('Today only'), 'a today-only agenda keeps its event');
  checks.push('today-only month agenda has no empty heading or empty-state message');
  await admin(`/api/events/${todayOnly.event.id}`, 'DELETE');

  /* ------------------------ Kitchen recipe and action ---------------------- */
  await openPage('month', 'kitchen');
  await waitFor(`document.querySelector('.kiosk-panel--kitchen') !== null`);
  const kitchenText = await evaluate('document.body.innerText');
  for (const expected of ['kiosk stew', "tonight's recipe", '2 cups carrots', '1 onions', 'chop and simmer.']) {
    assert.ok(kitchenText.toLowerCase().includes(expected), 'the Kitchen page shows ' + expected);
  }
  const actionLabel = await evaluate(`document.querySelector('.kiosk-recipe__action')?.innerText.trim() ?? ''`);
  assert.ok(actionLabel.toLowerCase().includes('review ingredients'), 'the Kitchen page offers ingredient review');
  const actionFont = await evaluate(`parseFloat(getComputedStyle(document.querySelector('.kiosk-recipe__action')).fontSize)`);
  assert.ok(actionFont >= 15, 'the ingredient action is readable on the wall, got ' + actionFont + 'px');
  checks.push('the Kitchen page shows saved recipe details and the reviewed ingredient action');
  await screenshot('kitchen-recipe.png');

  await evaluate(`document.querySelector('.kiosk-recipe__action').click()`);
  await waitFor(`document.querySelector('[role="dialog"]') !== null && document.body.innerText.includes('Review ingredients')`);
  await waitFor(`document.querySelector('[role="dialog"] input[type="checkbox"]') !== null`);
  const dialogText = await evaluate(`document.querySelector('[role="dialog"]').innerText`);
  assert.ok(dialogText.toLowerCase().includes('kiosk stew'), 'the review dialog names the meal');
  assert.ok(await evaluate(`(() => { const button = [...document.querySelectorAll('[role="dialog"] button')].find((item) => /add \\d+ to groceries/i.test(item.innerText)); return Boolean(button && !button.disabled); })()`),
    'the reviewed ingredient rows can be added to groceries');
  await screenshot('kitchen-review-dialog.png');
  await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find((item) => /add \\d+ to groceries/i.test(item.innerText)).click()`);
  await waitFor(`document.querySelector('[role="dialog"]') === null`);
  const groceries = await admin('/api/groceries');
  const itemNames = (groceries.items ?? []).map((item) => item.name);
  assert.ok(itemNames.includes('carrots') && itemNames.includes('onions'), 'the reviewed ingredients reach the shopping list');
  const afterText = await evaluate('document.body.innerText');
  assert.ok(afterText.toLowerCase().includes('kiosk stew'), 'the Kitchen page stays open after the review');
  checks.push('the review dialog adds the checked ingredients to groceries and returns to Kitchen');

  // Back closes the ingredient review first, then the open recipe, without
  // leaving the kiosk for the TV profile picker.
  await call('Page.navigate', { url: `${base}/?tv=1&kiosk=1&page=cookbook` });
  await waitFor(`document.querySelectorAll('.kiosk-cookbook__row').length > 0`);
  await evaluate(`[...document.querySelectorAll('.kiosk-cookbook__row')].find((row) => row.textContent.includes('Kiosk stew')).click()`);
  await waitFor(`document.querySelector('.kiosk-cookbook--open') !== null && document.body.innerText.toLowerCase().includes('chop and simmer')`);
  await evaluate(`document.querySelector('.kiosk-recipe__action').click()`);
  await waitFor(`document.querySelector('[role="dialog"]') !== null`);
  await key('Escape', 27);
  await waitFor(`document.querySelector('[role="dialog"]') === null && document.querySelector('.kiosk-cookbook--open') !== null`, 50);
  await key('Escape', 27);
  await waitFor(`document.querySelectorAll('.kiosk-cookbook__row').length > 0 && document.querySelector('.kiosk-root') !== null && document.querySelector('[data-focus-key^="viewer-"]') === null`, 50);
  checks.push('Back closes ingredient review, then the open recipe, without leaving the kiosk');

  // Display-only screens keep the recipe details but lose the grocery action.
  await admin('/api/frame/device', 'PUT', { key: tvKey, interactionMode: 'display' });
  await call('Page.navigate', { url: `${base}/?tv=1&kiosk=1&page=kitchen` });
  await waitFor(`document.querySelector('.kiosk-panel--kitchen') !== null && document.body.innerText.toLowerCase().includes('2 cups carrots')`);
  assert.equal(await evaluate(`document.querySelector('.kiosk-recipe__action') === null`), true,
    'a display-only screen offers no ingredient action');
  checks.push('display-only mode hides the ingredient action');

  // A profile without recipe access gets the notice, not recipe details or the action.
  await admin('/api/frame/device', 'PUT', { key: tvKey, interactionMode: 'remote' });
  const restricted = (await admin('/api/profiles', 'POST', {
    displayName: 'Restricted Cook', role: 'parent', avatar: '👩', color: '#f59e0b', pin: '5678',
  })).profile;
  await admin(`/api/profiles/${restricted.id}/permissions`, 'PUT', { permissions: { view_recipes: false } });
  const restrictedLogin = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base, 'x-fcc-tv-key': tvKey },
    body: JSON.stringify({ profileId: restricted.id, secret: '5678', device: 'tv' }),
  });
  assert.equal(restrictedLogin.status, 200, await restrictedLogin.clone().text());
  const restrictedCookie = restrictedLogin.headers.get('set-cookie').split(';')[0];
  const restrictedPost = async (url, body) => {
    const response = await fetch(base + url, {
      method: 'POST',
      headers: { cookie: restrictedCookie, 'content-type': 'application/json', origin: base },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 200, await response.clone().text());
  };
  await restrictedPost('/api/tv/lock', {});
  await restrictedPost('/api/tv/profile', { profileId: restricted.id, secret: '5678' });
  const [restrictedName, restrictedValue] = restrictedCookie.split('=');
  await call('Network.setCookie', { name: restrictedName, value: restrictedValue, url: base });
  await call('Page.navigate', { url: `${base}/?tv=1&kiosk=1&page=kitchen` });
  await waitFor(`document.querySelector('.kiosk-panel--kitchen') !== null && document.body.innerText.toLowerCase().includes('kiosk stew')`);
  const restrictedText = await evaluate('document.body.innerText');
  assert.equal(restrictedText.includes('2 cups carrots'), false, 'recipe ingredients are withheld without recipe access');
  assert.ok(restrictedText.toLowerCase().includes('recipe details are not available for this profile'),
    'the Kitchen page explains why the recipe is hidden');
  assert.equal(await evaluate(`document.querySelector('.kiosk-recipe__action') === null`), true,
    'a profile without recipe access gets no ingredient action');
  checks.push('a profile without recipe access sees a notice and no action');

  assert.deepEqual(exceptions, [], 'the page ran without script errors');
  console.log('OK: ' + checks.join('; '));
} finally {
  try { ws?.close(); } catch { /* already closed */ }
  chrome.kill('SIGKILL');
  await delay(300);
  await app.close();
  if (!process.env.KEEP_DIR) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch { /* Chrome can still be releasing its profile folder */ }
  }
  else console.log('Kept: ' + dir);
}
