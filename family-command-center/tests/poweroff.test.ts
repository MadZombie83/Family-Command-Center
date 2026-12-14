import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { client, login, startServer, setupHousehold } from './helpers.js';

test('FCC OS poweroff calls systemctl poweroff only on the appliance', async (t) => {
  // A fake first in PATH proves the route asks the system to power off without
  // letting the test shut the development computer down.
  const bin = mkdtempSync(path.join(tmpdir(), 'fcc-systemctl-'));
  const marker = path.join(bin, 'called');
  writeFileSync(path.join(bin, 'systemctl'), `#!/bin/sh\nprintf '%s' "$*" > "${marker}"\nexit 0\n`);
  chmodSync(path.join(bin, 'systemctl'), 0o755);
  const previousPath = process.env.PATH ?? '';
  process.env.PATH = `${bin}:${previousPath}`;
  t.after(() => {
    process.env.PATH = previousPath;
    rmSync(bin, { recursive: true, force: true });
  });

  const appliance = await startServer({ config: { appliance: true, httpsDomain: 'fcc.example.org', publicUrl: 'https://fcc.example.org' } });
  let applianceClosed = false;
  t.after(async () => {
    if (!applianceClosed) await appliance.close();
  });
  const { admin } = await setupHousehold(appliance);
  const bootstrap = await admin.json<{ appliance?: boolean }>(await admin.get('/api/bootstrap'));
  assert.equal(bootstrap.appliance, true);
  assert.equal((await client(appliance).post('/api/installation/poweroff')).status, 401);
  assert.equal((await admin.post('/api/installation/poweroff', undefined, { origin: 'https://attacker.example' })).status, 403);
  const childResponse = await admin.post('/api/profiles', { displayName: 'Child', role: 'child', pin: '5678' });
  assert.equal(childResponse.status, 201);
  const childId = (await childResponse.json() as { profile: { id: string } }).profile.id;
  const { client: child } = await login(appliance, childId, '5678');
  assert.equal((await child.post('/api/installation/poweroff')).status, 403);
  // Even a valid administrator through the configured HTTPS proxy cannot
  // operate the host's power controls from outside its local screen.
  const remoteAdmin = await appliance.app.inject({
    method: 'POST', url: '/api/installation/poweroff', remoteAddress: '127.0.0.1',
    headers: {
      host: 'fcc.example.org', origin: 'https://fcc.example.org', cookie: admin.cookie,
      'x-forwarded-host': 'fcc.example.org', 'x-forwarded-proto': 'https',
      'x-forwarded-for': '203.0.113.10',
    },
  });
  assert.equal(remoteAdmin.statusCode, 403, remoteAdmin.body);
  assert.equal(existsSync(marker), false, 'unauthorized requests must not reach systemctl');
  const powered = await admin.post('/api/installation/poweroff');
  assert.equal(powered.status, 200, await powered.text());
  for (let attempt = 0; attempt < 40 && !existsSync(marker); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(existsSync(marker), true, 'the fake systemctl was not called');
  assert.equal(readFileSync(marker, 'utf8'), 'poweroff');
  // A refused shutdown must be reported, not hidden behind the same success
  // message. Rewrite the fake to fail and call the same route again.
  writeFileSync(path.join(bin, 'systemctl'), '#!/bin/sh\nexit 1\n');
  const failed = await admin.post('/api/installation/poweroff');
  assert.equal(failed.status, 502);
  assert.match(await failed.text(), /poweroff_failed/);
  // The database and config are process-wide, so close this server before the
  // next one opens its own temporary data directory.
  await appliance.close();
  applianceClosed = true;

  // The same route must refuse on a normal desktop install, where the tray owns
  // the power controls, and it must not reach systemctl at all.
  rmSync(marker, { force: true });
  const desktop = await startServer({ config: { appliance: false } });
  t.after(async () => desktop.close());
  const { admin: desktopAdmin } = await setupHousehold(desktop);
  const desktopBootstrap = await desktopAdmin.json<{ appliance?: boolean }>(await desktopAdmin.get('/api/bootstrap'));
  assert.equal(desktopBootstrap.appliance, false);
  const refused = await desktopAdmin.post('/api/installation/poweroff');
  assert.equal(refused.status, 400);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(existsSync(marker), false, 'systemctl must not run off the appliance');
});
