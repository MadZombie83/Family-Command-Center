// Browser regression for the Settings safety pass.
// Run: node --import tsx tests/browser/settings-safety.mjs
// Uses the built web client (dist/web) in headless Chrome.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createServer as createNetServer } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { buildApp } from '../../server/app.ts';
import { loadConfig } from '../../server/config.ts';

const root = process.cwd();
const chromePath = process.env.FCC_TEST_CHROME ?? '/usr/bin/google-chrome';
if (!existsSync(chromePath)) {
  console.log(JSON.stringify({ result: 'skipped', reason: 'Chrome is not installed at ' + chromePath }));
  process.exit(0);
}
const dir = mkdtempSync(path.join(root, '.temp/verification/settings-safety-'));
mkdirSync(path.join(root, '.temp/verification'), { recursive: true });
const freePort = async () => {
  const probe = createNetServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return port;
};
const appPort = await freePort();
const config = loadConfig({
  dataDir: dir,
  databasePath: path.join(dir, 'test.db'),
  backupDir: path.join(dir, 'backups'),
  webDistPath: path.join(root, 'dist/web'),
  host: '127.0.0.1',
  port: appPort,
  logLevel: 'error',
  lanAccess: true,
});
const app = await buildApp({ config, databasePath: config.databasePath, logger: false });
await app.listen({ host: '127.0.0.1', port: appPort });
const base = 'http://127.0.0.1:' + appPort;
let chrome;
let ws;
let browserWs;
const watchdog = setTimeout(() => {
  console.error('Settings safety browser check exceeded 120 seconds');
  process.exit(1);
}, 120_000);
watchdog.unref();
try {
  const setup = await fetch(base + '/api/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      householdName: 'Safety Household',
      adminName: 'Safety Admin',
      timezone: 'America/New_York',
      password: 'safety-testing-password',
      pin: '1234',
    }),
  });
  assert.equal(setup.status, 200, await setup.clone().text());
  const cookie = setup.headers.get('set-cookie').split(';')[0];
  const settings = await (await fetch(base + '/api/settings', { headers: { cookie } })).json();
  const feedPath = settings.feed.path;
  assert.ok(feedPath, 'household has a private calendar feed path');
  const feedTokenValue = feedPath.split('/')[3];
  assert.ok(feedTokenValue && feedTokenValue.length > 10);
  const provider = await fetch(base + '/api/installation', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      googleClientId: 'google-test-client-id.apps.googleusercontent.com',
      googleClientSecret: 'google-secret-value',
      microsoftClientId: 'microsoft-test-client-id',
      microsoftClientSecret: 'microsoft-secret-value',
    }),
  });
  assert.equal(provider.status, 200, await provider.clone().text());

  const browserDir = path.join(dir, 'chrome');
  chrome = spawn(chromePath, [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
    '--no-first-run', '--disable-background-networking', '--no-proxy-server',
    '--remote-debugging-port=0', '--window-size=1365,1000',
    '--user-data-dir=' + browserDir, 'about:blank',
  ], { stdio: 'ignore' });
  const activeFile = path.join(browserDir, 'DevToolsActivePort');
  for (let index = 0; index < 100 && !existsSync(activeFile); index += 1) await delay(100);
  assert.ok(existsSync(activeFile), 'Chrome debugging port is ready');
  const debugPort = readFileSync(activeFile, 'utf8').split('\n')[0];

  const connect = async (url) => {
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let nextId = 1;
    const pending = new Map();
    socket.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (!data.id) return;
      const callbacks = pending.get(data.id);
      if (!callbacks) return;
      pending.delete(data.id);
      if (data.error) callbacks.reject(new Error(JSON.stringify(data.error)));
      else callbacks.resolve(data.result);
    };
    return {
      socket,
      call: (method, params = {}) => new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      }),
    };
  };

  const version = await (await fetch('http://127.0.0.1:' + debugPort + '/json/version')).json();
  browserWs = await connect(version.webSocketDebuggerUrl);
  const targets = await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json();
  ws = await connect(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
  let nextId = 1;
  const pending = new Map();
  const nowIso = new Date().toISOString();
  const multiZoneSnapshot = {
    configured: true,
    locations: [{
      id: 'loc-1', label: 'Home', latitude: 40.03, longitude: -105.25,
      state: 'CO', zone: 'COZ039', timezone: 'America/Denver', createdAt: nowIso,
    }],
    alerts: [{
      id: 'nws-multi-zone-1', event: 'Winter Storm Warning',
      headline: 'Heavy snow expected in the foothills',
      description: 'Heavy snow expected. Travel could be very difficult.',
      instruction: 'Avoid travel if possible.', severity: 'Severe', certainty: 'Likely',
      urgency: 'Expected', category: 'Met', area: 'Boulder County +2 more',
      areaFull: 'Boulder County; Larimer County; Weld County', senderName: 'NWS Denver/Boulder',
      effective: nowIso, expires: new Date(Date.now() + 86_400_000).toISOString(), ends: null,
      locations: ['Home'], firstSeen: nowIso, lastSeen: nowIso,
    }],
    updatedAt: nowIso, stale: false, error: null, source: 'NWS',
  };
  ws.socket.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.method === 'Fetch.requestPaused') {
      const request = data.params.request;
      if (request.url.endsWith('/api/alerts')) {
        call('Fetch.fulfillRequest', {
          requestId: data.params.requestId,
          responseCode: 200,
          responseHeaders: [{ name: 'content-type', value: 'application/json' }],
          body: Buffer.from(JSON.stringify(multiZoneSnapshot)).toString('base64'),
        }).catch(() => {});
      } else {
        call('Fetch.continueRequest', { requestId: data.params.requestId }).catch(() => {});
      }
      return;
    }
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
    ws.socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const waitFor = async (expression, label = expression) => {
    for (let index = 0; index < 150; index += 1) {
      try {
        if (await evaluate(expression)) return;
      } catch { /* navigation still in progress */ }
      await delay(100);
    }
    throw new Error('Timed out waiting for ' + label + '\n' + await evaluate('document.body.innerText'));
  };
  const navigate = async (url) => {
    await call('Page.navigate', { url });
    await waitFor('document.readyState === "complete" && location.href === ' + JSON.stringify(url), 'navigation ' + url);
    await delay(200);
  };
  await call('Page.enable');
  await call('Runtime.enable');
  await call('Network.enable');
  await call('Network.setCookie', {
    name: cookie.split('=')[0],
    value: cookie.split('=').slice(1).join('='),
    url: base,
  });

  // Connections: private feed token is masked until the explicit Show tap.
  await navigate(base + '/settings?section=connections');
  await waitFor(`document.body.innerText.includes('Treat this screen as sensitive') && document.body.innerText.includes('Show address')`, 'Connections panel');
  const initialConnections = await evaluate('document.body.innerText');
  assert.equal(initialConnections.includes(feedTokenValue), false, 'the private feed token is masked by default');
  assert.ok(initialConnections.includes('••••••••'), 'the masked feed address is shown');
  await evaluate(`[...document.querySelectorAll('button')].find((button) => button.innerText.includes('Show address')).click()`);
  await waitFor(`document.body.innerText.includes(${JSON.stringify(feedTokenValue)}) && [...document.querySelectorAll('button')].some((button) => button.innerText.includes('Hide address'))`, 'feed token shown after tap');
  await evaluate(`[...document.querySelectorAll('button')].find((button) => button.innerText.includes('Hide address')).click()`);
  await waitFor(`!document.body.innerText.includes(${JSON.stringify(feedTokenValue)})`, 'feed token hidden again');
  assert.equal((await evaluate('document.body.innerText')).includes('google-secret-value'), false, 'provider secrets never appear on Connections');

  // Server setup: credential IDs are masked, sensitive note is present, and
  // restart actions are disabled while the desktop manager is disconnected.
  await navigate(base + '/settings/network');
  await waitFor(`document.body.innerText.includes('Treat this screen as sensitive') && [...document.querySelectorAll('button')].some((button) => button.innerText.includes('Show saved values'))`, 'Server setup page');
  await waitFor(`document.body.innerText.includes('Permissions-Policy') === false`, 'server setup settled');
  await waitFor(`document.querySelector('input[placeholder="123…apps.googleusercontent.com"]') !== null`, 'Google client ID field');
  assert.equal(await evaluate(`document.querySelector('input[placeholder="123…apps.googleusercontent.com"]').type`), 'password', 'saved client ID is masked by default');
  assert.equal(await evaluate(`document.querySelector('input[placeholder="00000000-0000-0000-0000-000000000000"]').type`), 'password', 'Microsoft client ID is masked by default');
  const serverSetupText = await evaluate('document.body.innerText');
  assert.equal(serverSetupText.includes('google-test-client-id'), false, 'client ID text is not visible by default');
  assert.equal(serverSetupText.includes('google-secret-value'), false, 'client secret is not shown');
  assert.equal(await evaluate(`document.querySelector('input[placeholder="•••••••• saved"]')?.value ?? ''`), '', 'saved secret is never filled into the field');
  const buttonStates = await evaluate(`(() => {
    const state = {};
    for (const button of document.querySelectorAll('button')) {
      const text = button.innerText.trim();
      if (/^(Restart server|Stop server|Start server|Save and restart|Save provider credentials|Save and restart FCC)$/.test(text)) {
        state[text] = button.disabled;
      }
    }
    return state;
  })()`);
  assert.equal(buttonStates['Restart server'], true, 'Restart server is disabled without the manager');
  assert.equal(buttonStates['Stop server'], true, 'Stop server is disabled without the manager');
  assert.equal(buttonStates['Start server'], true, 'Start server is disabled without the manager');
  assert.ok(buttonStates['Save and restart'] === true, 'restarting network saves are disabled without the manager');
  assert.equal(buttonStates['Save and restart FCC'], true, 'shared HTTPS save-and-restart is disabled without the manager');
  assert.equal(buttonStates['Save provider credentials'], false, 'credential saving still works without the manager');
  await evaluate(`[...document.querySelectorAll('button')].find((button) => button.innerText.includes('Show saved values')).click()`);
  await waitFor(`document.querySelector('input[placeholder="123…apps.googleusercontent.com"]').type === 'text'`, 'credentials shown after explicit tap');
  assert.equal(await evaluate(`document.querySelector('input[placeholder="123…apps.googleusercontent.com"]').value`), 'google-test-client-id.apps.googleusercontent.com');
  await evaluate(`[...document.querySelectorAll('button')].find((button) => button.innerText.includes('Hide saved values')).click()`);
  await waitFor(`document.querySelector('input[placeholder="123…apps.googleusercontent.com"]').type === 'password'`, 'credentials hidden again');

  // Data & backups: automatic backup controls and status are visible after a manual backup.
  const backup = await fetch(base + '/api/admin/backup', { method: 'POST', headers: { cookie } });
  assert.equal(backup.status, 200);
  await backup.arrayBuffer();
  await navigate(base + '/settings?section=data');
  await waitFor(`document.body.innerText.includes('Automatic backups') && document.body.innerText.includes('Backup status') && document.body.innerText.includes('Last backup:') && document.body.innerText.includes('manual')`, 'backup status in Data & backups');
  assert.ok(await evaluate(`document.querySelector('[data-backup-status]') !== null`), 'backup status row is present');
  assert.ok(await evaluate(`[...document.querySelectorAll('select')].some((select) => [...select.options].some((option) => option.value === '14'))`), 'retention control is present');

  const shot = await call('Page.captureScreenshot', { format: 'png' });
  const screenshotPath = path.join(root, '.temp/verification/settings-safety.png');
  writeFileSync(screenshotPath, Buffer.from(shot.data, 'base64'));

  // A multi-zone NWS alert keeps the banner one line (server-summarized area)
  // and puts the full zone list on the alert details page.
  await call('Fetch.enable', { patterns: [{ urlPattern: '*api/alerts*' }] });
  await navigate(base + '/');
  await waitFor(`document.querySelector('.alert-banner') !== null`, 'multi-zone alert banner');
  const banner = await evaluate(`(() => {
    const element = document.querySelector('.alert-banner');
    const meta = document.querySelector('.alert-banner__meta');
    return {
      text: element.innerText,
      height: element.getBoundingClientRect().height,
      whiteSpace: getComputedStyle(element).whiteSpace,
      metaWhiteSpace: meta ? getComputedStyle(meta).whiteSpace : null,
      metaOverflow: meta ? getComputedStyle(meta).overflow : null,
    };
  })()`);
  assert.match(banner.text, /Winter Storm Warning/);
  assert.match(banner.text, /Boulder County \+2 more/);
  assert.equal(banner.text.includes('Larimer County'), false, 'the full zone list is not in the one-line banner');
  assert.equal(banner.metaWhiteSpace, 'nowrap');
  assert.equal(banner.metaOverflow, 'hidden');
  assert.ok(banner.height <= 60, `banner stays one line (height ${banner.height})`);
  const bannerShot = await call('Page.captureScreenshot', { format: 'png' });
  const bannerScreenshotPath = path.join(root, '.temp/verification/alerts-banner.png');
  writeFileSync(bannerScreenshotPath, Buffer.from(bannerShot.data, 'base64'));
  await evaluate(`[...document.querySelectorAll('.alert-banner a')].find((link) => link.innerText.includes('Alert details')).click()`);
  await waitFor(`location.pathname === '/alerts' && document.body.innerText.includes(${JSON.stringify('Boulder County; Larimer County; Weld County')})`, 'full alert area on the details page');
  const detailsText = await evaluate('document.querySelector(\'.alerts\')?.innerText ?? document.body.innerText');
  assert.equal(detailsText.includes('Boulder County +2 more'), false, 'the details card shows the full area, not the summary');

  console.log(JSON.stringify({
    result: 'passed',
    screenshot: screenshotPath,
    bannerScreenshot: bannerScreenshotPath,
    checks: [
      'Connections masks the private ICS feed token until Show address is tapped and shows the sensitive-screen note',
      'Server setup shows the sensitive-screen note, masks credential fields, and disables restart/manager actions while disconnected',
      'Save provider credentials stays enabled without the desktop manager',
      'Data & backups shows automatic backup controls, retention and last-backup status',
      'A multi-zone NWS alert keeps the banner on one line with "Boulder County +2 more" and shows the full zones on Alert details',
    ],
  }));
} finally {
  try { ws?.socket?.close(); } catch { /* closed */ }
  try { browserWs?.socket?.close(); } catch { /* closed */ }
  if (chrome && chrome.exitCode === null) {
    const exited = once(chrome, 'exit');
    chrome.kill('SIGTERM');
    await exited;
  }
  await app.close();
  rmSync(dir, { recursive: true, force: true });
  clearTimeout(watchdog);
}
