import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, setupHousehold, client } from './helpers.js';

/** Put a fake caddy first on PATH so the server's own detection finds it. */
function installFakeCaddy(t: TestContext, dir: string): string {
  const binDir = path.join(dir, 'fake-caddy-bin');
  mkdirSync(binDir, { recursive: true });
  const fake = path.join(binDir, 'caddy');
  writeFileSync(fake, '#!/bin/sh\n[ "$1" = "version" ] && echo "v2.11.9"\nexit 0\n');
  chmodSync(fake, 0o755);
  const previous = process.env.PATH;
  process.env.PATH = `${binDir}${path.delimiter}${previous ?? ''}`;
  t.after(() => {
    if (previous === undefined) delete process.env.PATH;
    else process.env.PATH = previous;
  });
  return fake;
}

test('Linux installer writes an unquoted systemd WorkingDirectory for a path with spaces', (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'fcc-install-test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = path.join(home, 'Family Command Center');
  mkdirSync(path.join(root, 'scripts'), { recursive: true });
  mkdirSync(path.join(root, 'dist', 'server'), { recursive: true });
  mkdirSync(path.join(root, 'node_modules'), { recursive: true });
  copyFileSync(fileURLToPath(new URL('../scripts/install.sh', import.meta.url)), path.join(root, 'scripts', 'install.sh'));
  writeFileSync(path.join(root, 'package.json'), '{"name":"family-command-center","version":"1.0.1"}');
  writeFileSync(path.join(root, 'dist', 'server', 'index.js'), '');

  const bin = path.join(home, 'bin');
  mkdirSync(bin);
  for (const name of ['systemctl', 'loginctl']) {
    const fake = path.join(bin, name);
    writeFileSync(fake, '#!/bin/sh\nexit 0\n');
    chmodSync(fake, 0o755);
  }

  const result = spawnSync('bash', [path.join(root, 'scripts', 'install.sh'), '--no-https'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
      HOME: home,
      XDG_CONFIG_HOME: path.join(home, 'config'),
      FCC_PORT: '8123',
      FCC_DATA_DIR: path.join(root, 'data'),
    },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const unit = readFileSync(path.join(home, 'config', 'systemd', 'user', 'family-command-center.service'), 'utf8');
  assert.ok(unit.includes(`WorkingDirectory=${root}\n`), unit);
  assert.doesNotMatch(unit, /^WorkingDirectory="/m);
});

test('server setup is saved through the GUI API without exposing secrets', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);
  const anon = client(server);

  assert.equal((await anon.get('/api/installation')).status, 401);

  const initial = await admin.json<any>(await admin.get('/api/installation'));
  assert.equal(initial.installation.google.hasSecret, false);
  assert.equal(initial.supervisor.available, false);

  const saved = await admin.patch('/api/installation', {
    googleClientId: 'google-client-id.apps.googleusercontent.com',
    googleClientSecret: 'google-client-secret',
    microsoftClientId: 'microsoft-client-id',
    microsoftClientSecret: 'microsoft-client-secret',
    microsoftTenant: 'common',
    httpsPort: 8443,
    httpPort: 8080,
    publicUrl: 'http://localhost:8123',
  });
  const savedText = await saved.text();
  assert.equal(saved.status, 200, savedText);
  const body = JSON.parse(savedText) as any;
  assert.equal(body.installation.google.hasSecret, true);
  assert.equal(body.installation.microsoft.hasSecret, true);
  assert.equal(body.installation.google.clientId, 'google-client-id.apps.googleusercontent.com');
  assert.equal(body.installation.google.secret, undefined);
  assert.equal(body.installation.microsoft.secret, undefined);

  const configFile = path.join(server.dir, 'config.json');
  assert.equal(existsSync(configFile), true);
  const raw = JSON.parse(readFileSync(configFile, 'utf8'));
  assert.equal(raw.googleClientSecret, 'google-client-secret');
  assert.equal(raw.microsoftClientSecret, 'microsoft-client-secret');

  // The settings page must not echo the secret back on a subsequent read.
  const reread = await admin.json<any>(await admin.get('/api/installation'));
  assert.equal(reread.installation.google.hasSecret, true);
  assert.equal(reread.installation.google.secret, undefined);

  // OAuth becomes available immediately; no server restart is needed for
  // provider credentials.
  const connections = await admin.json<any>(await admin.get('/api/calendar/connections'));
  assert.equal(connections.oauth.google, true);
  assert.equal(connections.oauth.microsoft, true);

  const badPort = await admin.patch('/api/installation', { httpsPort: 70000 });
  assert.equal(badPort.status, 400);
  const badDomain = await admin.patch('/api/installation', { httpsDomain: 'https://not-a-host/path' });
  assert.equal(badDomain.status, 400);

  // A household that already has Caddy can select that binary instead of
  // installing the bundled copy or editing a config file. The server only
  // accepts a program that its own detection found.
  const fakeCaddy = installFakeCaddy(t, server.dir);
  const unrelated = path.join(server.dir, 'caddy-unrelated');
  writeFileSync(unrelated, '#!/bin/sh\nexit 0\n');
  chmodSync(unrelated, 0o755);
  const rejectedBinary = await admin.patch('/api/installation', { caddyBinary: unrelated });
  assert.equal(rejectedBinary.status, 400);

  // A newline must not add another setting to https.env.
  const injectedEmail = await admin.patch('/api/installation', {
    httpsEmail: 'family@example.com\nFCC_ALLOWED_ORIGINS=*',
  });
  assert.equal(injectedEmail.status, 400);

  const selected = await admin.patch('/api/installation', {
    caddyBinary: fakeCaddy,
    httpsDomain: 'family.example.com',
    httpsEmail: 'family@example.com',
    publicUrl: 'https://family.example.com',
    httpsPort: 8443,
    httpPort: 8080,
  });
  assert.equal(selected.status, 200, await selected.text());
  const withCaddy = await admin.json<any>(await admin.get('/api/installation'));
  assert.equal(withCaddy.installation.https.caddySource, 'configured');
  const canonicalCaddy = realpathSync(fakeCaddy);
  assert.equal(withCaddy.installation.https.caddyPath, canonicalCaddy);
  assert.ok(withCaddy.installation.https.caddyCandidates.some((candidate: any) => candidate.path === canonicalCaddy));
  const envText = readFileSync(path.join(server.dir, 'https.env'), 'utf8');
  assert.match(envText, /^FCC_HTTPS_EMAIL=family@example\.com$/m);
  assert.doesNotMatch(envText, /FCC_ALLOWED_ORIGINS=\*/);
});

