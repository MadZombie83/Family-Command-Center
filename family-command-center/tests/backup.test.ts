import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer, setupHousehold, client } from './helpers.js';

test('a backup restores into a clean installation with data intact', async (t) => {
  const server = await startServer();
  const { admin } = await setupHousehold(server, { sample: true });

  // Recognisable data created after setup.
  await admin.post('/api/groceries/items', { name: 'Backup Test Apples', category: 'Produce' });
  const eventRes = await admin.post('/api/events', {
    title: 'Backup Test Event',
    date: new Date().toISOString().slice(0, 10),
    startTime: '10:00',
    endTime: '11:00',
  });
  assert.equal(eventRes.status, 201);
  const sceneRes = await admin.post('/api/scene-packs/countryside-v1/copy', { name: 'Backup Test Scenes' });
  assert.equal(sceneRes.status, 200);
  const scenePack = await sceneRes.json() as any;
  const scenePhotoUrl = scenePack.scenes.find((scene: any) => scene.condition === 'clear' && scene.phase === 'day').url;
  const before = await admin.json<any>(await admin.get('/api/groceries'));
  const beforeDashboard = await admin.json<any>(await admin.get('/api/dashboard'));

  // Download a snapshot with POST.
  const backupRes = await admin.post('/api/admin/backup');
  assert.equal(backupRes.status, 200);
  const bytes = Buffer.from(await backupRes.arrayBuffer());
  assert.ok(bytes.length > 10_000, 'backup should contain the whole database');

  const dir = mkdtempSync(path.join(tmpdir(), 'fcc-restore-'));
  const restored = path.join(dir, 'restored.db');
  writeFileSync(restored, bytes);
  // SQLite WAL files are not part of the snapshot; restore from the file alone.
  await server.close();

  const fresh = await startServer({ dir, dbFile: restored });
  t.after(async () => fresh.close());

  // The restored database keeps sessions, so the same cookie still works.
  const restoredClient = client(fresh, admin.cookie);
  const bootstrap = await restoredClient.json<any>(await restoredClient.get('/api/bootstrap'));
  assert.equal(bootstrap.setupRequired, false);
  assert.equal(bootstrap.household.name, 'Test Household');
  assert.ok(bootstrap.profiles.length >= 4, 'sample family should be restored');

  const groceries = await restoredClient.json<any>(await restoredClient.get('/api/groceries'));
  assert.ok(groceries.items.some((i: any) => i.name === 'Backup Test Apples'));

  const events = await restoredClient.json<any>(
    await restoredClient.get(`/api/events?from=${new Date().toISOString().slice(0, 10)}&to=${new Date().toISOString().slice(0, 10)}`),
  );
  assert.ok(events.occurrences.some((o: any) => o.title === 'Backup Test Event'));

  const packs = await restoredClient.json<any>(await restoredClient.get('/api/scene-packs'));
  assert.ok(packs.packs.some((pack: any) => pack.id === scenePack.id), 'uploaded scene pack is restored from the database snapshot');
  assert.equal((await restoredClient.get(scenePhotoUrl)).status, 200, 'restored scene pack photos are readable');

  const afterDashboard = await restoredClient.json<any>(await restoredClient.get('/api/dashboard'));
  assert.equal(afterDashboard.choresDueToday, beforeDashboard.choresDueToday);
  assert.equal(afterDashboard.bills.count, beforeDashboard.bills.count);
  assert.equal(groceries.items.length, before.items.length);
});

test('data, database, WAL and backup downloads stay private and temporary', { skip: process.platform === 'win32' }, async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);
  assert.ok([404, 405].includes((await admin.get('/api/admin/backup')).status),
    'the backup download rejects GET');
  const backup = await admin.post('/api/admin/backup');
  assert.equal(backup.status, 200);
  await backup.arrayBuffer();

  const mode = (file: string) => statSync(file).mode & 0o777;
  assert.equal(mode(server.dir), 0o700);
  const backupDir = path.join(server.dir, 'backups');
  assert.equal(mode(backupDir), 0o700);
  const dbFile = path.join(server.dir, 'test.db');
  assert.equal(mode(dbFile), 0o600);
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${dbFile}${suffix}`;
    if (existsSync(sidecar)) assert.equal(mode(sidecar), 0o600, `database ${suffix} file`);
  }
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (readdirSync(backupDir).filter((name) => name.endsWith('.db')).length === 0) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.deepEqual(readdirSync(backupDir).filter((name) => name.endsWith('.db')), [],
    'the temporary download snapshot is removed after the response');
});

test('export produces portable JSON without password hashes', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server, { sample: true });
  const res = await admin.get('/api/admin/export');
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(text.includes('"household"'));
  assert.ok(text.includes('"profiles"'));
  assert.equal(text.includes('scrypt$'), false, 'password hashes must not be exported');
  const parsed = JSON.parse(text);
  assert.ok(Array.isArray(parsed.events));
  assert.ok(parsed.profiles.length >= 1);
});
