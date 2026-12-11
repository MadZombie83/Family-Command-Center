import { get, run } from '../db.js';

/**
 * A small stored counter for every limit in the server.
 *
 * The counts live in the `rate_limits` table, not in memory, so every server
 * process on the same database file sees the same total and a restart does not
 * hand out a fresh allowance. A window starts on the first attempt for a key.
 */

/** The live window for a key, or null when it has none or it has run out. */
function live(key: string): { count: number } | null {
  const row = get<{ count: number; reset_at: number }>('SELECT count, reset_at FROM rate_limits WHERE key = ?', key);
  return row && row.reset_at > Date.now() ? row : null;
}

/**
 * Count one attempt and say whether it may go ahead.
 *
 * Returns false when the key has used its limit, and a refused attempt is not
 * counted, so its window still ends on time. The caller refuses the request.
 */
export function noteAttempt(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const window = live(key);
  if (window) {
    if (window.count >= limit) return false;
    run('UPDATE rate_limits SET count = count + 1 WHERE key = ?', key);
    return true;
  }
  // A new window: clear the ones that have run out, so the table stays small.
  run('DELETE FROM rate_limits WHERE reset_at <= ?', now);
  run('INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?)', key, now + windowMs);
  return true;
}

/** True when the key has used its whole allowance in the current window. */
export function isLimited(key: string, limit: number): boolean {
  return (live(key)?.count ?? 0) >= limit;
}

/** Forget a key, for example after a correct secret. */
export function clearAttempts(key: string): void {
  run('DELETE FROM rate_limits WHERE key = ?', key);
}
