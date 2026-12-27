#!/usr/bin/env node
/**
 * Creates a consistent snapshot of the household database.
 *
 *   npm run backup                  # into data/backups
 *   npm run backup -- --out dir     # somewhere else
 *   npm run backup -- --keep 30     # prune older snapshots (default 14)
 *
 * SQLite's VACUUM INTO writes a complete, defragmented copy even while the
 * server is running, so a backup never needs downtime and never captures a
 * half-written file.
 */
import { chmodSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { formatBytes, loadConfig, stamp } from './lib/config.mjs';

if (process.platform !== 'win32') process.umask(0o077);

const config = loadConfig();
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const outDir = path.resolve(flag('out', config.backupDir));
const keep = Number(flag('keep', '14'));

if (!Number.isFinite(keep) || keep < 1) {
  console.error('--keep must be a positive number');
  process.exit(1);
}

mkdirSync(outDir, { recursive: true, mode: 0o700 });
if (process.platform !== 'win32') {
  try {
    chmodSync(outDir, 0o700);
  } catch {
    /* keep the existing folder mode if another account owns it */
  }
}
const target = path.join(outDir, `family-command-center-${stamp()}.db`);

// VACUUM INTO refuses to overwrite, and the timestamp makes collisions unlikely.
const db = new DatabaseSync(config.databasePath, { readOnly: true });
try {
  const escaped = target.replaceAll("'", "''");
  db.exec(`VACUUM INTO '${escaped}'`);
} finally {
  db.close();
}
// Never leave the push private key in a snapshot, even when backing up an
// older database before the server has migrated it to data/push-vapid.json.
try {
  const snapshot = new DatabaseSync(target);
  try {
    snapshot.prepare("DELETE FROM meta WHERE key = 'push_vapid_keys'").run();
  } finally {
    snapshot.close();
  }
} catch {
  /* an unusual database without the meta table has no key row */
}
if (process.platform !== 'win32') {
  try {
    chmodSync(target, 0o600);
  } catch {
    /* Windows does not use POSIX modes */
  }
}

const size = statSync(target).size;
console.log(`Backup written: ${target} (${formatBytes(size)})`);

const snapshots = readdirSync(outDir)
  .filter((name) => /^family-command-center-.*\.db$/.test(name))
  .map((name) => ({ name, time: statSync(path.join(outDir, name)).mtimeMs }))
  .sort((a, b) => b.time - a.time);

for (const old of snapshots.slice(keep)) {
  unlinkSync(path.join(outDir, old.name));
  console.log(`Pruned old backup: ${old.name}`);
}

console.log(`${Math.min(snapshots.length, keep)} snapshot(s) kept in ${outDir}`);