test('shared HTTPS saves a local proxy origin and is ready only after restart', async (t) => {
  const server = await startServer({ config: { port: 8123 } });
  t.after(async () => server.close());
  const { cookie } = await setupHousehold(server);
  const hostname = 'household-test.duckdns.org';
  const patch = (payload: object, headers: Record<string, string> = {}, remoteAddress = '127.0.0.1') =>
    server.app.inject({
      method: 'PATCH', url: '/api/installation', remoteAddress,
      headers: { host: 'localhost:8123', cookie, ...headers },
      payload,
    });
  const probe = (app = server.app, headers: Record<string, string> = {}) => app.inject({
    url: '/api/shared-https-probe', remoteAddress: '127.0.0.1',
    headers: { host: '127.0.0.1:8123', ...headers },
  });

  assert.equal((await patch({ sharedHttpsDomain: hostname }, { 'x-forwarded-proto': 'https' })).statusCode, 421);
  assert.equal((await patch({ sharedHttpsDomain: hostname }, {}, '192.168.1.4')).statusCode, 421);
  assert.equal((await patch({ sharedHttpsDomain: 'http://bad.example.org' })).statusCode, 400);

  const saved = await patch({ sharedHttpsDomain: hostname });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(saved.json().installation.https.enabled, false);
  assert.equal(saved.json().installation.publicUrl, 'https://' + hostname);
  assert.equal(saved.json().restartRequired, true);
  assert.equal((await probe()).json().sharedHttpsOrigin, null);
  assert.equal(existsSync(path.join(server.dir, 'https.env')), false);

  const restarted = await startServer({ dir: server.dir, config: { port: 8123 } });
  t.after(async () => restarted.close());
  assert.deepEqual((await probe(restarted.app)).json(), {
    product: 'family-command-center', sharedHttpsOrigin: 'https://' + hostname,
  });
  assert.equal((await probe(restarted.app, { 'x-forwarded-for': '192.168.1.4' })).statusCode, 404);
  const edge = (host: string) => restarted.app.inject({
    url: '/api/health', remoteAddress: '127.0.0.1',
    headers: { host, 'x-forwarded-proto': 'https', 'x-forwarded-host': host, 'x-forwarded-for': '198.51.100.5', 'x-carribrary-shared-https': '1' },
  });
  assert.equal((await edge(hostname)).statusCode, 200);
  assert.equal((await edge('old.duckdns.org')).statusCode, 421);
});

