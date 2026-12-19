import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { client, login, startServer, setupHousehold } from './helpers.js';

test('storage growth is an appliance administrator control only', async (t) => {
  // A fake first in PATH proves the route asks systemd to start the grow unit
  // without touching the development computer.
  const bin = mkdtempSync(path.join(tmpdir(), 'fcc-grow-'));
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
  assert.equal((await client(appliance).get('/api/installation/storage')).status, 401);
  assert.equal((await client(appliance).post('/api/installation/storage/grow')).status, 401);
  const status = await admin.get('/api/installation/storage');
  assert.equal(status.status, 200);
  const view = await status.json() as { supported: boolean; growableBytes: number; totalBytes: number; freeBytes: number; local: boolean };
  assert.equal(typeof view.supported, 'boolean');
  assert.equal(typeof view.totalBytes, 'number');
  assert.equal(typeof view.freeBytes, 'number');
  assert.equal(typeof view.growableBytes, 'number');
  assert.equal(typeof view.local, 'boolean');
  // The development computer has no FCC household partition, so growth must be
  // refused before systemctl is reached. A typed cross-origin request is refused
  // with 403 even when the caller is the administrator.
  assert.equal((await admin.post('/api/installation/storage/grow', undefined, { origin: 'https://attacker.example' })).status, 403);
  const childResponse = await admin.post('/api/profiles', { displayName: 'Child', role: 'child', pin: '5678' });
  assert.equal(childResponse.status, 201);
  const childId = (await childResponse.json() as { profile: { id: string } }).profile.id;
  const { client: child } = await login(appliance, childId, '5678');
  assert.equal((await child.post('/api/installation/storage/grow')).status, 403);
  assert.equal((await child.get('/api/installation/storage')).status, 403);
  const refused = await admin.post('/api/installation/storage/grow');
  assert.equal(refused.status, 400, await refused.text());
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(existsSync(marker), false, 'refused growth must not reach systemctl');
  await appliance.close();
  applianceClosed = true;

  rmSync(marker, { force: true });
  const desktop = await startServer({ config: { appliance: false } });
  t.after(async () => desktop.close());
  const { admin: desktopAdmin } = await setupHousehold(desktop);
  const desktopStatus = await desktopAdmin.get('/api/installation/storage');
  assert.equal(desktopStatus.status, 200);
  assert.equal((await desktopStatus.json() as { supported: boolean }).supported, false);
  const desktopGrow = await desktopAdmin.post('/api/installation/storage/grow');
  assert.equal(desktopGrow.status, 400);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(existsSync(marker), false, 'growth must not run off the appliance');
});
