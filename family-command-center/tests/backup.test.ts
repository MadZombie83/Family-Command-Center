import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import webpush from 'web-push';
import { startServer, setupHousehold, client } from './helpers.js';
import { backupDiagnostics, runScheduledBackup } from '../server/services/backup.js';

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

test('backups exclude the VAPID private key and old snapshots still restore it', async (t) => {
  const server = await startServer();
  const { admin } = await setupHousehold(server);
  const config = await admin.json<{ publicKey: string }>(await admin.get('/api/push/config'));
  const keyFile = path.join(server.dir, 'push-vapid.json');
  assert.ok(existsSync(keyFile), 'the VAPID key is stored outside the database');
  assert.equal(readFileSync(keyFile, 'utf8').includes('"privateKey"'), true);
  const meta = new DatabaseSync(path.join(server.dir, 'test.db'), { readOnly: true });
  assert.equal((meta.prepare("SELECT COUNT(*) AS c FROM meta WHERE key = 'push_vapid_keys'").get() as { c: number }).c, 0);
  meta.close();

  const backupRes = await admin.post('/api/admin/backup');
  assert.equal(backupRes.status, 200);
  const bytes = Buffer.from(await backupRes.arrayBuffer());
  const dir = mkdtempSync(path.join(tmpdir(), 'fcc-backup-key-'));
  const restored = path.join(dir, 'restored.db');
  writeFileSync(restored, bytes);
  const snapshot = new DatabaseSync(restored, { readOnly: true });
  assert.equal((snapshot.prepare("SELECT COUNT(*) AS c FROM meta WHERE key = 'push_vapid_keys'").get() as { c: number }).c, 0, 'the new snapshot has no VAPID key row');
  assert.equal(JSON.stringify(snapshot.prepare('SELECT * FROM meta').all()).includes('privateKey'), false);
  snapshot.close();

  // An existing pre-change snapshot can still contain the old key row. Restore
  // it into a clean folder: the server migrates that key into its own key file.
  const oldKeys = webpush.generateVAPIDKeys();
  const withLegacy = new DatabaseSync(restored);
  withLegacy.prepare("INSERT INTO meta (key, value) VALUES ('push_vapid_keys', ?)").run(JSON.stringify(oldKeys));
  withLegacy.close();
  await server.close();
  const freshDir = mkdtempSync(path.join(tmpdir(), 'fcc-backup-legacy-'));
  const fresh = await startServer({ dir: freshDir, dbFile: restored });
  t.after(async () => fresh.close());
  const restoredClient = client(fresh, admin.cookie);
  const migrated = await restoredClient.json<{ publicKey: string }>(await restoredClient.get('/api/push/config'));
  assert.equal(migrated.publicKey, oldKeys.publicKey, 'the restored old key keeps working');
  assert.equal(existsSync(path.join(freshDir, 'push-vapid.json')), true);
  const migratedMeta = new DatabaseSync(restored, { readOnly: true });
  assert.equal((migratedMeta.prepare("SELECT COUNT(*) AS c FROM meta WHERE key = 'push_vapid_keys'").get() as { c: number }).c, 0, 'migration removes the key row from the restored database');
  migratedMeta.close();
});

test('scheduled backups run with retention and show success or failure status', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);
  const day = 86_400_000;
  const start = Date.parse('2026-12-27T03:00:00.000Z');
  const first = runScheduledBackup(server.config, { now: start });
  assert.equal(first.ran, true, JSON.stringify(first));
  assert.ok(first.filename && existsSync(path.join(server.config.backupDir, first.filename)));
  let status = backupDiagnostics(server.config);
  assert.equal(status.lastSource, 'scheduled');
  assert.equal(status.lastSuccessAt, new Date(start).toISOString());
  assert.equal(status.lastError, null);
  assert.equal(status.fileCount, 1);
  assert.equal(runScheduledBackup(server.config, { now: start + 60_000 }).reason, 'not-due');

  // Retention keeps only the configured number of automatic snapshots.
  const schedule = await admin.patch('/api/settings', { settings: { backupSchedule: { enabled: true, intervalDays: 1, keep: 2 } } });
  assert.equal(schedule.status, 200, await schedule.clone().text());
  assert.equal(runScheduledBackup(server.config, { now: start + day }).ran, true);
  assert.equal(runScheduledBackup(server.config, { now: start + day * 2 }).ran, true);
  assert.equal(readdirSync(server.config.backupDir).filter((name) => /^family-command-center-.*\.db$/.test(name)).length, 2);

  // A failed attempt is stored and shown by diagnostics without erasing the last success.
  const blocked = path.join(server.dir, 'blocked-backup-path');
  writeFileSync(blocked, 'not a folder');
  const failed = runScheduledBackup({ ...server.config, backupDir: blocked }, { now: start + day * 3, force: true });
  assert.equal(failed.ran, false);
  assert.equal(failed.reason, 'failed');
  const diagnostics = await admin.json<any>(await admin.get('/api/admin/diagnostics'));
  assert.match(diagnostics.backup.lastError, /ENOTDIR|not a directory|EEXIST/i);
  assert.equal(diagnostics.backup.lastSuccessAt, new Date(start + day * 2).toISOString(), 'last success stays visible');
  assert.equal(diagnostics.backup.schedule.keep, 2);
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
