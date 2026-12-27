import { chmodSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AppConfig } from '../config.js';
import { exec, get, run } from '../db.js';
import { newId } from '../lib/ids.js';
import { nowIso } from '../lib/time.js';
import { DEFAULT_BACKUP_SCHEDULE, normalizeBackupSchedule, type BackupSchedule, type BackupStatusView } from '../../shared/backup.js';
import { getSettings, householdExists } from './household.js';

const STATUS_KEY = 'backup_status';
const VAPID_META_KEY = 'push_vapid_keys';
const BACKUP_FILE = /^family-command-center-.*\.db$/;

interface StoredBackupStatus extends BackupStatusView {
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastScheduledAt: string | null;
  lastSource: 'manual' | 'scheduled' | null;
  lastError: string | null;
}

function emptyStatus(): StoredBackupStatus {
  return { lastAttemptAt: null, lastSuccessAt: null, lastScheduledAt: null, lastSource: null, lastError: null };
}

export function readBackupStatus(): StoredBackupStatus {
  const row = get<{ value: string }>('SELECT value FROM meta WHERE key = ?', STATUS_KEY);
  if (!row) return emptyStatus();
  try {
    const parsed = JSON.parse(row.value) as Partial<StoredBackupStatus>;
    return {
      lastAttemptAt: typeof parsed.lastAttemptAt === 'string' ? parsed.lastAttemptAt : null,
      lastSuccessAt: typeof parsed.lastSuccessAt === 'string' ? parsed.lastSuccessAt : null,
      lastScheduledAt: typeof parsed.lastScheduledAt === 'string' ? parsed.lastScheduledAt : null,
      lastSource: parsed.lastSource === 'manual' || parsed.lastSource === 'scheduled' ? parsed.lastSource : null,
      lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
    };
  } catch {
    return emptyStatus();
  }
}

