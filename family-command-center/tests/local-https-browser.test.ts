import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import type { IncomingHttpHeaders } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'vite';
import { buildApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { startLocalHttps, type LocalHttpsProcess } from '../server/caddy.js';

const DOMAIN = 'fcc-lan.example.test';
const PUBLIC_ORIGIN = 'https://public.example.test';
const CHROME = process.env.FCC_TEST_CHROME ?? '/usr/bin/google-chrome';
const CADDY = process.env.FCC_TEST_CADDY ?? '/usr/bin/caddy';
const CHROME_AVAILABLE = existsSync(CHROME);
const CADDY_AVAILABLE = existsSync(CADDY);
const OPENSSL_AVAILABLE = spawnSync('openssl', ['version'], { encoding: 'utf8' }).status === 0;

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const port = address.port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

function runOpenSsl(args: string[], cwd: string): void {
  const result = spawnSync('openssl', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`openssl ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  }
}

function writeTestCertificate(dir: string): { certFile: string; keyFile: string; spki: string; rootPem: string } {
  runOpenSsl([
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'root.key', '-out', 'root.pem',
    '-days', '3650', '-subj', '/CN=FCC LAN Browser Test Root',
    '-addext', 'basicConstraints=critical,CA:TRUE',
    '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
  ], dir);
  runOpenSsl([
    'req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'leaf.key', '-out', 'leaf.csr',
    '-subj', `/CN=${DOMAIN}`,
  ], dir);
  writeFileSync(path.join(dir, 'leaf.ext'), [
    'basicConstraints=critical,CA:FALSE',
    'keyUsage=critical,digitalSignature,keyEncipherment',
    'extendedKeyUsage=serverAuth',
    `subjectAltName=DNS:${DOMAIN}`,
    '',
  ].join('\n'));
  runOpenSsl([
    'x509', '-req', '-in', 'leaf.csr', '-CA', 'root.pem', '-CAkey', 'root.key', '-CAcreateserial',
    '-out', 'leaf.pem', '-days', '90', '-sha256', '-extfile', 'leaf.ext',
  ], dir);
  const leafPem = readFileSync(path.join(dir, 'leaf.pem'), 'utf8');
  const rootPem = readFileSync(path.join(dir, 'root.pem'), 'utf8');
  const certFile = path.join(dir, 'fullchain.pem');
  const keyFile = path.join(dir, 'privkey.pem');
  writeFileSync(certFile, leafPem + rootPem);
  writeFileSync(keyFile, readFileSync(path.join(dir, 'leaf.key'), 'utf8'));
  const der = new X509Certificate(leafPem).publicKey.export({ type: 'spki', format: 'der' });
  return { certFile, keyFile, spki: createHash('sha256').update(der).digest('base64'), rootPem };
}

function requestHttps(port: number, urlPath: string, options: {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
} = {}): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest({
      host: '127.0.0.1', port, path: urlPath, method: options.method ?? 'GET',
      servername: DOMAIN, rejectUnauthorized: false,
      headers: { host: `${DOMAIN}:${port}`, ...options.headers },
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      response.on('end', () => resolve({
        status: response.statusCode ?? 0,
        headers: response.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('error', reject);
    req.end(options.body);
  });
}

test('headless Chrome on LAN HTTPS gets a secure context, service worker, settings card and no public-origin calls', {
  skip: !CHROME_AVAILABLE || !CADDY_AVAILABLE || !OPENSSL_AVAILABLE,
  timeout: 60_000,
}, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'fcc-local-https-browser-'));
  const webDir = path.join(dir, 'web');
  await build({
    configFile: path.join(process.cwd(), 'vite.config.ts'),
    logLevel: 'error',
    build: { outDir: webDir, emptyOutDir: true },
  });
  const { certFile, keyFile, spki, rootPem } = writeTestCertificate(dir);
  const appPort = await freePort();
  const localPort = await freePort();
  const publicHttpPort = await freePort();
  const publicHttpsPort = await freePort();
  const config = loadConfig({
    dataDir: dir,
    databasePath: path.join(dir, 'test.db'),
    backupDir: path.join(dir, 'backups'),
    webDistPath: webDir,
    host: '127.0.0.1',
    port: appPort,
    logLevel: 'error',
    lanAccess: true,
    trustProxy: true,
    publicUrl: PUBLIC_ORIGIN,
    httpsDomain: 'public.example.test',
    sharedHttpsDomain: null,
    httpPort: publicHttpPort,
    httpsPort: publicHttpsPort,
    localHttpsDomain: DOMAIN,
    localHttpsPort: localPort,
    localHttpsCertFile: certFile,
    localHttpsKeyFile: keyFile,
  });
  const app = await buildApp({ config, databasePath: config.databasePath, logger: false });
  await app.listen({ host: '127.0.0.1', port: appPort });
  const base = `http://127.0.0.1:${appPort}`;
  const lanOrigin = `https://${DOMAIN}:${localPort}`;
  let local: LocalHttpsProcess | null = null;
  let chrome: ReturnType<typeof spawn> | null = null;
  let socket: WebSocket | null = null;
  t.after(async () => {
    try { socket?.close(); } catch { /* closed */ }
    try { chrome?.kill('SIGKILL'); } catch { /* exited */ }
    await local?.stop();
    await app.close();
    await delay(100);
    rmSync(dir, { recursive: true, force: true });
  });

  const setup = await fetch(`${base}/api/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      householdName: 'LAN Browser Family', adminName: 'Admin', timezone: 'America/Denver',
      password: 'correct-horse-battery', pin: '1234',
    }),
  });
  assert.equal(setup.status, 200, await setup.clone().text());
  const setupBody = await setup.json() as { bootstrap: { me: { id: string } } };
  const adminId = setupBody.bootstrap.me.id;
  const adminCookie = setup.headers.get('set-cookie')!.split(';')[0];
  local = await startLocalHttps(config, app.log, { trustedCAs: [rootPem], checkIntervalMs: 0 });
  assert.ok(local);
  assert.equal(local!.status().enabled, true, local!.status().reason ?? '');
  let ready = false;
  for (let attempt = 0; attempt < 120 && !ready; attempt += 1) {
    try {
      ready = (await requestHttps(localPort, '/api/health')).status === 200;
    } catch {
      /* listener is starting */
    }
    if (!ready) await delay(50);
  }
  assert.ok(ready, 'LAN HTTPS listener is ready');

  const loginBody = JSON.stringify({ profileId: adminId, secret: '1234', device: 'web' });
  const login = await requestHttps(localPort, '/api/auth/login', {
    method: 'POST',
    headers: { origin: lanOrigin, 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(loginBody)) },
    body: loginBody,
  });
  assert.equal(login.status, 200, login.body);
  const setCookie = String(login.headers['set-cookie'] ?? '');
  assert.match(setCookie, /;\s*Secure/i, 'LAN HTTPS login sets a Secure cookie');
  const [cookieName, ...cookieRest] = setCookie.split(';')[0].split('=');

  const chromeDir = path.join(dir, 'chrome-profile');
  mkdirSync(chromeDir, { recursive: true });
  chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
    '--no-first-run', '--disable-background-networking', '--no-proxy-server',
    '--remote-debugging-port=0', '--window-size=1280,900',
    `--host-resolver-rules=MAP ${DOMAIN} 127.0.0.1, MAP public.example.test 127.0.0.1`,
    `--ignore-certificate-errors-spki-list=${spki}`,
    `--user-data-dir=${chromeDir}`, 'about:blank',
  ], { stdio: 'ignore' });
  const activeFile = path.join(chromeDir, 'DevToolsActivePort');
  for (let attempt = 0; attempt < 150 && !existsSync(activeFile); attempt += 1) await delay(100);
  assert.ok(existsSync(activeFile), 'Chrome debugging port is ready');
  const debugPort = readFileSync(activeFile, 'utf8').split('\n')[0];
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json() as Array<{ type: string; webSocketDebuggerUrl: string }>;
  socket = new WebSocket(targets.find((target) => target.type === 'page')!.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => {
    socket!.onopen = () => resolve();
    socket!.onerror = () => reject(new Error('Chrome DevTools socket failed'));
  });
  let nextId = 1;
  const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  const requests: string[] = [];
  socket.onmessage = (event) => {
    const data = JSON.parse(String(event.data));
    if (data.method === 'Network.requestWillBeSent') requests.push(String(data.params.request.url));
    if (!data.id) return;
    const callbacks = pending.get(data.id);
    if (!callbacks) return;
    pending.delete(data.id);
    if (data.error) callbacks.reject(new Error(JSON.stringify(data.error)));
    else callbacks.resolve(data.result);
  };
  const call = (method: string, params: Record<string, unknown> = {}) => new Promise<any>((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    socket!.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression: string) => {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const waitFor = async (expression: string, attempts = 200): Promise<void> => {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        if (await evaluate(expression)) return;
      } catch {
        /* navigation clears the execution context */
      }
      await delay(100);
    }
    const body = await evaluate('document.body.innerText').catch(() => '');
    throw new Error(`Timed out waiting for ${expression}\n${body}`);
  };
  await call('Page.enable');
  await call('Network.enable');
  await call('Runtime.enable');
  await call('Network.setBlockedURLs', { urls: ['*://www.gstatic.com/*'] });
  await call('Network.setCookie', {
    name: cookieName, value: cookieRest.join('='), url: lanOrigin,
    secure: true, httpOnly: true, sameSite: 'Lax',
  });
  await call('Page.navigate', { url: `${lanOrigin}/` });
  await waitFor(`document.readyState === 'complete'`);
  await waitFor(`navigator.serviceWorker && navigator.serviceWorker.ready.then(() => true)`);
  await call('Page.reload');
  await waitFor(`document.readyState === 'complete'`);
  await waitFor(`navigator.serviceWorker.controller !== null`);

  const browserState = await evaluate(`(async () => {
    const registration = await navigator.serviceWorker.ready;
    const cacheNames = await caches.keys();
    const paths = [];
    for (const cacheName of cacheNames) {
      const cache = await caches.open(cacheName);
      for (const request of await cache.keys()) {
        const url = new URL(request.url);
        if (url.origin === location.origin) paths.push(url.pathname);
      }
    }
    return {
      isSecureContext: window.isSecureContext,
      controlled: Boolean(navigator.serviceWorker.controller),
      scope: registration.scope,
      cachePaths: paths,
    };
  })()`);
  assert.equal(browserState.isSecureContext, true, 'LAN HTTPS is a secure context');
  assert.equal(browserState.controlled, true, 'the service worker controls the page');
  assert.equal(browserState.scope, `${lanOrigin}/`, 'the service worker scope is the LAN HTTPS origin');
  assert.ok(browserState.cachePaths.length > 0, 'the service worker cached app assets');
  assert.equal(browserState.cachePaths.some((entry: string) => entry.startsWith('/api/')), false, 'service-worker caches contain no /api/ entries');

  // The Server setup LAN HTTPS card works from a real page at localhost,
  // including Reload certificate, and shows no private key contents.
  const [localCookieName, ...localCookieRest] = adminCookie.split('=');
  await call('Network.setCookie', {
    name: localCookieName, value: localCookieRest.join('='), url: base,
    httpOnly: true, sameSite: 'Lax',
  });
  await call('Page.navigate', { url: `${base}/settings/network` });
  await waitFor(`document.readyState === 'complete'`);
  await waitFor(`document.body.innerText.includes('Certificate expires:') && [...document.querySelectorAll('button')].some((button) => button.innerText.includes('Reload certificate'))`);
  const localSettingsText = await evaluate('document.body.innerText');
  assert.match(localSettingsText, /LAN HTTPS/);
  assert.match(localSettingsText, /Certificate expires:/);
  assert.ok(localSettingsText.includes(`${DOMAIN}:${localPort}`), 'Server setup shows the LAN HTTPS URL');
  assert.equal(localSettingsText.includes('BEGIN PRIVATE KEY'), false, 'Server setup never shows the private key');
  await evaluate(`[...document.querySelectorAll('button')].find((button) => button.innerText.includes('Reload certificate')).click()`);
  await waitFor(`document.body.innerText.includes('Certificate checked. LAN HTTPS is running.')`);

  // Away from localhost the card still shows status, but disables changes.
  await call('Page.navigate', { url: `${lanOrigin}/settings/network` });
  await waitFor(`document.readyState === 'complete'`);
  await waitFor(`document.body.innerText.includes('Open Server setup at localhost on the computer running the server to change or reload LAN HTTPS.') && [...document.querySelectorAll('button')].some((button) => button.innerText.includes('Reload certificate'))`);
  const lanReloadDisabled = await evaluate(`[...document.querySelectorAll('button')].find((button) => button.innerText.includes('Reload certificate')).disabled`);
  assert.equal(lanReloadDisabled, true, 'LAN HTTPS reload is disabled away from localhost');

  assert.ok(requests.some((url) => url.startsWith(lanOrigin)), 'the browser loaded from the LAN HTTPS origin');
  assert.ok(requests.some((url) => url.startsWith(`${lanOrigin}/api/`)), 'the browser called APIs on LAN HTTPS');
  assert.equal(requests.some((url) => url.startsWith(PUBLIC_ORIGIN)), false, 'the browser never called the public origin');
});
