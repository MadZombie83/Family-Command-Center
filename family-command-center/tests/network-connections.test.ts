import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir, networkInterfaces } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:net';
import { buildApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';

async function port() {
  const socket = createServer();
  await new Promise<void>((resolve) => socket.listen(0, '127.0.0.1', resolve));
  const value = socket.address(); assert.ok(value && typeof value !== 'string');
  const port = value.port;
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  return port;
}

test('legacy Shared HTTPS loopback settings upgrade to LAN plus HTTPS, with an explicit LAN opt-out', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'fcc-network-config-'));
  const file = path.join(dir, 'config.json');
  const previous = process.env.FCC_CONFIG_FILE, host = process.env.FCC_HOST;
  process.env.FCC_CONFIG_FILE = file; delete process.env.FCC_HOST;
  try {
    writeFileSync(file, JSON.stringify({ dataDir: dir, host: '127.0.0.1', sharedHttpsDomain: 'family.example.org' }));
    const config = loadConfig();
    assert.equal(config.host, '0.0.0.0'); assert.equal(config.lanAccess, true);
    assert.equal(config.publicUrl, 'https://family.example.org'); assert.equal(config.trustProxy, true);
    // An explicit FCC_HOST is a decision, loopback included. Ignoring it is how
    // a server meant for one machine ended up listening on the whole LAN.
    process.env.FCC_HOST = '127.0.0.1';
    assert.equal(loadConfig().host, '127.0.0.1');
    delete process.env.FCC_HOST;
    writeFileSync(file, JSON.stringify({ dataDir: dir, sharedHttpsDomain: 'family.example.org', lanAccess: false }));
    assert.equal(loadConfig().host, '127.0.0.1');
  } finally {
    if (previous === undefined) delete process.env.FCC_CONFIG_FILE; else process.env.FCC_CONFIG_FILE = previous;
    if (host === undefined) delete process.env.FCC_HOST; else process.env.FCC_HOST = host;
  }
});

test('real LAN listener and public proxy work together, while forged forwarding and LAN-only administration are rejected', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'fcc-dual-network-'));
  const config = loadConfig({ host: '0.0.0.0', port: await port(), lanAccess: true, dataDir: dir,
    databasePath: path.join(dir, 'test.db'), backupDir: path.join(dir, 'backups'),
    httpsDomain: null, sharedHttpsDomain: 'fcc-network.example.org', publicUrl: 'https://fcc-network.example.org', trustProxy: true });
  const app = await buildApp({ config, serveStatic: false, logger: false });
  await app.listen({ host: config.host, port: config.port }); t.after(() => app.close());
  const local = `http://127.0.0.1:${config.port}`;
  const setup = await fetch(local + '/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    householdName: 'Network family', timezone: 'America/New_York', adminName: 'Admin', password: 'network-family-password', pin: '1234',
  }) });
  assert.equal(setup.status, 200, await setup.clone().text());
  const cookie = setup.headers.get('set-cookie')!.split(';')[0];
  const adminId = ((await setup.json()) as { bootstrap: { me: { id: string } } }).bootstrap.me.id;
  const lan = Object.values(networkInterfaces()).flat().find((entry) => entry?.family === 'IPv4' && !entry.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address));
  if (lan) {
    const response = await fetch(`http://${lan.address}:${config.port}/api/health`);
    assert.equal(response.status, 200); assert.equal(((await response.json()) as { ok: boolean }).ok, true);
  } else t.diagnostic('No private IPv4 interface was available; injected LAN requests are still checked.');
  const inject = (url: string, headers: Record<string, string>, remoteAddress = '192.168.40.50') => app.inject({ url, remoteAddress, headers });
  const authority = `192.168.40.164:${config.port}`;
  assert.equal((await inject('/api/health', { host: authority })).statusCode, 200);
  const lanLogin = await app.inject({ method:'POST',url:'/api/auth/login',remoteAddress:'192.168.40.50',headers:{host:authority,origin:`http://${authority}`},payload:{profileId:adminId,secret:'1234',device:'mobile'} });
  assert.equal(lanLogin.statusCode,200,lanLogin.body);
  assert.doesNotMatch(String(lanLogin.headers['set-cookie']),/; Secure/);
  const lanCookie = String(lanLogin.headers['set-cookie']).split(';')[0];
  assert.equal((await inject('/api/dashboard',{host:authority,cookie:lanCookie})).statusCode,200,'a LAN app can sign in and load the household');
  assert.equal((await inject('/api/health', { host: authority, 'x-forwarded-proto': 'https' })).statusCode, 421);
  assert.equal((await inject('/api/health', { host: authority }, '198.51.100.12')).statusCode, 421);
  const proxy = { host: 'fcc-network.example.org', 'x-forwarded-host': 'fcc-network.example.org', 'x-forwarded-proto': 'https', 'x-forwarded-for': '198.51.100.15' };
  const started = await app.inject({ method:'POST',url:'/api/device-connect/start',remoteAddress:'127.0.0.1',headers:{...proxy,origin:'https://fcc-network.example.org'},payload:{} });
  assert.equal(started.statusCode,200);
  const pair = started.json(); const proof = new URL(pair.approvalUrl).hash.slice(1);
  const approved = await app.inject({ method:'POST',url:'/api/device-connect/approve',remoteAddress:'192.168.40.50',headers:{host:authority,origin:`http://${authority}`,cookie:lanCookie},payload:{token:proof} });
  assert.equal(approved.statusCode,200,'a phone signed in locally approves the same server’s public TV QR');
  const redeemed = await app.inject({method:'POST',url:'/api/device-connect/redeem',remoteAddress:'127.0.0.1',headers:{...proxy,origin:'https://fcc-network.example.org'},payload:{token:pair.token}});
  assert.equal(redeemed.statusCode,200);assert.match(String(redeemed.headers['set-cookie']),/; Secure/);
  assert.deepEqual((await inject('/api/health', proxy, '127.0.0.1')).json(), { ok: true });
  assert.equal((await inject('/api/dashboard', proxy, '127.0.0.1')).statusCode, 403);
  assert.equal((await app.inject({ method:'PATCH',url:'/api/installation',remoteAddress:'192.168.40.50',headers:{host:authority,cookie},payload:{lanAccess:false} })).statusCode, 403);
  const view = await fetch(local + '/api/connections', { headers: { cookie } }).then(response => response.json()) as import('../shared/connections.js').ServerConnections;
  assert.equal(view.lanAvailable, true); assert.equal(view.publicUrl, 'https://fcc-network.example.org');
  assert.equal(view.lanUrls.some((url: string) => url.includes('127.0.0.1') || url.includes('localhost')), false, 'connection QR targets are reachable addresses');
  assert.equal((await fetch(local + '/api/connections')).status, 401);
  const previousLan = process.env.FCC_LAN_ACCESS;
  process.env.FCC_LAN_ACCESS = '1'; // Previous generated HTTPS helper value.
  let saved: Response;
  try { saved = await fetch(local + '/api/installation', {method:'PATCH',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({lanAccess:false})}); }
  finally { if (previousLan === undefined) delete process.env.FCC_LAN_ACCESS; else process.env.FCC_LAN_ACCESS = previousLan; }
  assert.equal(saved.status, 200, await saved.clone().text());
  const result = await saved.json() as { restartRequired: boolean; installation: { lanAccess: boolean } };
  assert.equal(result.restartRequired, true); assert.equal(result.installation.lanAccess, false);
  assert.equal(config.host, '127.0.0.1');
  assert.equal((await inject('/api/health', proxy, '127.0.0.1')).statusCode, 200, 'LAN settings do not change the running HTTPS boundary');
});
