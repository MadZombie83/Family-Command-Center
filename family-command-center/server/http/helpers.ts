import { get, run } from '../db.js';
import { bumpRev } from '../services/household.js';
import { broadcast, type Scope } from '../realtime/hub.js';
import { nowIso } from '../lib/time.js';

/** Persist the mutation, advance the household revision, and tell every screen. */
export function commit(scopes: Scope[], actorId?: string): number {
  const rev = bumpRev();
  broadcast({ scopes, rev, actorId });
  return rev;
}

export interface IdempotencyHit {
  status: number;
  payload: string;
}

export function idempotencyLookup(key: string): IdempotencyHit | undefined {
  const row = get<{ status: number; response: string }>(
    'SELECT status, response FROM idempotency WHERE key = ?',
    key,
  );
  return row ? { status: row.status, payload: row.response } : undefined;
}

export function idempotencyStore(key: string, profileId: string, status: number, payload: string): void {
  run(
    'INSERT OR REPLACE INTO idempotency (key, profile_id, status, response, created_at) VALUES (?, ?, ?, ?, ?)',
    key,
    profileId,
    status,
    payload,
    nowIso(),
  );
  // Keep the table small; keys are only useful for short retry windows.
  run('DELETE FROM idempotency WHERE created_at < ?', new Date(Date.now() - 7 * 86_400_000).toISOString());
}

const REPLAYABLE_PATHS = [
  /^\/api\/groceries\/items$/,
  /^\/api\/groceries\/items\/[A-Za-z0-9_-]+(?:\/toggle)?$/,
  /^\/api\/assignments\/[A-Za-z0-9_-]+\/status$/,
  /^\/api\/meals\/[A-Za-z0-9_-]+\/shopping$/,
];

export function isReplayablePath(path: string): boolean {
  return REPLAYABLE_PATHS.some((pattern) => pattern.test(path));
}
