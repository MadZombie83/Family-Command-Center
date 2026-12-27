import { DatabaseSync } from 'node:sqlite';

/** Columns copied through the pre-30 reward request shape and its upgrade. */
const REWARD_REQUEST_COLUMNS =
  'id, household_id, profile_id, reward_id, title, description, cost, status, request_key, ' +
  'requested_at, reviewed_at, reviewed_by, version';

/** The reward_requests table as migrations 10–29 created it, before migration 30. */
export function legacyRewardRequestsTableSql(tableName = 'reward_requests'): string {
  return `
    CREATE TABLE ${tableName} (
      id TEXT PRIMARY KEY,
      household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
      profile_id TEXT NOT NULL REFERENCES profiles(id),
      reward_id TEXT NOT NULL REFERENCES chore_rewards(id),
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      cost INTEGER NOT NULL CHECK(cost > 0),
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'declined', 'cancelled')),
      request_key TEXT NOT NULL,
      requested_at TEXT NOT NULL,
      reviewed_at TEXT,
      reviewed_by TEXT REFERENCES profiles(id),
      version INTEGER NOT NULL DEFAULT 1,
      UNIQUE(household_id, profile_id, request_key)
    )
  `;
}

export function legacyRewardRequestsIndexSql(tableName = 'reward_requests'): string {
  return `CREATE INDEX reward_requests_profile_status ON ${tableName}(household_id, profile_id, status)`;
}

/**
 * Turn a current database into the real pre-30 shape: the old table with a
 * required reward_id and NO ACTION delete, migrations 30–34 forgotten, rows
 * kept. The later kiosk lock and photo-copy columns are removed and the Web
 * Push table is dropped so migrations 30–34 can run again on the next server
 * start.
 */
export function downgradeRewardRequestsToPre30(file: string): void {
  const db = new DatabaseSync(file);
  try {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      BEGIN;
      ${legacyRewardRequestsTableSql('reward_requests_legacy')};
      INSERT INTO reward_requests_legacy (${REWARD_REQUEST_COLUMNS})
      SELECT ${REWARD_REQUEST_COLUMNS} FROM reward_requests;
      DROP TABLE reward_requests;
      ALTER TABLE reward_requests_legacy RENAME TO reward_requests;
      ${legacyRewardRequestsIndexSql()};
      ALTER TABLE frame_tv_settings DROP COLUMN kiosk_locked;
      ALTER TABLE frame_tv_settings DROP COLUMN kiosk_fingerprint;
      ALTER TABLE sessions DROP COLUMN kiosk_fingerprint;
      DROP INDEX IF EXISTS frame_photos_album_hash;
      ALTER TABLE frame_photos DROP COLUMN content_hash;
      ALTER TABLE frame_photos DROP COLUMN thumbnail_file;
      ALTER TABLE frame_photos DROP COLUMN display_file;
      ALTER TABLE frame_photos DROP COLUMN thumbnail_bytes;
      ALTER TABLE frame_photos DROP COLUMN display_bytes;
      DROP TABLE IF EXISTS frame_storage_settings;
      DROP TABLE IF EXISTS push_subscriptions;
      DELETE FROM schema_migrations WHERE version IN (30, 31, 32, 33, 34);
      COMMIT;
      PRAGMA foreign_keys = ON;
    `);
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } finally {
    db.close();
  }
}

export interface RewardRequestState {
  version: number;
  rewardIdNotNull: boolean;
  rewardIdTable: string | null;
  rewardIdOnDelete: string | null;
  requests: {
    id: string;
    household_id: string;
    profile_id: string;
    reward_id: string | null;
    title: string;
    description: string;
    cost: number;
    status: string;
    request_key: string;
    requested_at: string;
    reviewed_at: string | null;
    reviewed_by: string | null;
    version: number;
  }[];
}

export function rewardRequestState(file: string): RewardRequestState {
  const db = new DatabaseSync(file);
  try {
    const version = (db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get() as { version: number }).version;
    const columns = db.prepare('PRAGMA table_info(reward_requests)').all() as { name: string; notnull: number }[];
    const rewardColumn = columns.find((column) => column.name === 'reward_id');
    const foreignKey = (db.prepare('PRAGMA foreign_key_list(reward_requests)').all() as {
      from: string;
      table: string;
      on_delete: string;
    }[]).find((key) => key.from === 'reward_id');
    const requests = (db.prepare(
      `SELECT ${REWARD_REQUEST_COLUMNS} FROM reward_requests ORDER BY id`,
    ).all() as unknown as RewardRequestState['requests']).map((row) => ({ ...row }));
    return {
      version,
      rewardIdNotNull: rewardColumn?.notnull === 1,
      rewardIdTable: foreignKey?.table ?? null,
      rewardIdOnDelete: foreignKey?.on_delete ?? null,
      requests,
    };
  } finally {
    db.close();
  }
}
