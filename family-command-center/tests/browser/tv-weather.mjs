// Focused TV weather regression. Run: npm run test:browser:tv-weather
// Signs in through the TV Family display path, opens its Kiosk weather page, and
// checks linked attribution and the backup-provider label with a mocked NWS
// failure and a mocked MET response.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { createServer as createNetServer } from 'node:net';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer as createViteServer } from 'vite';
import { buildApp } from '../../server/app.ts';

const root = process.cwd();
process.env.npm_package_version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
mkdirSync(path.join(root, '.temp/verification'), { recursive: true });
const dir = mkdtempSync(path.join(root, '.temp/verification/browser-'));
const freePort = async () => {
  const probe = createNetServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return port;
};
const tlsPort = await freePort();
const localPort = await freePort();
const frontPort = await freePort();
const origin = 'https://fcc-ui.example.test:' + tlsPort;
const config = {
  devWebPort: frontPort,
  host: '0.0.0.0', lanAccess: true, port: localPort, dataDir: dir,
  databasePath: path.join(dir, 'test.db'), backupDir: path.join(dir, 'backups'),
  webDistPath: path.join(root, 'dist/web'), sessionDays: 30, allowedOrigins: [], logLevel: 'error',
  trustProxy: true, publicUrl: origin, httpsDomain: 'fcc-ui.example.test', sharedHttpsDomain: null,
  httpsEmail: null, httpsPort: tlsPort, httpPort: 8080, caddyBinary: '/usr/bin/caddy',
  googleClientId: null, googleClientSecret: null, microsoftClientId: null,
  microsoftClientSecret: null, microsoftTenant: 'common',
};

const now = Date.now();
const metResponse = () => JSON.stringify({
  properties: {
    timeseries: [
      {
        time: new Date(now).toISOString(),
        data: {
          instant: { details: { air_temperature: 18, wind_speed: 4 } },
          next_1_hours: { summary: { symbol_code: 'rain_day' }, details: { precipitation_amount: 1.2 } },
        },
      },
      {
        time: new Date(now + 6 * 3600_000).toISOString(),
        data: { instant: { details: { air_temperature: 16, wind_speed: 3 } }, next_6_hours: { summary: { symbol_code: 'cloudy' } } },
      },
      {
        time: new Date(now + 24 * 3600_000).toISOString(),
        data: { instant: { details: { air_temperature: 21, wind_speed: 2 } }, next_6_hours: { summary: { symbol_code: 'clearsky_day' } } },
      },
    ],
  },
});
let metCalls = 0;
let nwsPointCalls = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  if (url.hostname === 'api.weather.gov' && url.pathname.startsWith('/points/')) {
    nwsPointCalls += 1;
    return new Response('NWS is unavailable for this regression', { status: 503 });
  }
  if (url.hostname === 'api.weather.gov' && url.pathname === '/alerts/active') {
    return new Response(JSON.stringify({ features: [] }), { headers: { 'content-type': 'application/geo+json' } });
  }
  if (url.hostname === 'api.met.no') {
    metCalls += 1;
    return new Response(metResponse(), {
      headers: {
        'content-type': 'application/json',
        expires: new Date(now + 3 * 3600_000).toUTCString(),
      },
    });
  }
  return realFetch(input, init);
};