function writeBackupStatus(status: StoredBackupStatus): void {
  run(
    `INSERT INTO meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    STATUS_KEY,
    JSON.stringify(status),
  );
}

/**
 * A snapshot must never carry the push private key. New installations keep the
 * key outside SQLite in data/push-vapid.json; this also strips a legacy key row
 * from any snapshot made from an older database.
 */
export function stripSecretsFromSnapshot(file: string): void {
  const snapshot = new DatabaseSync(file);
  try {
    snapshot.prepare('DELETE FROM meta WHERE key = ?').run(VAPID_META_KEY);
  } catch {
    /* an older or unusual snapshot without the meta table has no key row */
  } finally {
    snapshot.close();
  }
}

export function createBackupFile(
  config: AppConfig,
  options: { source: 'manual' | 'scheduled'; now?: number } = { source: 'manual' },
): { path: string; filename: string; bytes: number; now: number } {
  const now = options.now ?? Date.now();
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
  mkdirSync(config.backupDir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    try {
      chmodSync(config.backupDir, 0o700);
    } catch {
      /* keep the existing folder mode if another account owns it */
    }
  }
  const filename = `family-command-center-${stamp}-${newId('bkp')}.db`;
  const target = path.join(config.backupDir, filename);
  const escaped = target.replace(/'/g, "''");
  // VACUUM INTO writes a consistent snapshot file; it must not run inside a transaction.
  exec(`VACUUM INTO '${escaped}'`);
  stripSecretsFromSnapshot(target);
  try {
    chmodSync(target, 0o600);
  } catch {
    /* Windows does not use POSIX modes */
  }
  return { path: target, filename, bytes: statSync(target).size, now };
}

export function pruneBackups(config: AppConfig, keep: number): string[] {
  let entries: string[] = [];
  try {
    entries = readdirSync(config.backupDir);
  } catch {
    return [];
  }
  const snapshots = entries
    .filter((name) => BACKUP_FILE.test(name))
    .map((name) => ({ name, time: statSync(path.join(config.backupDir, name)).mtimeMs }))
    .sort((a, b) => b.time - a.time);
  const removed: string[] = [];
  for (const old of snapshots.slice(Math.max(1, keep))) {
    try {
      unlinkSync(path.join(config.backupDir, old.name));
      removed.push(old.name);
    } catch {
      /* a locked file stays for the next run */
    }
  }
  return removed;
}

export function recordManualBackupSuccess(now = Date.now()): StoredBackupStatus {
  const at = new Date(now).toISOString();
  const next: StoredBackupStatus = {
    ...readBackupStatus(),
    lastAttemptAt: at,
    lastSuccessAt: at,
    lastSource: 'manual',
    lastError: null,
  };
  writeBackupStatus(next);
  return next;
}

export function recordBackupFailure(source: 'manual' | 'scheduled', message: string, now = Date.now()): StoredBackupStatus {
  const at = new Date(now).toISOString();
  const next: StoredBackupStatus = {
    ...readBackupStatus(),
    lastAttemptAt: at,
    lastSource: source,
    lastError: message || 'Backup failed.',
  };
  writeBackupStatus(next);
  return next;
}

export function backupDiagnostics(config: AppConfig): {
  schedule: BackupSchedule;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastScheduledAt: string | null;
  lastSource: 'manual' | 'scheduled' | null;
  lastError: string | null;
  fileCount: number;
} {
  let schedule = { ...DEFAULT_BACKUP_SCHEDULE };
  try {
    schedule = normalizeBackupSchedule(getSettings().backupSchedule);
  } catch {
    /* no household yet */
  }
  let fileCount = 0;
  try {
    fileCount = readdirSync(config.backupDir).filter((name) => BACKUP_FILE.test(name)).length;
  } catch {
    /* backup folder not created yet */
  }
  return { schedule, ...readBackupStatus(), fileCount };
}

/** Run one automatic-backup check. Safe to call every minute. */
export function runScheduledBackup(
  config: AppConfig,
  options: { now?: number; force?: boolean } = {},
): {
  ran: boolean;
  reason?: 'no-household' | 'disabled' | 'not-due' | 'retry-wait' | 'failed';
  filename?: string;
  removed?: string[];
  error?: string;
} {
  if (!householdExists()) return { ran: false, reason: 'no-household' };
  const settings = getSettings();
  const schedule = normalizeBackupSchedule(settings.backupSchedule);
  const now = options.now ?? Date.now();
  if (!schedule.enabled && !options.force) return { ran: false, reason: 'disabled' };

  const status = readBackupStatus();
  const intervalMs = schedule.intervalDays * 86_400_000;
  if (!options.force && status.lastScheduledAt) {
    const last = Date.parse(status.lastScheduledAt);
    if (Number.isFinite(last) && now - last < intervalMs) return { ran: false, reason: 'not-due' };
  }
  // A failed attempt waits up to an hour before retrying, so a full disk does
  // not write an error on every one-minute tick.
  if (!options.force && status.lastError && status.lastAttemptAt) {
    const lastAttempt = Date.parse(status.lastAttemptAt);
    if (Number.isFinite(lastAttempt) && now - lastAttempt < Math.min(3_600_000, intervalMs)) {
      return { ran: false, reason: 'retry-wait' };
    }
  }

  try {
    const file = createBackupFile(config, { source: 'scheduled', now });
    const removed = pruneBackups(config, schedule.keep);
    const at = new Date(now).toISOString();
    writeBackupStatus({
      ...status,
      lastAttemptAt: at,
      lastSuccessAt: at,
      lastScheduledAt: at,
      lastSource: 'scheduled',
      lastError: null,
    });
    return { ran: true, filename: file.filename, removed };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Backup failed.';
    recordBackupFailure('scheduled', message, now);
    return { ran: false, reason: 'failed', error: message };
  }
}

/** Check once a minute while the server runs; a due backup runs immediately. */
export function startBackupScheduler(
  config: AppConfig,
  log: { info: (obj: unknown, msg?: string) => void; warn: (obj: unknown, msg?: string) => void },
): () => void {
  const tick = () => {
    try {
      const result = runScheduledBackup(config);
      if (result.ran && result.filename) log.info({ file: result.filename }, 'scheduled backup written');
      if (result.reason === 'failed') log.warn({ err: result.error }, 'scheduled backup failed');
    } catch (err) {
      log.warn({ err }, 'backup scheduler failed');
    }
  };
  tick();
  const timer = setInterval(tick, 60_000);
  timer.unref?.();
  return () => clearInterval(timer);
}
