// Synthetic visual-refinement evidence and regression harness.
//
// Runs the built server + built web client in dist/ (not the Vite dev server),
// seeds a disposable "The Maple House" household in a temporary data directory,
// captures the agreed viewports, and measures the layout/readability contracts.
//
//   node --import tsx tests/browser/visual-refinement.mjs --out docs/qa/visual-refinement/0.9.8-2026-12-16/before --label before
//   node --import tsx tests/browser/visual-refinement.mjs --out docs/qa/visual-refinement/0.9.8-2026-12-16/after --label after --assert
//
// No production data, weather provider or network service is used.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root = process.cwd();
const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};
const has = (name) => args.includes(`--${name}`);
const outDir = path.resolve(flag('out') ?? path.join('docs/qa/visual-refinement/0.9.8-2026-12-16', flag('label') ?? 'capture'));
const label = flag('label') ?? 'capture';
const shouldAssert = has('assert');
// --server-root + --node-bin run the same checks against an extracted package.
const serverRoot = path.resolve(flag('server-root') ?? root);
const nodeBin = flag('node-bin') ?? process.execPath;
const pkg = JSON.parse(readFileSync(path.join(serverRoot, 'package.json'), 'utf8'));
const chromeBin = [
  process.env.CHROME_BIN,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome-stable',
].filter(Boolean).find((file) => existsSync(file));
let sourceCommit = 'unknown';
try {
  sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim();
} catch { /* not a git checkout */ }

function freePort() {
  return new Promise((resolve, reject) => {
    const socket = createServer();
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => {
      const port = socket.address().port;
      socket.close(() => resolve(port));
    });
  });
}

const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'fcc-visual-'));
const dataDir = path.join(tempRoot, 'data');
const chromeDir = path.join(tempRoot, 'chrome');
let server;
let chrome;
let ws;

function stopProcess(child) {
  if (!child || child.exitCode !== null) return;
  try { child.kill('SIGTERM'); } catch { /* already gone */ }
}

async function waitForFile(file, timeoutMs = 12000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (existsSync(file)) return;
    await delay(80);
  }
  throw new Error(`Timed out waiting for ${file}`);
}

