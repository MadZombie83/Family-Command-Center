/** Scheduled backup settings shared by the server and Settings UI. */
export interface BackupSchedule {
  enabled: boolean;
  /** Days between automatic snapshots. */
  intervalDays: number;
  /** Number of newest snapshots kept in the backup folder. */
  keep: number;
}

export const DEFAULT_BACKUP_SCHEDULE: BackupSchedule = {
  enabled: true,
  intervalDays: 1,
  keep: 14,
};

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

export function normalizeBackupSchedule(value: Partial<BackupSchedule> | null | undefined): BackupSchedule {
  return {
    enabled: typeof value?.enabled === 'boolean' ? value.enabled : DEFAULT_BACKUP_SCHEDULE.enabled,
    intervalDays: clampInt(value?.intervalDays, DEFAULT_BACKUP_SCHEDULE.intervalDays, 1, 30),
    keep: clampInt(value?.keep, DEFAULT_BACKUP_SCHEDULE.keep, 1, 90),
  };
}

export interface BackupStatusView {
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastScheduledAt: string | null;
  lastSource: 'manual' | 'scheduled' | null;
  lastError: string | null;
}
