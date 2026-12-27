// Browser Web Push regression for closed-app delivery.
// Run: node --import tsx tests/browser/push-notifications.mjs
// Uses the built web client (dist/web), a real service worker and CDP push
// delivery. The browser's remote push service is replaced with a local fake
// subscription endpoint; outbound delivery is captured by a test sender.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { createServer as createNetServer } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { buildApp } from '../../server/app.ts';
import { loadConfig } from '../../server/config.ts';
import { get } from '../../server/db.ts';
import { flushPushQueue, setPushSenderForTests } from '../../server/services/push.ts';

const root = process.cwd();
const chromePath = process.env.FCC_TEST_CHROME ?? '/usr/bin/google-chrome';
if (!existsSync(chromePath)) {
  console.log(JSON.stringify({ result: 'skipped', reason: 'Chrome is not installed at ' + chromePath }));
  process.exit(0);
}
const dir = mkdtempSync(path.join(root, '.temp/verification/push-browser-'));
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
const pushes = [];
setPushSenderForTests(async (subscription, payload, options) => {
  pushes.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload), options });
  return { statusCode: 201 };
});
const watchdog = setTimeout(() => {
  console.error('Push browser check exceeded 120 seconds');
  process.exit(1);
}, 120_000);
watchdog.unref();
try {
  const setup = await fetch(base + '/api/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      householdName: 'Push Browser Household',
      adminName: 'Push Admin',
      timezone: 'America/New_York',
      password: 'browser-testing-password',
      pin: '1234',
    }),
  });
  assert.equal(setup.status, 200, await setup.clone().text());
  const setupBody = await setup.json();
  const adminId = setupBody.bootstrap.me.id;
  const cookie = setup.headers.get('set-cookie').split(';')[0];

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
    const listeners = [];
    socket.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (!data.id) {
        for (const listener of listeners) listener(data);
        return;
      }
      const callbacks = pending.get(data.id);
      if (!callbacks) return;
      pending.delete(data.id);
      if (data.error) callbacks.reject(new Error(JSON.stringify(data.error)));
      else callbacks.resolve(data.result);
    };
    return {
      socket,
      listeners,
      call: (method, params = {}) => new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      }),
    };
  };

  const version = await (await fetch('http://127.0.0.1:' + debugPort + '/json/version')).json();
  browserWs = await connect(version.webSocketDebuggerUrl);
  await browserWs.call('Browser.grantPermissions', { origin: base, permissions: ['notifications'] });

  const targets = await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json();
  ws = await connect(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
  let nextId = 1;
  const pending = new Map();
  const events = [];
  ws.socket.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (!data.id) {
      events.push(data);
      return;
    }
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
    for (let index = 0; index < 180; index += 1) {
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
  await call('ServiceWorker.enable');
  const exceptions = [];
  ws.listeners.push((event) => {
    if (event.method === 'Runtime.exceptionThrown') exceptions.push(event.params.exceptionDetails.text);
  });
  await call('Network.setCookie', {
    name: cookie.split('=')[0],
    value: cookie.split('=').slice(1).join('='),
    url: base,
  });
  await call('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      const state = { subscribeCalls: 0, keyBytes: 0, subscription: null };
      window.__fccPushTest = state;
      if (typeof PushManager !== 'undefined') {
        PushManager.prototype.subscribe = async function (options) {
          state.subscribeCalls += 1;
          const key = options && options.applicationServerKey;
          state.keyBytes = key ? (key.byteLength || key.length || 0) : 0;
          const endpoint = 'https://push.example.test/browser-1';
          const subscription = {
            endpoint,
            expirationTime: null,
            options: { userVisibleOnly: true },
            toJSON() {
              return { endpoint, expirationTime: null, keys: { p256dh: 'B' + 'x'.repeat(86), auth: 'a'.repeat(22) } };
            },
            unsubscribe: async () => true,
          };
          state.subscription = subscription;
          return subscription;
        };
        PushManager.prototype.getSubscription = async function () { return state.subscription; };
      }
    })();`,
  });

  await navigate(base + '/settings');
  await waitFor('navigator.serviceWorker && navigator.serviceWorker.ready.then(r => !!r.active)', 'service worker active');
  await waitFor('window.__fccPushTest && window.__fccPushTest.subscribeCalls === 1', 'browser push subscribe');
  assert.equal(await evaluate('window.__fccPushTest.keyBytes'), 65, 'server VAPID public key is passed to PushManager');
  const group = `document.querySelector('[aria-label="Device notifications"]')`;
  await waitFor(group + `!==null && ${group}.textContent.includes('Closed-app push is on')`, 'Settings shows push is on');
  await waitFor(`!(${group}.textContent.includes('not set up'))`, 'push state');
  const rows = get('SELECT COUNT(*) AS c FROM push_subscriptions');
  assert.equal(rows.c, 1, 'the server stored one subscription for this session');
  const stored = get('SELECT profile_id, session_id, endpoint, p256dh, auth FROM push_subscriptions');
  assert.equal(stored.endpoint, 'https://push.example.test/browser-1');
  assert.ok(stored.session_id, 'subscription is tied to the signed-in session');

  // Settings test alert uses the real server push path.
  pushes.length = 0;
  await evaluate(group + `.querySelector('button').click()`);
  for (let index = 0; index < 60 && !pushes.some((push) => push.payload.kind === 'test'); index += 1) await delay(100);
  assert.ok(pushes.some((push) => push.payload.kind === 'test'), 'Settings test alert pushed to this browser');
  await waitFor('document.body.innerText.includes("Push test sent. It can arrive while FCC is closed.")', 'push test message');

  // A new household notification produces a push payload; deliver it to the
  // real service worker and confirm the OS notification carries title, body and link.
  pushes.length = 0;
  const notifyResponse = await fetch(base + '/api/admin/test-notification', { method: 'POST', headers: { cookie } });
  assert.equal(notifyResponse.status, 200, await notifyResponse.clone().text());
  await flushPushQueue();
  const delivered = pushes.find((push) => push.payload.title === 'Test notification');
  assert.ok(delivered, 'server dispatched the household notification as a push payload');
  assert.equal(delivered.endpoint, 'https://push.example.test/browser-1');
  assert.equal(delivered.payload.url, '/settings');
  assert.equal(delivered.options.contentEncoding, 'aes128gcm');

  const registrationId = () => {
    let id = null;
    for (const event of events) {
      if (event.method === 'ServiceWorker.workerRegistrationUpdated') {
        for (const registration of event.params.registrations) {
          if (!registration.isDeleted && registration.scopeURL.startsWith(base)) id = registration.registrationId;
        }
      }
    }
    return id;
  };
  assert.ok(registrationId(), 'service worker registration is visible to CDP');
  let shown = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await delay(300);
    await call('ServiceWorker.deliverPushMessage', {
      origin: base,
      registrationId: registrationId(),
      data: JSON.stringify(delivered.payload),
    });
    for (let index = 0; index < 80; index += 1) {
      shown = await evaluate(`navigator.serviceWorker.ready.then(reg => reg.getNotifications()).then(list => list.map(n => ({ title: n.title, body: n.body, tag: n.tag, data: n.data })))`);
      if (shown.some((item) => item.title === 'Test notification')) break;
      await delay(100);
    }
    if (shown.some((item) => item.title === 'Test notification')) break;
  }
  const notification = shown.find((item) => item.title === 'Test notification');
  assert.ok(notification, 'service worker showed the system notification');
  assert.equal(notification.body, 'Notifications are working on this device');
  assert.equal(notification.data.url, '/settings');
  assert.equal(notification.tag, delivered.payload.tag);
  assert.ok(notification.tag && notification.tag.startsWith('fcc-'), 'notification tag groups FCC alerts');

  // Reload keeps one subscription row (upsert), and signing out removes it.
  await navigate(base + '/settings');
  await waitFor('navigator.serviceWorker && navigator.serviceWorker.ready.then(r => !!r.active)', 'service worker after reload');
  await waitFor('window.__fccPushTest && window.__fccPushTest.subscribeCalls === 1', 'push sync after reload');
  assert.equal(get('SELECT COUNT(*) AS c FROM push_subscriptions').c, 1, 'reload keeps one subscription');
  await navigate(base + '/settings?section=notifications');
  await waitFor(group + `!==null && ${group}.textContent.includes('Closed-app push is on')`, 'push card after section change');
  await waitFor(`document.querySelector('[aria-label="Subscribed devices"]') !== null && document.querySelector('[aria-label="Subscribed devices"]').textContent.includes('This device')`, 'Notifications panel shows the device list');
  await evaluate(group + `.scrollIntoView({ block: 'center' })`);
  await delay(250);
  const shot = await call('Page.captureScreenshot', { format: 'png' });
  mkdirSync(path.join(root, '.temp/verification'), { recursive: true });
  const screenshotPath = path.join(root, '.temp/verification/push-browser-settings.png');
  const { writeFileSync } = await import('node:fs');
  writeFileSync(screenshotPath, Buffer.from(shot.data, 'base64'));
  const oldSession = get('SELECT session_id FROM push_subscriptions').session_id;
  await evaluate(`fetch('/api/auth/logout', { method: 'POST' }).then(() => true)`);
  assert.equal(get('SELECT COUNT(*) AS c FROM push_subscriptions').c, 0, 'logout removes the subscription');

  // Signing in again on the same browser restores closed-app push: the app
  // registers the browser's existing endpoint against the new session.
  const loginBody = await evaluate(`fetch('/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ profileId: ${JSON.stringify(adminId)}, secret: 'browser-testing-password' }),
  }).then((response) => response.json())`);
  assert.equal(loginBody.ok, true, 'sign-in after logout succeeded');
  await navigate(base + '/settings?section=notifications');
  await waitFor('navigator.serviceWorker && navigator.serviceWorker.ready.then(r => !!r.active)', 'service worker after sign-in');
  await waitFor('window.__fccPushTest && window.__fccPushTest.subscribeCalls === 1', 'push sync after sign-in');
  const renewed = get('SELECT profile_id, session_id FROM push_subscriptions WHERE endpoint = ?', 'https://push.example.test/browser-1');
  assert.equal(renewed.profile_id, adminId, 'push returns for the signed-in profile');
  assert.notEqual(renewed.session_id, oldSession, 'the browser re-registers against the new session');
  await waitFor(group + `!==null && ${group}.textContent.includes('Closed-app push is on')`, 'push card after sign-in');
  pushes.length = 0;
  await evaluate(`fetch('/api/push/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then(() => true)`);
  for (let index = 0; index < 60 && !pushes.some((push) => push.payload.kind === 'test'); index += 1) await delay(100);
  assert.ok(pushes.some((push) => push.payload.kind === 'test'), 'a test push works after sign-in');
  assert.deepEqual(exceptions, []);
  console.log(JSON.stringify({
    result: 'passed',
    screenshot: screenshotPath,
    checks: [
      'browser registers with the server VAPID key and stores one session subscription',
      'Settings Notifications panel shows closed-app push is on, subscribed devices and sends a push test',
      'a server notification becomes an encrypted push payload with link',
      'the service worker displays the delivered push with title, body and click link',
      'reload keeps one subscription; logout deletes it; sign-in re-registers it against the new session',
    ],
  }));
} finally {
  setPushSenderForTests(null);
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
