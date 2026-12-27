#!/usr/bin/env node
/**
 * Restores a backup into the household database.
 *
 *   npm run restore -- data/backups/family-command-center-20260101-120000.db
 *   npm run restore -- latest            # newest snapshot in the backup folder
 *   npm run restore -- latest --force    # skip the "is the server running?" check
 *
 * The current database is kept as <name>.pre-restore-<stamp>.db, so a restore
 * is itself reversible. Stop the server first: SQLite allows only one writer.
 */
import { chmodSync, copyFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { formatBytes, loadConfig, stamp } from './lib/config.mjs';

const REQUIRED_TABLES = ['household', 'profiles', 'sessions', 'events', 'chores', 'chore_assignments', 'grocery_lists', 'bills'];
const REQUIRED_COLUMNS = {
  household: ['id', 'name', 'timezone', 'settings'],
  profiles: ['id', 'display_name', 'role', 'password_hash', 'pin_hash'],
  chore_assignments: ['id', 'chore_id', 'profile_id', 'due_at', 'occurrence_key', 'status'],
  events: ['id', 'title', 'starts_at', 'ends_at', 'recurrence'],
};

if (process.platform !== 'win32') process.umask(0o077);

const config = loadConfig();
const args = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const force = process.argv.includes('--force');

function resolveSource(input) {
  if (input && input !== 'latest') return path.resolve(input);
  if (!existsSync(config.backupDir)) {
    console.error(`No backup folder at ${config.backupDir}`);
    process.exit(1);
  }
  const newest = readdirSync(config.backupDir)
    .filter((name) => /^family-command-center-.*\.db$/.test(name))
    .map((name) => ({ path: path.join(config.backupDir, name), time: statSync(path.join(config.backupDir, name)).mtimeMs }))
    .sort((a, b) => b.time - a.time)[0];
  if (!newest) {
    console.error(`No backups found in ${config.backupDir}`);
    process.exit(1);
  }
  return newest.path;
}

function verify(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get();
    const result = Object.values(integrity ?? {})[0];
    if (result !== 'ok') throw new Error(`integrity_check returned: ${result}`);

    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name));
    for (const table of REQUIRED_TABLES) {
      if (!tables.has(table)) throw new Error(`backup is missing the "${table}" table`);
    }
    for (const [table, columns] of Object.entries(REQUIRED_COLUMNS)) {
      const actual = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name));
      for (const column of columns) {
        if (!actual.has(column)) throw new Error(`backup table "${table}" is missing "${column}"`);
      }
    }

    const counts = {
      profiles: db.prepare('SELECT COUNT(*) AS n FROM profiles').get().n,
      events: db.prepare('SELECT COUNT(*) AS n FROM events').get().n,
      chores: db.prepare('SELECT COUNT(*) AS n FROM chores').get().n,
    };
    return counts;
  } finally {
    db.close();
  }
}

async function serverRunning() {
  try {
    const response = await fetch(`http://127.0.0.1:${config.port}/api/health`, {
      signal: AbortSignal.timeout(1200),
    });
    return response.ok;
  } catch {
    return false;
  }
}

const source = resolveSource(args[0]);
if (!existsSync(source)) {
  console.error(`Backup not found: ${source}`);
  process.exit(1);
}

const counts = verify(source);
console.log(`Verified backup: ${source} (${formatBytes(statSync(source).size)})`);
console.log(`  profiles ${counts.profiles} · events ${counts.events} · chores ${counts.chores}`);

if (!force && (await serverRunning())) {
  console.error(
    `\nThe household server appears to be running on port ${config.port}.\n` +
      'Stop it first (Ctrl+C, or: systemctl --user stop family-command-center), then run this again.\n' +
      'Use --force only when you are certain nothing is writing to the database.',
  );
  process.exit(1);
}

if (existsSync(config.databasePath)) {
  const safety = `${config.databasePath}.pre-restore-${stamp()}.db`;
  copyFileSync(config.databasePath, safety);
  if (process.platform !== 'win32') {
    try {
      chmodSync(safety, 0o600);
    } catch {
      /* Windows does not use POSIX modes */
    }
  }
  console.log(`Current database saved as ${safety}`);
}

copyFileSync(source, config.databasePath);
if (process.platform !== 'win32') {
  try {
    chmodSync(config.databasePath, 0o600);
  } catch {
    /* Windows does not use POSIX modes */
  }
}
console.log(`Restored into ${config.databasePath}`);
console.log('Start the server again with: npm start');