test('FCC can host a prepared Carribrary and unrelated local app without changing its hostname', async (t) => {
  const server = await startServer({ config: { port: 8123, httpsDomain: 'fcc.example.org' } });
  t.after(() => server.close());
  const { cookie } = await setupHousehold(server);
  const fakeCaddy = installFakeCaddy(t, server.dir);
  const request = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object, headers: Record<string, string> = {}) =>
    server.app.inject({ method, url, remoteAddress: '127.0.0.1', headers: { host: 'localhost:8123', cookie, ...headers }, payload });
  assert.equal((await request('PATCH', '/api/installation', { caddyBinary: fakeCaddy })).statusCode, 200);
  assert.equal((await request('PATCH', '/api/installation', { sharedHttpsDomain: 'joined.example.org' })).statusCode, 400);

  const hostname = 'books.example.org';
  const guest = createServer((req, res) => {
    if (req.url !== '/api/shared-https-probe') { res.writeHead(404).end(); return; }
    res.end(JSON.stringify({ product: 'carribrary', sharedHttpsOrigin: 'https://' + hostname }));
  });
  await new Promise<void>(resolve => guest.listen(0, '127.0.0.1', resolve));
  t.after(() => guest.close());
  const address = guest.address();
  assert.ok(address && typeof address !== 'string');
  const site = { name: 'Carribrary', hostname, port: address.port, kind: 'carribrary' };
  const url = '/api/installation/shared-sites';
  assert.equal((await request('POST', url, { site, confirmPublic: true }, { 'x-forwarded-proto': 'https' })).statusCode, 421);
  assert.equal((await request('POST', url, { site })).statusCode, 400);
  assert.equal((await request('POST', url, { site: { ...site, port: 4173 }, confirmPublic: true })).statusCode, 400);
  assert.equal((await request('POST', url, { site: { ...site, hostname: 'wrong.example.org' }, confirmPublic: true })).statusCode, 400);
  const added = await request('POST', url, { site, confirmPublic: true });
  assert.equal(added.statusCode, 200, added.body);
  const other = { name: 'Recipe box', hostname: 'recipes.example.org', port: 5821, kind: 'other' };
  assert.equal((await request('POST', url, { site: other, confirmPublic: true })).statusCode, 200);
  assert.equal((await request('POST', url, { site: other, confirmPublic: true })).statusCode, 400);
  assert.equal((await request('GET', url)).json().restartRequired, true);

  // Saving candidate routes does not overwrite the Caddyfile currently used by the host.
  const caddyfile = path.join(server.dir, 'caddy', 'Caddyfile');
  assert.doesNotMatch(readFileSync(caddyfile, 'utf8'), /books\.example\.org|recipes\.example\.org/);
  const restarted = await startServer({ dir: server.dir, config: { port: 8123 } });
  t.after(() => restarted.close());
  const live = await restarted.app.inject({ url, remoteAddress: '127.0.0.1', headers: { host: 'localhost:8123', cookie } });
  assert.equal(live.statusCode, 200, live.body);
  assert.equal(live.json().restartRequired, false);
  assert.deepEqual(live.json().sites, [site, other]);
});