try {
  if (!existsSync(path.join(serverRoot, 'dist/server/index.js')) || !existsSync(path.join(serverRoot, 'dist/web/index.html'))) {
    throw new Error(`No built app in ${serverRoot}; run npm run build first`);
  }
  mkdirSync(outDir, { recursive: true });
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  server = spawn(nodeBin, ['dist/server/index.js'], {
    cwd: serverRoot,
    env: {
      ...process.env,
      FCC_DATA_DIR: dataDir,
      FCC_PORT: String(port),
      FCC_HOST: '127.0.0.1',
      FCC_LAN_ACCESS: '0',
      FCC_LOG_LEVEL: 'error',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let serverErr = '';
  server.stderr.on('data', (chunk) => { serverErr += String(chunk); });
  let healthy = false;
  for (let i = 0; i < 150; i++) {
    if (server.exitCode !== null) break;
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) { healthy = true; break; }
    } catch { /* starting */ }
    await delay(100);
  }
  if (!healthy) throw new Error(`Packaged server did not start: ${serverErr || server.exitCode}`);

  const jsonRequest = async (url, method = 'GET', body, token) => {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        origin: base,
        ...(token ? { cookie: `fcc_session=${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`${method} ${url} failed (${response.status}): ${JSON.stringify(payload)}`);
    return payload;
  };

  /* ------------------------- deterministic fixture ------------------------- */
  const setup = await jsonRequest('/api/setup', 'POST', {
    householdName: 'The Maple House',
    timezone: 'America/New_York',
    adminName: 'Alex',
    password: 'MapleHouse!2026',
    pin: '2468',
    loadSampleData: true,
    color: '#3b82f6',
  });
  const token = setup.token;
  const profilesResponse = await jsonRequest('/api/profiles', 'GET', undefined, token);
  const profiles = (profilesResponse.profiles ?? []).filter((profile) => profile.active !== false);
  assert.ok(profiles.length >= 4, `sample fixture has four members (got ${profiles.length})`);
  const [alex, sam, emma, liam] = profiles;
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const addDays = (date, days) => {
    const d = new Date(`${date}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const fixtureEvents = [
    {
      title: "Maya's piano recital rehearsal",
      date: today, startTime: '16:30', endTime: '17:30', category: 'activities',
      location: 'Miller Music Studio', participantIds: [emma.id],
    },
    {
      title: 'Maple House family dinner and weekly planning',
      date: today, startTime: '18:30', endTime: '19:30', category: 'family',
      location: 'Home', participantIds: profiles.map((p) => p.id),
    },
    {
      title: 'Parent–teacher conference — Room 12',
      date: addDays(today, 1), startTime: '18:30', endTime: '19:30', category: 'school',
      location: 'Riverside Elementary', participantIds: [alex.id, sam.id],
    },
    {
      title: 'Weekend soccer tournament at Northside Sports Complex',
      date: addDays(today, 2), startTime: '09:00', endTime: '12:00', category: 'sports',
      location: 'Northside Sports Complex', participantIds: [liam.id],
    },
    {
      title: 'Dentist appointment — Bright Smiles Dental Clinic',
      date: addDays(today, 3), startTime: '16:00', endTime: '17:00', category: 'health',
      location: 'Bright Smiles Dental', participantIds: [emma.id],
    },
    {
      title: 'Alex — quarterly planning review with the regional leadership team',
      date: addDays(today, 4), startTime: '10:00', endTime: '11:30', category: 'work',
      location: 'Downtown Office', participantIds: [alex.id],
    },
    {
      title: 'Winter break begins — school closed',
      date: addDays(today, 6), endDate: addDays(today, 8), allDay: true, category: 'holiday',
      location: null, participantIds: profiles.map((p) => p.id),
    },
    {
      title: "Grandma Rose's 70th birthday dinner at the lake house",
      date: addDays(today, 9), startTime: '18:00', endTime: '20:00', category: 'birthday',
      location: 'Lake House', participantIds: profiles.map((p) => p.id),
    },
  ];
  if (Number(today.slice(8, 10)) > 1) {
    fixtureEvents.push({
      title: 'Earlier this month — library books and school forms',
      date: addDays(today, -1), startTime: '15:00', endTime: '16:00', category: 'family',
      location: 'Maple Library', participantIds: [alex.id],
    });
  }
  for (const event of fixtureEvents) {
    await jsonRequest('/api/events', 'POST', event, token);
  }

  /* ------------------------------- browser -------------------------------- */
  if (!chromeBin) throw new Error('No Chrome/Chromium binary found; set CHROME_BIN');
  chrome = spawn(chromeBin, [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
    '--no-first-run', '--disable-background-networking', '--no-proxy-server',
    '--disable-extensions', '--mute-audio', '--remote-debugging-port=0',
    '--window-size=1600,1000', `--user-data-dir=${chromeDir}`, 'about:blank',
  ], { stdio: 'ignore' });
  const activeFile = path.join(chromeDir, 'DevToolsActivePort');
  await waitForFile(activeFile);
  const debugPort = readFileSync(activeFile, 'utf8').split('\n')[0];
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
  ws = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 1;
  const pending = new Map();
  const exceptions = [];
  ws.onmessage = (message) => {
    const payload = JSON.parse(String(message.data));
    if (payload.id && pending.has(payload.id)) {
      const { resolve, reject } = pending.get(payload.id);
      pending.delete(payload.id);
      if (payload.error) reject(new Error(payload.error.message));
      else resolve(payload.result);
    } else if (payload.method === 'Runtime.exceptionThrown') {
      exceptions.push(payload.params?.exceptionDetails?.text ?? 'unknown exception');
    } else if (payload.method === 'Runtime.consoleAPICalled' && payload.params?.type === 'error') {
      exceptions.push(payload.params.args?.map((item) => item.value ?? item.description ?? '').join(' '));
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'Evaluation failed');
    }
    return result.result?.value;
  };
  const waitFor = async (expression, timeoutMs = 8000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (await evaluate(`Boolean(${expression})`)) return;
      await delay(80);
    }
    throw new Error(`Timed out waiting for ${expression}`);
  };

  const pressKey = async (key, keyCode, waitMs = 140) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: keyCode });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: keyCode });
    await delay(waitMs);
  };

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');
  await send('Network.setCookie', { name: 'fcc_session', value: token, url: base, path: '/', httpOnly: true });
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });

  const setViewport = async (width, height, mobile = false) => {
    await send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile, screenWidth: width, screenHeight: height,
    });
    await send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
  };

  const setAppearance = async (mode) => {
    await evaluate(`(() => {
      if (${JSON.stringify(mode)} === 'dark') localStorage.removeItem('fcc.appearance.v2');
      else if (${JSON.stringify(mode)} === 'light') localStorage.setItem('fcc.appearance.v2', JSON.stringify({
        theme: { id: 'warm' },
        background: { kind: 'theme', value: 'theme' },
        tint: 0, tintMode: 'dark', blur: 0, panelOpacity: 100, preset: 'clear',
      }));
      else localStorage.setItem('fcc.appearance.v2', JSON.stringify({
        theme: { id: 'slate' },
        background: { kind: 'solid', value: '#101d33' },
        tint: 55, tintMode: 'dark', blur: 0, panelOpacity: 92, preset: 'custom',
      }));
    })()`);
  };

  const navigate = async (route, readyExpression = 'document.querySelector("#main-content")') => {
    await send('Page.navigate', { url: `${base}${route}` });
    await delay(180);
    await waitFor(readyExpression);
    await evaluate(`(() => {
      let style = document.getElementById('qa-still');
      if (!style) {
        style = document.createElement('style');
        style.id = 'qa-still';
        style.textContent = '*,*::before,*::after{animation-duration:0s!important;transition-duration:0s!important;caret-color:transparent!important}';
        document.head.appendChild(style);
      }
      return true;
    })()`);
    await delay(320);
  };

  const clickByText = async (selector, text) => {
    const clicked = await evaluate(`(() => {
      const target = [...document.querySelectorAll(${JSON.stringify(selector)})].find((el) => el.textContent.trim() === ${JSON.stringify(text)});
      if (!target) return false;
      target.click();
      return true;
    })()`);
    assert.ok(clicked, `found ${selector} with text ${text}`);
    await delay(350);
  };

  const screenshot = async (name) => {
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const file = path.join(outDir, `${name}.png`);
    writeFileSync(file, Buffer.from(result.data, 'base64'));
    return path.relative(root, file);
  };

  const shotMeta = [];
  const capture = async (name, route, viewport, options = {}) => {
    await setViewport(viewport.width, viewport.height, viewport.mobile ?? false);
    await navigate(route, options.ready ?? 'document.querySelector("#main-content")');
    if (options.beforeShot) await options.beforeShot();
    const measurements = options.measure ? await options.measure() : null;
    const file = await screenshot(name);
    shotMeta.push({ name, file, route, viewport, appearance: 'dark', measurements });
    return measurements;
  };

  const desktop = { width: 1600, height: 1000 };
  const phone = { width: 430, height: 932, mobile: true };
  const tv = { width: 1920, height: 1080 };

  const mobileMeasure = () => evaluate(`(() => {
    const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom) }; };
    const stats = [...document.querySelectorAll('.stat-row .stat')].map(rect);
    const firstPanel = document.querySelector('.dashboard-grid .panel');
    const firstEvent = document.querySelector('.dashboard-grid .row-item');
    const actionBar = document.querySelector('.action-bar');
    const nav = document.querySelector('.sidebar');
    const actionStyle = actionBar ? getComputedStyle(actionBar) : null;
    const targets = [...document.querySelectorAll('.action-bar__btn, .sidebar .nav-item, .cal-tab, .cal-toolbar .chip')].map((el) => ({ label: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 32), rect: rect(el) }));
    return {
      viewport: { w: innerWidth, h: innerHeight },
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      stats,
      statsRows: new Set(stats.map((s) => s.y)).size,
      statsBottom: stats.length ? Math.max(...stats.map((s) => s.bottom)) : null,
      firstPanelTop: rect(firstPanel)?.y ?? null,
      firstEventTop: rect(firstEvent)?.y ?? null,
      actionBar: rect(actionBar),
      actionBarPosition: actionStyle?.position ?? null,
      nav: rect(nav),
      scrollHeight: document.documentElement.scrollHeight,
      targets,
    };
  })()`);

  const calendarMeasure = () => evaluate(`(() => {
    const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom) }; };
    const firstChip = document.querySelector('.cal-event');
    const chipStyle = firstChip ? getComputedStyle(firstChip) : null;
    const eventWithCategory = [...document.querySelectorAll('.row-item')].find((el) => el.querySelector('.row-item__bar'));
    const bar = eventWithCategory?.querySelector('.row-item__bar');
    const barStyle = bar ? getComputedStyle(bar) : null;
    const actionBar = document.querySelector('.action-bar');
    const actionStyle = actionBar ? getComputedStyle(actionBar) : null;
    return {
      viewport: { w: innerWidth, h: innerHeight },
      documentWidth: document.documentElement.scrollWidth,
      grid: rect(document.querySelector('.cal-grid')),
      weekGrid: Boolean(document.querySelector('.week-grid')),
      monthGrid: Boolean(document.querySelector('.cal-grid')),
      dayRows: document.querySelectorAll('.panel .row-item').length,
      agendaDays: document.querySelectorAll('.agenda-day').length,
      chipFontSize: chipStyle?.fontSize ?? null,
      chipBorderLeft: chipStyle?.borderLeftWidth ?? null,
      barWidth: barStyle?.width ?? null,
      actionBar: rect(actionBar),
      actionBarPosition: actionStyle?.position ?? null,
      nav: rect(document.querySelector('.sidebar')),
      scrollHeight: document.documentElement.scrollHeight,
      eventCategories: [...new Set([...document.querySelectorAll('.cal-event:not(.cal-event--more)')].map((el) => getComputedStyle(el).borderLeftColor))],
    };
  })()`);

  const tvMeasure = () => evaluate(`(() => {
    const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom), right: Math.round(r.right) }; };
    const layout = document.querySelector('.kiosk-calendar-layout');
    const calendarEl = document.querySelector('.kiosk-calendar');
    const agendaEl = document.querySelector('.kiosk-agenda');
    const panelEl = document.querySelector('.kiosk-panel--calendar-board');
    const titles = [...document.querySelectorAll('.kiosk-agenda__title')];
    const chips = [...document.querySelectorAll('.kiosk-calendar__chip')];
    const styleOf = (el) => el ? getComputedStyle(el) : null;
    const panelCountText = (panelEl?.querySelector('.kiosk-count')?.textContent ?? '').trim();
    const parsedPanelCount = Number.parseInt(panelCountText, 10);
    const panelCount = Number.isFinite(parsedPanelCount) ? parsedPanelCount : -1;
    const titleClipped = titles.filter((el) => el.scrollWidth > el.clientWidth + 1).length;
    const chipClipped = chips.filter((el) => el.scrollWidth > el.clientWidth + 1).length;
    const itemRects = [...document.querySelectorAll('.kiosk-agenda__item')].map(rect);
    const calendarRect = rect(calendarEl);
    const agendaRect = rect(agendaEl);
    const panelRect = rect(panelEl);
    const body = panelEl?.querySelector('.kiosk-panel__body');
    const bodyScrollable = Boolean(body && body.scrollHeight > body.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(body).overflowY));
    return {
      viewport: { w: innerWidth, h: innerHeight },
      documentWidth: document.documentElement.scrollWidth,
      layout: rect(layout),
      layoutColumns: layout ? getComputedStyle(layout).gridTemplateColumns : null,
      calendar: calendarRect,
      agenda: agendaRect,
      panel: panelRect,
      gridShare: calendarRect && agendaRect ? Math.round((calendarRect.w / (calendarRect.w + agendaRect.w)) * 100) : null,
      calendarDayFont: styleOf(document.querySelector('.kiosk-calendar__day'))?.fontSize ?? null,
      chipFont: styleOf(chips[0])?.fontSize ?? null,
      chipBar: styleOf(chips[0])?.borderLeftWidth ?? null,
      agendaDateFont: styleOf(document.querySelector('.kiosk-agenda__date'))?.fontSize ?? null,
      agendaTitleFont: styleOf(titles[0])?.fontSize ?? null,
      agendaTimeFont: styleOf(document.querySelector('.kiosk-agenda__time'))?.fontSize ?? null,
      agendaLegendFont: styleOf(document.querySelector('.kiosk-agenda__legend'))?.fontSize ?? null,
      categoryLegendCount: document.querySelectorAll('.kiosk-agenda__legend[aria-label="Event categories"] > span').length,
      memberLegendCount: document.querySelectorAll('.kiosk-agenda__legend[aria-label="Family members"] > span').length,
      memberAvatars: document.querySelectorAll('.kiosk-agenda__person').length,
      chipCount: chips.length,
      chipsWithoutTitle: chips.filter((el) => !(el.getAttribute('title') || '').trim()).length,
      agendaItemCount: titles.length,
      panelEventCount: panelCount,
      titleClipped,
      chipClipped,
      visibleAgendaItems: itemRects.filter((item) => item.y >= panelRect.y && item.bottom <= panelRect.bottom + 1).length,
      bodyScrollable,
      agendaItemRects: itemRects.slice(0, 4),
      panelHeader: rect(document.querySelector('.kiosk-panel__head')),
      footer: rect(document.querySelector('.kiosk-footer')),
      titleSamples: titles.slice(0, 4).map((el) => ({ text: el.textContent, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth })),
    };
  })()`);

  /* ---------------------------- dark captures ----------------------------- */
  const mobileDashboardDark = await capture('phone-dashboard-dark', '/', phone, {
    measure: mobileMeasure,
    ready: 'document.querySelector(".stat-row .stat") && document.querySelector(".dashboard-grid .row-item")',
  });
  const mobileCalendarDark = await capture('phone-calendar-dark', '/calendar', phone, {
    measure: calendarMeasure,
    ready: 'document.querySelector(".cal-grid .cal-cell")',
  });
  await capture('desktop-dashboard-dark', '/', desktop, {
    measure: mobileMeasure,
    ready: 'document.querySelector(".stat-row .stat") && document.querySelector(".dashboard-grid .row-item")',
  });
  const desktopMonth = await capture('desktop-calendar-month-dark', '/calendar', desktop, {
    measure: calendarMeasure,
    ready: 'document.querySelector(".cal-grid .cal-cell")',
  });
  const desktopWeek = await capture('desktop-calendar-week-dark', '/calendar', desktop, {
    beforeShot: async () => { await clickByText('.tab', 'Week'); await waitFor('document.querySelector(".week-grid")'); },
    measure: calendarMeasure,
  });
  await capture('desktop-calendar-day-dark', '/calendar', desktop, {
    beforeShot: async () => { await clickByText('.tab', 'Day'); await delay(200); },
    measure: calendarMeasure,
  });
  await capture('desktop-calendar-agenda-dark', '/calendar', desktop, {
    beforeShot: async () => { await clickByText('.tab', 'Agenda'); await waitFor('document.querySelector(".agenda-day")'); },
    measure: calendarMeasure,
  });
  const tvOverview = await capture('tv-overview-dark', '/?tv=1&kiosk=1&page=overview', tv, {
    ready: 'document.querySelector(".kiosk-root") && document.querySelector(".kiosk-panel--calendar-board")',
    measure: async () => evaluate(`(() => {
      const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
      const chips = [...document.querySelectorAll('.kiosk-calendar__chip')];
      const titles = [...document.querySelectorAll('.kiosk-agenda__title')];
      const titleMetrics = titles.map((el) => {
        const style = getComputedStyle(el);
        const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) || 1;
        return {
          lines: Math.max(1, Math.round(el.getBoundingClientRect().height / lineHeight)),
          width: Math.round(el.getBoundingClientRect().width),
          clipped: el.scrollWidth > el.clientWidth + 1,
        };
      });
      const layout = document.querySelector('.kiosk-calendar-layout');
      const panelEl = document.querySelector('.kiosk-panel--calendar-board');
      const body = panelEl?.querySelector('.kiosk-panel__body');
      const panelCountText = (panelEl?.querySelector('.kiosk-count')?.textContent ?? '').trim();
      const parsedPanelCount = Number.parseInt(panelCountText, 10);
      const panelCount = Number.isFinite(parsedPanelCount) ? parsedPanelCount : -1;
      const visibleChars = chips.map((el) => {
        const text = (el.textContent || '').trim();
        if (!text) return 0;
        while (el.scrollWidth > el.clientWidth + 1 && el.textContent.length > 1) el.textContent = el.textContent.slice(0, -1);
        const shown = (el.textContent || '').trim();
        el.textContent = text;
        return shown.length;
      }).sort((a, b) => a - b);
      const medianChars = visibleChars.length ? visibleChars[Math.floor(visibleChars.length / 2)] : 0;
      return {
        viewport: { w: innerWidth, h: innerHeight },
        panels: document.querySelectorAll('.kiosk-slot').length,
        calendar: rect(document.querySelector('.kiosk-calendar')),
        agenda: rect(document.querySelector('.kiosk-agenda')),
        layoutColumns: layout ? getComputedStyle(layout).gridTemplateColumns : null,
        stacked: Boolean(layout && [...layout.children].length === 2 && layout.children[0].getBoundingClientRect().bottom <= layout.children[1].getBoundingClientRect().top + 1),
        agendaItemCount: titles.length,
        panelEventCount: panelCount,
        agendaTitleClipped: titleMetrics.filter((item) => item.clipped).length,
        agendaTitleMaxLines: titleMetrics.length ? Math.max(...titleMetrics.map((item) => item.lines)) : 0,
        agendaTitleMinWidth: titleMetrics.length ? Math.min(...titleMetrics.map((item) => item.width)) : 0,
        agendaTitleFont: titles[0] ? getComputedStyle(titles[0]).fontSize : null,
        bodyScrollable: Boolean(body && body.scrollHeight > body.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(body).overflowY)),
        documentWidth: document.documentElement.scrollWidth,
        chipCount: chips.length,
        chipClipped: chips.filter((el) => el.scrollWidth > el.clientWidth + 1).length,
        chipsWithoutTitle: chips.filter((el) => !(el.getAttribute('title') || '').trim()).length,
        chipMedianChars: medianChars,
        chipFont: chips[0] ? getComputedStyle(chips[0]).fontSize : null,
        chipBar: chips[0] ? getComputedStyle(chips[0]).borderLeftWidth : null,
      };
    })()`),
  });
  // Remote-control reachability: start from the page's live focus, reach the
  // overflowing calendar panel with the D-pad, and scroll an earlier-month
  // row into view using ArrowDown key events only. This runs after the
  // overview screenshot so the saved image stays at the top of the agenda.
  const tvRemoteAgenda = await (async () => {
    await navigate('/?tv=1&kiosk=1&page=overview', 'document.querySelector(".kiosk-root") && document.querySelector(".kiosk-panel--calendar-board")');
    await delay(550);
    const readState = () => evaluate(`(() => {
      const body = document.querySelector('.kiosk-panel--calendar-board .kiosk-panel__body');
      const active = document.activeElement;
      const earlierHeading = [...document.querySelectorAll('.kiosk-agenda h3')].find((el) => el.textContent.trim() === 'Earlier this month');
      const allRows = [...document.querySelectorAll('.kiosk-agenda__item')];
      const earlierRows = earlierHeading ? allRows.filter((el) => earlierHeading.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) : [];
      const target = earlierRows[earlierRows.length - 1] ?? allRows[allRows.length - 1] ?? null;
      const bodyRect = body?.getBoundingClientRect();
      const targetRect = target?.getBoundingClientRect();
      const clipTop = bodyRect ? Math.max(bodyRect.top, 0) : 0;
      const clipBottom = bodyRect ? Math.min(bodyRect.bottom, innerHeight) : 0;
      const targetVisible = Boolean(
        targetRect && bodyRect && targetRect.top >= clipTop - 1 && targetRect.bottom <= clipBottom + 1 &&
        targetRect.bottom > clipTop && targetRect.top < clipBottom,
      );
      return {
        activeTag: active?.tagName ?? null,
        activeClass: typeof active?.className === 'string' ? active.className.trim().slice(0, 80) : '',
        activeText: active ? (active.textContent || active.getAttribute('aria-label') || '').trim().slice(0, 40) : null,
        activeIsCalendarBody: active === body,
        scrollTop: body ? Math.round(body.scrollTop) : null,
        maxScroll: body ? Math.round(body.scrollHeight - body.clientHeight) : null,
        earlierRows: earlierRows.length,
        usedEarlierRow: earlierRows.length > 0,
        targetText: target ? (target.querySelector('.kiosk-agenda__title')?.textContent || target.textContent || '').trim().slice(0, 80) : null,
        targetVisible,
      };
    })()`);
    const initial = await readState();
    let state = initial;
    const trace = [];
    for (let i = 0; i < 6 && !state.activeIsCalendarBody; i++) {
      await pressKey('ArrowDown', 40);
      state = await readState();
      trace.push({ key: 'ArrowDown', activeTag: state.activeTag, activeClass: state.activeClass, scrollTop: state.scrollTop });
    }
    const scrollStart = state.scrollTop;
    let steps = 0;
    for (let i = 0; i < 30 && state.activeIsCalendarBody && !state.targetVisible; i++) {
      await pressKey('ArrowDown', 40);
      state = await readState();
      steps += 1;
      if (trace.length < 8) trace.push({ key: 'ArrowDown', activeTag: state.activeTag, activeClass: state.activeClass, scrollTop: state.scrollTop });
    }
    return {
      initial,
      reachedCalendarBody: state.activeIsCalendarBody,
      scrollStart,
      scrollEnd: state.scrollTop,
      maxScroll: state.maxScroll,
      scrollSteps: steps,
      earlierRows: state.earlierRows,
      usedEarlierRow: state.usedEarlierRow,
      targetText: state.targetText,
      targetVisible: state.targetVisible,
      trace,
    };
  })();
  const tvCalendarDark = await capture('tv-calendar-dark', '/?tv=1&kiosk=1&page=calendar', tv, {
    ready: 'document.querySelector(".kiosk-root .kiosk-panel--calendar-board .kiosk-calendar__cell")',
    measure: tvMeasure,
  });

  /* ---------------------------- light captures ---------------------------- */
  // Navigate to the origin to set the local appearance, then load each route.
  await setViewport(desktop.width, desktop.height);
  await navigate('/');
  await setAppearance('light');
  await navigate('/calendar', 'document.querySelector(".cal-grid .cal-cell")');
  const desktopMonthLight = await (async () => {
    await delay(250);
    const measurements = await calendarMeasure();
    const file = await screenshot('desktop-calendar-month-light');
    shotMeta.push({ name: 'desktop-calendar-month-light', file, route: '/calendar', viewport: desktop, appearance: 'light', measurements });
    return measurements;
  })();
  await setViewport(phone.width, phone.height, true);
  await navigate('/', 'document.querySelector(".stat-row .stat") && document.querySelector(".dashboard-grid .row-item")');
  const mobileDashboardLight = await (async () => {
    await delay(250);
    const measurements = await mobileMeasure();
    const file = await screenshot('phone-dashboard-light');
    shotMeta.push({ name: 'phone-dashboard-light', file, route: '/', viewport: phone, appearance: 'light', measurements });
    return measurements;
  })();
  await setViewport(tv.width, tv.height);
  await navigate('/?tv=1&kiosk=1&page=calendar', 'document.querySelector(".kiosk-root .kiosk-panel--calendar-board .kiosk-calendar__cell")');
  const tvCalendarLight = await (async () => {
    await delay(250);
    const measurements = await tvMeasure();
    const file = await screenshot('tv-calendar-light');
    shotMeta.push({ name: 'tv-calendar-light', file, route: '/?tv=1&kiosk=1&page=calendar', viewport: tv, appearance: 'light', measurements });
    return measurements;
  })();

  /* ------------------------- custom background capture --------------------- */
  await setViewport(desktop.width, desktop.height);
  await navigate('/');
  await setAppearance('custom');
  await navigate('/calendar', 'document.querySelector(".cal-grid .cal-cell")');
  const desktopMonthCustom = await (async () => {
    await delay(250);
    const measurements = await calendarMeasure();
    const file = await screenshot('desktop-calendar-month-custom-bg');
    shotMeta.push({ name: 'desktop-calendar-month-custom-bg', file, route: '/calendar', viewport: desktop, appearance: 'custom solid #101d33, 55% tint, 92% panels', measurements });
    return measurements;
  })();

  /* ----------------------- live automatic theme switch --------------------- */
  await setViewport(desktop.width, desktop.height);
  await navigate('/');
  await evaluate(`localStorage.setItem('fcc.appearance.v2', JSON.stringify({
    theme: { id: 'slate', auto: true, darkId: 'slate', lightId: 'warm' },
    background: { kind: 'theme', value: 'theme' },
    tint: 0, tintMode: 'dark', blur: 0, panelOpacity: 100, preset: 'clear',
  }))`);
  const setColorScheme = (scheme) => send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-reduced-motion', value: 'reduce' },
      { name: 'prefers-color-scheme', value: scheme },
    ],
  });
  await setColorScheme('dark');
  await navigate('/calendar', 'document.querySelector(".cal-grid .cal-cell")');
  const readThemeAccent = () => evaluate(`(() => {
    const parse = (value) => {
      const text = String(value || '').trim();
      if (text.startsWith('#')) {
        const hex = text.slice(1);
        if (hex.length === 3) return [...hex].map((ch) => parseInt(ch + ch, 16));
        return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
      }
      const parts = text.match(/[0-9.]+/g);
      return parts ? parts.slice(0, 3).map(Number) : null;
    };
    const lum = (rgb) => {
      const c = rgb.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const contrast = (a, b) => { const la = lum(a), lb = lum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
    const root = getComputedStyle(document.documentElement);
    const dot = document.querySelector('.cal-legend__dot');
    const marker = dot ? parse(getComputedStyle(dot).backgroundColor) : null;
    const panel = parse(root.getPropertyValue('--panel-1'));
    const panel2 = parse(root.getPropertyValue('--panel-2'));
    return {
      mode: document.documentElement.dataset.themeMode,
      marker: dot ? getComputedStyle(dot).backgroundColor : null,
      panel: root.getPropertyValue('--panel-1').trim(),
      minContrast: marker && panel && panel2 ? Math.round(Math.min(contrast(marker, panel), contrast(marker, panel2)) * 100) / 100 : null,
    };
  })()`);
  const autoDark = await readThemeAccent();
  await setColorScheme('light');
  await delay(350);
  const autoLight = await readThemeAccent();
  await setColorScheme('dark');
  const liveThemeSwitch = { dark: autoDark, light: autoLight };
  await setAppearance('dark');

  /* ---------------------- responsive width measurements -------------------- */
  const widthChecks = [];
  for (const width of [320, 360, 390, 430]) {
    await setViewport(width, 800, true);
    await setAppearance('dark');
    await navigate('/');
    await navigate('/', 'document.querySelector(".stat-row .stat") && document.querySelector(".dashboard-grid .row-item")');
    const home = await evaluate(`(() => {
      const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom), right: Math.round(r.right) }; };
      const bar = document.querySelector('.action-bar');
      const buttons = [...document.querySelectorAll('.action-bar .action-bar__btn, .action-bar button, .action-bar a')].map((el) => ({ text: el.textContent.trim().slice(0, 24), rect: rect(el) }));
      const navItems = [...document.querySelectorAll('.sidebar .nav-item')].map((el) => rect(el));
      return {
        width: innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        statsRows: new Set([...document.querySelectorAll('.stat-row .stat')].map((el) => Math.round(el.getBoundingClientRect().y))).size,
        statsBottom: Math.max(...[...document.querySelectorAll('.stat-row .stat')].map((el) => el.getBoundingClientRect().bottom)),
        scheduleTop: rect(document.querySelector('.dashboard-grid .panel'))?.y ?? null,
        firstEventTop: rect(document.querySelector('.dashboard-grid .row-item'))?.y ?? null,
        actionBar: rect(bar),
        actionBarPosition: bar ? getComputedStyle(bar).position : null,
        actionButtons: buttons,
        minActionHeight: buttons.length ? Math.min(...buttons.map((b) => b.rect.h)) : null,
        minNavHeight: navItems.length ? Math.min(...navItems.map((n) => n.h)) : null,
        actionButtonsDiscovered: [...document.querySelectorAll('.action-bar button, .action-bar a')].map((el) => el.textContent.trim()),
        navOverflow: (() => { const el = document.querySelector('.sidebar__nav'); return el ? el.scrollWidth > el.clientWidth + 1 : false; })(),
        footerOverlap: (() => {
          const bar = document.querySelector('.action-bar');
          const nav = document.querySelector('.sidebar');
          if (!bar || !nav) return false;
          const r = bar.getBoundingClientRect();
          const n = nav.getBoundingClientRect();
          return r.bottom > n.top + 1 && r.top < n.bottom;
        })(),
      };
    })()`);
    await navigate('/calendar', 'document.querySelector(".cal-grid .cal-cell")');
    const calendar = await evaluate(`(() => {
      const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom), right: Math.round(r.right) }; };
      const bar = document.querySelector('.action-bar');
      const buttons = [...document.querySelectorAll('.action-bar button, .action-bar a')].map((el) => ({ text: el.textContent.trim().slice(0, 24), rect: rect(el) }));
      return {
        width: innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        calendarLayoutWidth: rect(document.querySelector('.calendar-layout'))?.w ?? null,
        actionBar: rect(bar),
        actionBarPosition: bar ? getComputedStyle(bar).position : null,
        actionButtons: buttons,
        minActionHeight: buttons.length ? Math.min(...buttons.map((b) => b.rect.h)) : null,
        nav: rect(document.querySelector('.sidebar')),
      };
    })()`);
    widthChecks.push({ width, home, calendar });
  }

  // Large text / zoom equivalent: browser root font scaled to 20px at 390 px.
  await setViewport(390, 844, true);
  await navigate('/', 'document.querySelector(".stat-row .stat")');
  await evaluate('document.documentElement.style.fontSize="20px"');
  await delay(200);
  const largeTextHome = await evaluate(`(() => {
    const stats = [...document.querySelectorAll('.stat-row .stat')].map((el) => el.getBoundingClientRect());
    const bar = document.querySelector('.action-bar');
    return {
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: innerWidth,
      statsBottom: stats.length ? Math.max(...stats.map((r) => r.bottom)) : null,
      scheduleTop: document.querySelector('.dashboard-grid .panel')?.getBoundingClientRect().top ?? null,
      actionBarPosition: bar ? getComputedStyle(bar).position : null,
      actionBarBottom: bar ? Math.round(bar.getBoundingClientRect().bottom) : null,
      navTop: document.querySelector('.sidebar') ? Math.round(document.querySelector('.sidebar').getBoundingClientRect().top) : null,
    };
  })()`);

  // 200% browser zoom equivalent: a 1280-wide desktop shown in 640 CSS px.
  await setViewport(640, 400, false);
  await navigate('/', 'document.querySelector(".stat-row .stat") && document.querySelector(".dashboard-grid .row-item")');
  const zoomHome = await evaluate(`(() => {
    const bar = document.querySelector('.action-bar');
    return { viewportWidth: innerWidth, documentWidth: document.documentElement.scrollWidth, actionBarPosition: bar ? getComputedStyle(bar).position : null };
  })()`);
  await navigate('/calendar', 'document.querySelector(".cal-grid .cal-cell")');
  const zoomCalendar = await evaluate(`(() => {
    const bar = document.querySelector('.action-bar');
    return { viewportWidth: innerWidth, documentWidth: document.documentElement.scrollWidth, actionBarPosition: bar ? getComputedStyle(bar).position : null };
  })()`);
  const zoom200 = { home: zoomHome, calendar: zoomCalendar };

  // Focus visibility and bottom-scroll clearance on the phone.
  await evaluate('document.documentElement.style.fontSize=""');
  await navigate('/calendar', 'document.querySelector(".cal-grid .cal-cell")');
  const phoneBottomClearance = await evaluate(`(async () => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise((resolve) => setTimeout(resolve, 120));
    const interactive = [...document.querySelectorAll('.page button, .page a, .page input')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    const contentInteractive = interactive.filter((el) => !el.closest('.action-bar'));
    const lastContent = contentInteractive.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0];
    const last = interactive.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0];
    const nav = document.querySelector('.sidebar');
    const bar = document.querySelector('.action-bar');
    const navRect = nav ? nav.getBoundingClientRect() : null;
    const barRect = bar ? bar.getBoundingClientRect() : null;
    const barPosition = bar ? getComputedStyle(bar).position : 'static';
    if (lastContent) {
      lastContent.focus({ preventScroll: true });
      lastContent.scrollIntoView({ block: 'nearest' });
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    const lastRect = last ? last.getBoundingClientRect() : null;
    const contentRect = lastContent ? lastContent.getBoundingClientRect() : null;
    return {
      lastText: lastContent ? (lastContent.textContent || lastContent.getAttribute('aria-label') || lastContent.className).trim().slice(0, 40) : null,
      lastBottom: lastRect ? Math.round(lastRect.bottom) : null,
      contentBottom: contentRect ? Math.round(contentRect.bottom) : null,
      navTop: navRect ? Math.round(navRect.top) : null,
      actionTop: barRect ? Math.round(barRect.top) : null,
      actionBottom: barRect ? Math.round(barRect.bottom) : null,
      actionPosition: barPosition,
      coveredByNav: Boolean(contentRect && navRect && contentRect.bottom > navRect.top + 1 && contentRect.top < navRect.bottom),
      coveredByActions: Boolean(contentRect && barRect && barPosition !== 'static' && contentRect.bottom > barRect.top + 1 && contentRect.top < barRect.bottom),
    };
  })()`);

  const summary = {
    label,
    version: pkg.version,
    generatedAt: new Date().toISOString(),
    sourceCommit,
    builtFrom: `${path.relative(root, serverRoot) ? `${path.relative(root, serverRoot)}/` : ''}dist/server/index.js + dist/web/index.html`,
    nodeRuntime: path.relative(root, nodeBin) || nodeBin,
    chrome: chromeBin,
    viewportDefaults: { desktop, phone, tv },
    fixture: {
      household: 'The Maple House',
      timezone: 'America/New_York',
      today,
      members: profiles.map((p) => ({ name: p.displayName, role: p.role, avatar: p.avatar })),
      categories: ['family', 'sports', 'school', 'activities', 'health', 'work', 'holiday', 'birthday'],
      customEvents: fixtureEvents.length,
      sampleData: true,
    },
    captures: shotMeta,
    checks: {
      mobileDashboardDark,
      mobileCalendarDark,
      desktopMonth,
      desktopWeek,
      tvOverview,
      tvRemoteAgenda,
      tvCalendarDark,
      desktopMonthLight,
      mobileDashboardLight,
      tvCalendarLight,
      desktopMonthCustom,
      widthChecks,
      largeTextHome,
      zoom200,
      liveThemeSwitch,
      phoneBottomClearance,
      browserExceptions: exceptions,
    },
  };
  writeFileSync(path.join(outDir, `capture-${label}.json`), `${JSON.stringify(summary, null, 2)}\n`);

  /* --------------------------- acceptance checks --------------------------- */
  if (shouldAssert) {
    assert.deepEqual(exceptions, [], 'no browser console errors or exceptions during captures');
    for (const entry of shotMeta) {
      assert.equal(entry.measurements?.documentWidth <= entry.viewport.width + 1, true, `${entry.name} has no horizontal page overflow`);
    }
    // Phone dashboard: compact 2x2 summaries above the schedule, schedule starts
    // in the first 932 px viewport, and the actions are in flow (not obscuring).
    assert.ok(mobileDashboardDark.statsBottom <= 560, `summary cards are compact (bottom ${mobileDashboardDark.statsBottom})`);
    assert.ok(mobileDashboardDark.firstEventTop != null && mobileDashboardDark.firstEventTop < 932, 'first schedule row starts in the first viewport');
    assert.equal(mobileDashboardDark.actionBarPosition !== 'sticky' && mobileDashboardDark.actionBarPosition !== 'fixed', true, 'mobile actions are in normal flow');
    assert.ok(mobileDashboardDark.firstPanelTop != null && mobileDashboardDark.statsBottom <= mobileDashboardDark.firstPanelTop + 2, 'schedule follows summaries');
    assert.ok(
      mobileDashboardDark.actionBar == null ||
        mobileDashboardDark.actionBar.y >= mobileDashboardDark.nav.y + mobileDashboardDark.nav.h ||
        mobileDashboardDark.actionBar.bottom <= mobileDashboardDark.nav.y + 1,
      'actions do not overlap bottom nav in the viewport',
    );
    // Phone widths and large text.
    for (const check of widthChecks) {
      assert.ok(check.home.documentWidth <= check.width + 1, `${check.width}px dashboard has no horizontal overflow`);
      assert.ok(check.calendar.documentWidth <= check.width + 1, `${check.width}px calendar has no horizontal overflow`);
      assert.ok(check.home.minActionHeight == null || check.home.minActionHeight >= 44, `${check.width}px dashboard action targets are >=44px`);
      assert.ok(check.calendar.minActionHeight == null || check.calendar.minActionHeight >= 44, `${check.width}px calendar action targets are >=44px`);
      assert.ok(check.home.minNavHeight == null || check.home.minNavHeight >= 44, `${check.width}px nav targets are >=44px`);
      assert.equal(check.home.footerOverlap, false, `${check.width}px action row does not cover bottom nav`);
    }
    assert.ok(widthChecks.find((c) => c.width === 430).home.statsRows <= 2, '430px summaries form at most two rows');
    assert.ok(largeTextHome.documentWidth <= largeTextHome.viewportWidth + 1, 'root-font probe has no horizontal overflow');
    assert.ok(largeTextHome.actionBarPosition !== 'sticky' && largeTextHome.actionBarPosition !== 'fixed', 'root-font probe actions stay in flow');
    for (const [name, data] of [['home', zoom200.home], ['calendar', zoom200.calendar]]) {
      assert.ok(data.documentWidth <= data.viewportWidth + 1, `200% zoom reflow (${name}) has no horizontal overflow (${data.documentWidth} > ${data.viewportWidth})`);
      assert.equal(
        data.actionBarPosition !== 'sticky' && data.actionBarPosition !== 'fixed',
        true,
        `200% zoom reflow (${name}) actions stay in flow`,
      );
    }
    assert.equal(liveThemeSwitch.dark.mode, 'dark', 'auto theme starts in dark mode');
    assert.equal(liveThemeSwitch.light.mode, 'light', 'auto theme switches to light mode live');
    assert.notEqual(liveThemeSwitch.light.marker, liveThemeSwitch.dark.marker, 'event marker colour updates on live theme switch');
    assert.ok(liveThemeSwitch.dark.minContrast >= 2.99, `live dark marker contrast >= 3:1 (got ${liveThemeSwitch.dark.minContrast})`);
    assert.ok(liveThemeSwitch.light.minContrast >= 2.99, `live light marker contrast >= 3:1 (got ${liveThemeSwitch.light.minContrast})`);
    assert.equal(phoneBottomClearance.coveredByNav, false, 'focused bottom control is not covered by nav');
    assert.equal(phoneBottomClearance.coveredByActions, false, 'focused bottom control is not covered by actions');
    // Desktop calendar readability.
    assert.ok(parseFloat(desktopMonth.chipFontSize) >= 12, `desktop month chip font >= 12px (got ${desktopMonth.chipFontSize})`);
    assert.equal(desktopWeek.weekGrid, true, 'week capture shows the actual week view');
    assert.ok(parseFloat(desktopMonth.barWidth) >= 5, `desktop event accent >= 5px (got ${desktopMonth.barWidth})`);
    assert.ok(desktopMonth.eventCategories.length >= 8, `all eight category colors appear in the month grid (${desktopMonth.eventCategories.length} paint values)`);
    assert.ok(desktopMonthLight.eventCategories.length >= 8, 'all eight category colors appear in the light-theme month grid');
    // TV calendar readability and split.
    for (const [name, tvData] of [['dark', tvCalendarDark], ['light', tvCalendarLight]]) {
      assert.ok(tvData.gridShare >= 55 && tvData.gridShare <= 62, `${name} TV calendar grid share is 55-62% (got ${tvData.gridShare}%)`);
      assert.ok(tvData.agenda && tvData.agenda.w >= 480, `${name} TV agenda is wide (${tvData.agenda?.w}px)`);
      assert.ok(parseFloat(tvData.agendaTitleFont) >= 22, `${name} TV agenda title >= 22px (${tvData.agendaTitleFont})`);
      assert.ok(parseFloat(tvData.agendaTimeFont) >= 18, `${name} TV agenda time >= 18px (${tvData.agendaTimeFont})`);
      assert.ok(parseFloat(tvData.chipFont) >= 18, `${name} TV month chip >= 18px (${tvData.chipFont})`);
      assert.ok(parseFloat(tvData.calendarDayFont) >= 22, `${name} TV date number >= 22px (${tvData.calendarDayFont})`);
      assert.ok(parseFloat(tvData.chipBar) >= 8, `${name} TV accent bar >= 8px (${tvData.chipBar})`);
      assert.equal(tvData.titleClipped, 0, `${name} TV agenda titles are not clipped`);
      assert.ok(tvData.chipCount > 0, `${name} TV month grid has event chips`);
      assert.equal(tvData.chipsWithoutTitle, 0, `${name} every clipped month chip keeps a full title`);
      assert.ok(tvData.visibleAgendaItems >= 3, `${name} TV agenda shows at least three fully readable rows (${tvData.visibleAgendaItems})`);
      assert.ok(tvData.bodyScrollable, `${name} TV agenda remains scrollable for all ${tvData.agendaItemCount} events`);
      assert.equal(tvData.agendaItemCount, tvData.panelEventCount, `${name} TV agenda includes every event in the month, including earlier days`);
      assert.equal(tvData.categoryLegendCount, 8, `${name} TV calendar names all eight categories`);
      assert.equal(tvData.memberLegendCount, 4, `${name} TV calendar keeps the four-member legend`);
      assert.ok(tvData.memberAvatars >= 4, `${name} TV agenda shows member avatars`);
    }
    assert.ok(tvCalendarDark.agendaItemCount > 0, 'TV agenda has events');
    assert.ok(tvCalendarDark.agendaItemCount >= 5, 'TV agenda shows useful upcoming events');
    assert.ok(tvOverview.panels === 2, `TV overview keeps two panels (got ${tvOverview.panels})`);
    assert.equal(tvOverview.stacked, true, 'TV overview calendar stacks the month grid above the agenda');
    assert.ok(tvOverview.calendar.w >= tvOverview.agenda.w - 2, `TV overview grid and agenda share the full panel width (${tvOverview.calendar.w}px / ${tvOverview.agenda.w}px)`);
    assert.ok(tvOverview.chipCount > 0, 'TV overview shows month event chips');
    assert.equal(tvOverview.chipsWithoutTitle, 0, 'TV overview month chips keep full titles');
    assert.ok(
      tvOverview.chipMedianChars >= 11,
      `TV overview month labels show at least 11 characters (median ${tvOverview.chipMedianChars})`,
    );
    assert.equal(tvOverview.agendaTitleClipped, 0, 'TV overview agenda titles are not clipped');
    assert.ok(tvOverview.agendaTitleMaxLines <= 2, `TV overview agenda titles wrap at most two lines (max ${tvOverview.agendaTitleMaxLines})`);
    assert.ok(tvOverview.agendaTitleMinWidth >= 420, `TV overview agenda gives titles readable width (min ${tvOverview.agendaTitleMinWidth}px)`);
    assert.equal(tvOverview.agendaItemCount, tvOverview.panelEventCount, 'TV overview agenda includes every event in the month');
    assert.ok(tvOverview.bodyScrollable, 'TV overview calendar panel scrolls to every event');
    assert.equal(tvRemoteAgenda.reachedCalendarBody, true, 'TV remote D-pad reaches the calendar panel scroll region');
    assert.ok(tvRemoteAgenda.scrollSteps > 0, 'TV remote D-pad scrolls the overflowing calendar agenda');
    assert.ok(tvRemoteAgenda.scrollEnd > tvRemoteAgenda.scrollStart, `TV remote D-pad advances the agenda (${tvRemoteAgenda.scrollStart} -> ${tvRemoteAgenda.scrollEnd})`);
    if (Number(today.slice(8, 10)) > 1) {
      assert.ok(tvRemoteAgenda.earlierRows > 0, 'TV overview agenda has an Earlier this month section');
      assert.equal(tvRemoteAgenda.usedEarlierRow, true, 'TV remote scroll test targets an earlier-month row');
    }
    assert.equal(tvRemoteAgenda.targetVisible, true, 'TV remote D-pad brings the last earlier-month agenda row into view');
    console.log(`Visual refinement checks passed (${shotMeta.length} captures, ${widthChecks.length} widths).`);
  }
  console.log(JSON.stringify({
    outDir: path.relative(root, outDir),
    captures: shotMeta.map((s) => s.name),
    exceptions: exceptions.length,
    mobileDashboardDark: { statsBottom: mobileDashboardDark.statsBottom, firstEventTop: mobileDashboardDark.firstEventTop, actionBar: mobileDashboardDark.actionBar, actionBarPosition: mobileDashboardDark.actionBarPosition },
    tvOverview: { stacked: tvOverview.stacked, gridWidth: tvOverview.calendar.w, agendaWidth: tvOverview.agenda.w, chipCount: tvOverview.chipCount, chipClipped: tvOverview.chipClipped, chipMedianChars: tvOverview.chipMedianChars, chipFont: tvOverview.chipFont, agendaTitles: tvOverview.agendaItemCount, agendaTitleMaxLines: tvOverview.agendaTitleMaxLines, agendaTitleMinWidth: tvOverview.agendaTitleMinWidth, agendaTitleFont: tvOverview.agendaTitleFont },
    tvCalendarDark: { gridShare: tvCalendarDark.gridShare, agendaWidth: tvCalendarDark.agenda?.w, agendaItems: tvCalendarDark.agendaItemCount, clipped: tvCalendarDark.titleClipped, titleFont: tvCalendarDark.agendaTitleFont, chipFont: tvCalendarDark.chipFont, bar: tvCalendarDark.chipBar },
    tvRemoteAgenda: { reachedCalendarBody: tvRemoteAgenda.reachedCalendarBody, scrollStart: tvRemoteAgenda.scrollStart, scrollEnd: tvRemoteAgenda.scrollEnd, maxScroll: tvRemoteAgenda.maxScroll, scrollSteps: tvRemoteAgenda.scrollSteps, earlierRows: tvRemoteAgenda.earlierRows, targetText: tvRemoteAgenda.targetText, targetVisible: tvRemoteAgenda.targetVisible },
  }, null, 2));
} finally {
  try { ws?.close(); } catch { /* closed */ }
  stopProcess(chrome);
  stopProcess(server);
  await delay(350);
  try {
    rmSync(tempRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  } catch { /* Chrome may still be releasing its profile folder */ }
}
