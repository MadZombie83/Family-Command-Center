import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { request } from 'node:https';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startServer, setupHousehold } from './helpers.js';

const binary = process.env.FCC_TEST_CADDY ?? '/usr/bin/caddy';
const origin = 'https://fcc-proxy.example.test';

async function freePort(): Promise<number> {
  const socket = createServer();
  await new Promise<void>((resolve) => socket.listen(0, '127.0.0.1', resolve));
  const address = socket.address();
  assert.ok(address && typeof address !== 'string');
  const port = address.port;
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  return port;
}

for (const shared of [false, true]) {
  test(`real Caddy forwarding enforces the public boundary with ${shared ? 'Carribrary' : 'FCC'} hosting HTTPS`,
    { timeout: 15_000, skip: !existsSync(binary) }, async (t) => {
      const server = await startServer({ config: {
        publicUrl: origin, trustProxy: true,
        httpsDomain: shared ? null : 'fcc-proxy.example.test',
        sharedHttpsDomain: shared ? 'fcc-proxy.example.test' : null,
      } });
      t.after(() => server.close());
      const upstream = new URL(server.base).port;
      const port = await freePort();
      const configPath = path.join(server.dir, 'Caddyfile.test');
      writeFileSync(configPath, `{
  admin off
  auto_https disable_redirects
  skip_install_trust
  storage file_system "${server.dir}/caddy-storage"
}
https://fcc-proxy.example.test:${port} {
  bind 127.0.0.1
  tls internal
  reverse_proxy 127.0.0.1:${upstream} {
    ${shared ? 'header_up X-Carribrary-Shared-Https 1' : ''}
  }
}
`);
      const child = spawn(binary, ['run', '--config', configPath, '--adapter', 'caddyfile'], {
        cwd: server.dir, stdio: ['ignore', 'ignore', 'pipe'],
        env: { ...process.env, XDG_DATA_HOME: server.dir, XDG_CONFIG_HOME: server.dir },
      });
      let logs = '';
      child.stderr.on('data', (data) => { logs = (logs + String(data)).slice(-5000); });
      t.after(async () => {
        if (child.exitCode === null) {
          const exited = once(child, 'exit');
          child.kill('SIGTERM');
          await exited;
        }
      });
      const edge = (url: string, method = 'GET', payload?: object, headers: Record<string, string> = {}) =>
        new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve, reject) => {
          const body = payload === undefined ? undefined : JSON.stringify(payload);
          const req = request({
            host: '127.0.0.1', port, path: url, method,
            servername: 'fcc-proxy.example.test', rejectUnauthorized: false,
            headers: { host: 'fcc-proxy.example.test',
              ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}),
              ...headers },
          }, (res) => {
            let response = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => { response += chunk; });
            res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: response }));
          });
          req.on('error', reject);
          req.end(body);
        });

      let ready = false;
      for (let attempt = 0; attempt < 100 && !ready; attempt += 1) {
        try { ready = (await edge('/api/health')).status === 200; }
        catch { await delay(50); }
      }
      assert.equal(ready, true, logs);
      const firstRun = await edge('/api/bootstrap');
      assert.equal(firstRun.status, 403, firstRun.body);
      assert.equal((await edge('/api/setup', 'POST', {})).status, 403);
      const { admin } = await setupHousehold(server);
      const welcome = await edge('/');
      assert.equal(welcome.status, 200);
      assert.match(welcome.body, /Use the private link/);
      assert.doesNotMatch(welcome.body, /Test Household|Derrick/);
      const spoofed = await edge('/api/bootstrap', 'GET', undefined, {
        'x-forwarded-for': '127.0.0.1',
        'x-forwarded-host': 'localhost:' + upstream,
        'x-forwarded-proto': 'http',
      });
      assert.equal(spoofed.status, 403, spoofed.body);
      const created = await admin.post('/api/household-access/invitations', { label: 'Proxy test' });
      assert.equal(created.status, 201);
      const link = await created.json() as { id: string; url: string };
      const token = new URL(link.url).hash.slice(1);
      const redeemed = await edge('/api/household-access/redeem', 'POST', { token }, { origin });
      assert.equal(redeemed.status, 204, redeemed.body);
      const admission = String((redeemed.headers['set-cookie'] as string[])[0]).split(';')[0];
      const login = await edge('/api/auth/login', 'POST', {
        profileId: 'Derrick', secret: 'correct-horse-battery',
      }, { origin, cookie: admission });
      assert.equal(login.status, 200, login.body);
      const session = String((login.headers['set-cookie'] as string[])[0]).split(';')[0];
      assert.equal((await edge('/api/dashboard', 'GET', undefined, { cookie: session })).status, 200);
      assert.equal((await edge('/api/household-access', 'GET', undefined, { cookie: session })).status, 403);
      const revoked = await admin.del('/api/household-access/invitations/' + link.id);
      assert.equal(revoked.status, 204);
      assert.equal((await edge('/api/bootstrap', 'GET', undefined, { cookie: admission })).status, 403);
      assert.equal((await edge('/api/dashboard', 'GET', undefined, { cookie: session })).status, 403);
    });
}
