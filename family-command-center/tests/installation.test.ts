import { createServer } from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { startServer, setupHousehold, client } from './helpers.js';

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
  // installing the bundled copy or editing a config file.
  const fakeCaddy = path.join(server.dir, 'caddy-fake');
  writeFileSync(fakeCaddy, '#!/bin/sh\n[ "$1" = "version" ] && echo "v2.11.9"\nexit 0\n');
  chmodSync(fakeCaddy, 0o755);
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
  assert.equal(withCaddy.installation.https.caddyPath, fakeCaddy);
  assert.ok(withCaddy.installation.https.caddyCandidates.some((candidate: any) => candidate.path === fakeCaddy));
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
  const fakeCaddy = path.join(server.dir, 'caddy-fake');
  writeFileSync(fakeCaddy, '#!/bin/sh\n[ "$1" = "version" ] && echo "v2.11.9"\nexit 0\n');
  chmodSync(fakeCaddy, 0o755);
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