test('LAN HTTPS settings save through Server setup without returning key contents and reload reports a clear error without a controller', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);

  const initial = await admin.json<any>(await admin.get('/api/installation'));
  assert.equal(initial.installation.localHttps.configured, false);
  assert.equal(initial.installation.localHttps.url, null);

  mkdirSync(path.join(server.dir, 'keys'), { recursive: true });
  writeFileSync(path.join(server.dir, 'keys', 'privkey.pem'), 'TOP-SECRET-KEY-MATERIAL');
  const saved = await admin.patch('/api/installation', {
    localHttpsDomain: 'Fcc-Lan.Example.Test.',
    localHttpsPort: 9555,
    localHttpsCertFile: 'certs/fullchain.pem',
    localHttpsKeyFile: 'keys/privkey.pem',
  });
  const savedText = await saved.text();
  assert.equal(saved.status, 200, savedText);
  assert.equal(savedText.includes('TOP-SECRET-KEY-MATERIAL'), false, 'the private key contents are never returned');
  const body = JSON.parse(savedText) as any;
  assert.equal(body.restartRequired, true);
  const local = body.installation.localHttps;
  assert.equal(local.configured, true);
  assert.equal(local.domain, 'fcc-lan.example.test');
  assert.equal(local.port, 9555);
  assert.equal(local.url, 'https://fcc-lan.example.test:9555');
  assert.equal(local.certFile, path.join(server.dir, 'certs', 'fullchain.pem'));
  assert.equal(local.keyFile, path.join(server.dir, 'keys', 'privkey.pem'));
  assert.equal(local.enabled, false);
  assert.equal(local.keyContents, undefined);
  const raw = JSON.parse(readFileSync(path.join(server.dir, 'config.json'), 'utf8'));
  assert.equal(raw.localHttpsDomain, 'fcc-lan.example.test');
  assert.equal(raw.localHttpsPort, 9555);
  assert.equal(raw.localHttpsCertFile, 'certs/fullchain.pem');
  assert.equal(raw.localHttpsKeyFile, 'keys/privkey.pem');

  assert.equal((await admin.patch('/api/installation', { localHttpsDomain: 'localhost' })).status, 400);
  assert.equal((await admin.patch('/api/installation', { localHttpsDomain: '192.168.1.10' })).status, 400);
  assert.equal((await admin.patch('/api/installation', { localHttpsDomain: 'fcc-lan.local' })).status, 400);
  assert.equal((await admin.patch('/api/installation', { localHttpsPort: 70000 })).status, 400);
  const overlap = await admin.patch('/api/installation', {
    publicUrl: 'https://custom.example.test',
    localHttpsDomain: 'custom.example.test',
  });
  assert.equal(overlap.status, 400);
  assert.match(((await overlap.json()) as { message: string }).message, /must differ/);
  const portConflict = await admin.patch('/api/installation', {
    localHttpsDomain: 'fcc-lan.example.test',
    localHttpsPort: 8443,
  });
  assert.equal(portConflict.status, 400);
  assert.match(((await portConflict.json()) as { message: string }).message, /public HTTPS port/);

  const reloadWithoutController = await admin.post('/api/installation/local-https/reload');
  assert.equal(reloadWithoutController.status, 409);
  const unavailable = (await reloadWithoutController.json()) as { error: string; message: string };
  assert.equal(unavailable.error, 'local_https_not_running');
  assert.match(unavailable.message, /Restart FCC/);

  const disabled = await admin.patch('/api/installation', { localHttpsDomain: null });
  assert.equal(disabled.status, 200, await disabled.clone().text());
  const disabledBody = await disabled.json() as any;
  assert.equal(disabledBody.restartRequired, true);
  assert.equal(disabledBody.installation.localHttps.configured, false);
  assert.equal(disabledBody.installation.localHttps.domain, null);
  assert.equal(disabledBody.installation.localHttps.url, null);
  assert.equal(disabledBody.installation.localHttps.keyFile, path.join(server.dir, 'keys', 'privkey.pem'));
  const reloadDisabled = await admin.post('/api/installation/local-https/reload');
  assert.equal(reloadDisabled.status, 400);
  assert.match(((await reloadDisabled.json()) as { message: string }).message, /not configured/);
});
