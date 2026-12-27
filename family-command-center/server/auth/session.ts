import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { all, get, run } from '../db.js';
import { newId, newToken } from '../lib/ids.js';
import { clearAttempts as forgetAttempts, isLimited, noteAttempt } from '../lib/rate-limit.js';
import { nowIso } from '../lib/time.js';

export const SESSION_COOKIE = 'fcc_session';

/** scrypt with a per-secret salt; the format records the algorithm for future upgrades. */
export function hashSecret(secret: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(secret.normalize('NFKC'), salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifySecret(secret: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  const [scheme, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
  try {
    const salt = Buffer.from(saltB64, 'base64');
    const expected = Buffer.from(hashB64, 'base64');
    const actual = scryptSync(secret.normalize('NFKC'), salt, expected.length);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface SessionRecord {
  id: string;
  profile_id: string;
  household_invite_id: string | null;
  token_hash: string;
  device: string;
  /** The screen a TV session belongs to; null on web sessions and before binding. */
  device_key: string | null;
  kind: string;
  tv_viewer_id: string | null;
  tv_viewer_mode: string;
  /** Fingerprint of the browser that locked this session into Kiosk Studio. */
  kiosk_fingerprint: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
}

export function createSession(
  profileId: string,
  device: string,
  kind: string,
  days = 30,
  invitationId: string | null = null,
  deviceKey: string | null = null,
  kioskFingerprint = '',
): string {
  const token = newToken();
  const now = new Date();
  const expires = new Date(now.getTime() + days * 86_400_000);
  run(
    `INSERT INTO sessions (id, token_hash, profile_id, device, device_key, kind, created_at, last_seen_at, expires_at, household_invite_id, kiosk_fingerprint)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newId('ses'),
    tokenHash(token),
    profileId,
    device,
    device === 'tv' ? deviceKey : null,
    kind,
    now.toISOString(),
    now.toISOString(),
    expires.toISOString(),
    invitationId,
    device === 'tv' ? '' : kioskFingerprint || '',
  );
  return token;
}

function invitationAdmissionActive(invitationId: string | null): boolean {
  if (!invitationId) return true;
  return Boolean(get(
    `SELECT 1 FROM household_invitations
      WHERE id = ? AND revoked_at IS NULL AND browser_expires_at > ?`,
    invitationId, nowIso(),
  ));
}

export function sessionForToken(token: string): SessionRecord | undefined {
  const row = get<SessionRecord>('SELECT * FROM sessions WHERE token_hash = ?', tokenHash(token));
  if (!row) return undefined;
  if (row.expires_at < nowIso() || !invitationAdmissionActive(row.household_invite_id)) {
    run('DELETE FROM sessions WHERE id = ?', row.id);
    return undefined;
  }
  return row;
}

export function touchSession(id: string): void {
  run('UPDATE sessions SET last_seen_at = ? WHERE id = ?', nowIso(), id);
}

/** Remember which browser locked this session, so a changed network does not unlock it. */
export function setSessionKioskFingerprint(id: string, fingerprint: string): void {
  run('UPDATE sessions SET kiosk_fingerprint = ? WHERE id = ?', fingerprint, id);
}

export function deleteSessionByToken(token: string): void {
  run('DELETE FROM sessions WHERE token_hash = ?', tokenHash(token));
}

export function deleteProfileSessions(profileId: string): void {
  run('DELETE FROM sessions WHERE profile_id = ?', profileId);
}

export function listSessions(): SessionRecord[] {
  return all<SessionRecord>('SELECT * FROM sessions ORDER BY last_seen_at DESC');
}

export function pruneSessions(): number {
  return run('DELETE FROM sessions WHERE expires_at < ?', nowIso()).changes;
}

export function sessionStillActive(id: string): boolean {
  const now = nowIso();
  return !!get(
    `SELECT 1 FROM sessions s
       JOIN profiles p ON p.id = s.profile_id
       LEFT JOIN household_invitations i ON i.id = s.household_invite_id
      WHERE s.id = ? AND s.expires_at > ? AND p.active = 1
        AND (s.household_invite_id IS NULL
          OR (i.revoked_at IS NULL AND i.browser_expires_at > ?))`,
    id, now, now,
  );
}

/**
 * Sign-in attempts: eight failed tries lock a key for five minutes.
 *
 * The count is kept in the database, so a restart or a second server process
 * does not hand an attacker a fresh allowance.
 */
const ATTEMPT_LIMIT = 8;
const ATTEMPT_WINDOW_MS = 5 * 60_000;
const attemptKey = (key: string) => `sign-in:${key}`;

export function noteFailedAttempt(key: string): void {
  // The count stops at the limit, so a locked key does not grow further.
  noteAttempt(attemptKey(key), ATTEMPT_LIMIT, ATTEMPT_WINDOW_MS);
}

export function isLockedOut(key: string): boolean {
  return isLimited(attemptKey(key), ATTEMPT_LIMIT);
}

export function clearAttempts(key: string): void {
  forgetAttempts(attemptKey(key));
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!key || key in out) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      // Ignore malformed cookie values.
    }
  }
  return out;
}

export function serializeCookie(
  name: string,
  value: string,
  options: { maxAgeSeconds?: number; secure?: boolean; path?: string } = {},
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${options.path ?? '/'}`, 'HttpOnly', 'SameSite=Lax'];
  if (options.maxAgeSeconds != null) parts.push(`Max-Age=${Math.floor(options.maxAgeSeconds)}`);
  if (options.secure) parts.push('Secure');
  return parts.join('; ');
}