const watchdog = setTimeout(() => {
  console.error('TV weather browser check exceeded 180 seconds');
  process.exit(1);
}, 180_000);
watchdog.unref();
let app;
let vite;
let chrome;
let ws;
try {
  app = await buildApp({ config, logger: false, serveStatic: false });
  await app.listen({ host: config.host, port: config.port });
  const backend = 'http://127.0.0.1:' + app.server.address().port;
  vite = await createViteServer({
    configFile: path.join(root, 'vite.config.ts'),
    server: { host: '127.0.0.1', port: frontPort, strictPort: true, proxy: { '/api': { target: backend, changeOrigin: false } } },
  });
  await vite.listen();
  const base = 'http://127.0.0.1:' + vite.httpServer.address().port;
  const browserDir = path.join(dir, 'chrome');
  chrome = spawn('/usr/bin/google-chrome', [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
    '--no-first-run', '--disable-background-networking', '--no-proxy-server',
    '--ignore-certificate-errors', '--remote-debugging-port=0',
    '--host-resolver-rules=MAP fcc-ui.example.test 127.0.0.1',
    '--window-size=1365,1000', '--user-data-dir=' + browserDir, 'about:blank',
  ], { stdio: 'ignore' });
  const activeFile = path.join(browserDir, 'DevToolsActivePort');
  for (let index = 0; index < 100 && !existsSync(activeFile); index += 1) await delay(100);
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
  const waitFor = async (expression) => {
    for (let index = 0; index < 150; index += 1) {
      if (await evaluate(expression)) return;
      await delay(100);
    }
    throw new Error('Timed out waiting for: ' + expression + '\n' + await evaluate('document.body.innerText'));
  };
  const navigate = async (url) => {
    await call('Page.navigate', { url });
    await waitFor('document.readyState === "complete" && location.href === ' + JSON.stringify(url));
    await delay(200);
  };

  await call('Page.enable');
  await call('Runtime.enable');
  await call('Network.enable');
  const setup = await fetch(base + '/api/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      householdName: 'TV Weather Household',
      adminName: 'TV Weather Admin',
      timezone: 'America/New_York',
      password: 'browser-testing-password',
      pin: '1234',
    }),
  });
  assert.equal(setup.status, 200, await setup.clone().text());
  const cookie = setup.headers.get('set-cookie').split(';')[0];
  const [cookieName, cookieValue] = cookie.split('=');
  await call('Network.setCookie', { name: cookieName, value: cookieValue, url: base });
  const adminRequest = async (url, method = 'GET', body) => {
    const response = await fetch(base + url, {
      method,
      headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.ok(response.ok, await response.clone().text());
    return response.status === 204 ? null : response.json();
  };
  await adminRequest('/api/settings', 'PATCH', {
    settings: {
      weather: {
        enabled: true, provider: 'auto', latitude: 38.9, longitude: -77.04,
        units: 'fahrenheit', effects: true, weatherIntensity: 'standard',
      },
    },
  });

  const capability = async (route, body, cookieValue) => {
    const response = await fetch(base + route, {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json', ...(cookieValue ? { cookie: cookieValue } : {}) },
      body: JSON.stringify(body),
    });
    assert.ok(response.ok, await response.clone().text());
    return response;
  };
  const start = await (await capability('/api/device-connect/start', {})).json();
  await capability('/api/device-connect/approve', { token: new URL(start.approvalUrl).hash.slice(1) }, cookie);
  const redeemed = await capability('/api/device-connect/redeem', { token: start.token });
  const tvCookie = redeemed.headers.get('set-cookie').split(';')[0];
  const [tvName, tvValue] = tvCookie.split('=');
  await call('Network.setCookie', { name: tvName, value: tvValue, url: base });
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await navigate(base + '/?tv=1&shell=tizen');
  await waitFor(`document.querySelector('[data-tv-screen=profiles]')!==null`);
  await waitFor(`document.querySelector('[data-focus-key="viewer-household"]')?.matches(':disabled')===false`);
  await evaluate(`document.querySelector('[data-focus-key="viewer-household"]').click()`);
  await waitFor(`document.querySelector('.kiosk-root')!==null`);
  const tvBootstrapResponse = await fetch(base + '/api/bootstrap', { headers: { cookie: tvCookie } });
  assert.equal(tvBootstrapResponse.status, 200, 'the TV session bootstrap is readable');
  const tvSession = await tvBootstrapResponse.json();
  assert.equal(tvSession.device, 'tv', 'the assertion used the authenticated TV session');
  assert.ok(tvSession.me, 'the TV session is authenticated');
  assert.equal(tvSession.tvViewerId, null, 'the family overview did not select a personal TV viewer');
  assert.equal(tvSession.tvViewerMode, false, 'the family overview stays in family mode');
  assert.equal(tvSession.tvFamilyMode, true, 'the TV session is the family overview, not an admin profile');
  assert.equal(await evaluate(`[...document.querySelectorAll('.kiosk-exit')].some(node => node.textContent.includes('Switch profile'))`), true, 'the family overview offers a profile switch control');
  await waitFor(`document.querySelector('[aria-label="Show Weather & ambient"]')!==null`);
  await evaluate(`document.querySelector('[aria-label="Show Weather & ambient"]').click()`);
  await waitFor(`document.querySelector('.kiosk-ambient__meta a')!==null`);

  const credit = await evaluate(`(() => {
    const meta = document.querySelector('.kiosk-ambient__meta');
    return {
      text: meta?.innerText ?? '',
      links: [...(meta?.querySelectorAll('a') ?? [])].map((link) => ({
        text: link.textContent,
        href: link.href,
        target: link.target,
      })),
    };
  })()`);
  const nowText = await evaluate(`document.querySelector('.kiosk-ambient__now')?.innerText ?? ''`);
  const providerLink = credit.links.find((link) => link.text === 'MET Norway');
  const licenceLink = credit.links.find((link) => link.text === 'CC BY 4.0');
  assert.ok(providerLink, 'the family display weather page links the MET Norway source');
  assert.ok(licenceLink, 'the family display weather page links the CC BY 4.0 licence');
  assert.equal(providerLink.href, 'https://www.met.no/');
  assert.equal(licenceLink.href, 'https://creativecommons.org/licenses/by/4.0/');
  assert.equal(providerLink.target, '_blank');
  assert.equal(licenceLink.target, '_blank');
  assert.match(nowText, /Backup provider/, 'the family display weather page labels the MET fallback');
  assert.match(credit.text, /MET Norway/);
  assert.match(credit.text, /CC BY 4\.0/);
  assert.equal(nwsPointCalls, 1, 'NWS was tried before the fallback');
  assert.ok(metCalls >= 1, 'MET supplied the fallback reading');
  const apiWeather = await adminRequest('/api/weather');
  assert.equal(apiWeather.provider, 'metno');
  assert.equal(apiWeather.fallback, true);
  assert.equal(apiWeather.attributionUrl, 'https://www.met.no/');
  assert.equal(apiWeather.attributionLicense, 'CC BY 4.0');

  // Reloading the TV reuses the valid cached forecast instead of asking
  // MET Norway (or the failed NWS fallback path) again.
  const metBeforeReload = metCalls;
  const nwsPointsBeforeReload = nwsPointCalls;
  await evaluate(`window.__beforeWeatherReload = true`);
  await call('Page.reload', { ignoreCache: true });
  await waitFor(`document.readyState === 'complete' && window.__beforeWeatherReload !== true`);
  await waitFor(`document.querySelector('.kiosk-root')!==null || document.querySelector('[data-focus-key="viewer-household"]')!==null`);
  if (await evaluate(`document.querySelector('.kiosk-root')===null`)) {
    await waitFor(`document.querySelector('[data-focus-key="viewer-household"]')?.matches(':disabled')===false`);
    await evaluate(`document.querySelector('[data-focus-key="viewer-household"]').click()`);
    await waitFor(`document.querySelector('.kiosk-root')!==null`);
  }
  assert.equal(metCalls, metBeforeReload, 'reloading the TV reuses the cached MET forecast');
  assert.equal(nwsPointCalls, nwsPointsBeforeReload, 'reloading the TV does not retry NWS while the cache is valid');
  assert.deepEqual(exceptions, [], 'no runtime exceptions');
  console.log(JSON.stringify({
    result: 'passed',
    checks: [
      'the authenticated TV session has no personal viewer in the family overview',
      'family display weather page links MET Norway and CC BY 4.0',
      'family display weather page labels the backup provider',
      'the API reading is MET with fallback=true',
      'reloading the TV reuses the valid cached forecast without another provider request',
    ],
    nwsPointCalls,
    metCalls,
  }));
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try {
    chrome?.kill('SIGTERM');
    await new Promise((resolve) => {
      if (!chrome || chrome.exitCode !== null || chrome.signalCode !== null) return resolve(undefined);
      const timer = setTimeout(resolve, 2000);
      chrome.once('exit', () => { clearTimeout(timer); resolve(undefined); });
    });
  } catch { /* ignore */ }
  try { await vite?.close(); } catch { /* ignore */ }
  try { await app?.close(); } catch { /* ignore */ }
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  clearTimeout(watchdog);
  globalThis.fetch = realFetch;
}
