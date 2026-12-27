import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { all, get, run } from '../db.js';
import { ApiError } from '../lib/http.js';
import { newNumericCode, newToken } from '../lib/ids.js';
import { noteAttempt } from '../lib/rate-limit.js';
import { nowIso } from '../lib/time.js';
import { createSession, serializeCookie, SESSION_COOKIE } from '../auth/session.js';
import { assertSameOrigin, isHttpsRequest, requireAuth } from '../auth/guards.js';
import { requestBoundary } from '../auth/request-boundary.js';
import { tvDeviceKeyFromRequest } from '../auth/tv-interaction.js';
import { getHouseholdRow } from '../services/household.js';

/**
 * Pairing a television without typing on a remote.
 *
 * The TV asks the server for a short code and shows it. A parent types that
 * code on their phone, which authorises the waiting TV; the TV then trades its
 * private token for a session cookie. Codes are ten minutes old at most, single
 * use, and stored with only their token hash on disk.
 */

const CODE_TTL_MS = 10 * 60_000;
const START_WINDOW_MS = 10 * 60_000;
const START_LIMIT = 12;
const MAX_APPROVAL_ATTEMPTS = 8;

const hash = (value: string) => createHash('sha256').update(value).digest('hex');

/**
 * Count one start request and say whether it is over the limit.
 *
 * The count is kept in the database, so a restart or a second server process
 * does not clear it, and the counter is separate from the phone pairing one.
 */
function startLimited(key: string): boolean {
  return !noteAttempt(`tv-pair:${key}`, START_LIMIT, START_WINDOW_MS);
}

interface PairingRow {
  code: string;
  token_hash: string;
  profile_id: string | null;
  status: 'pending' | 'approved' | 'redeemed';
  attempts: number;
  created_at: string;
  expires_at: string;
  approved_at: string | null;
}

export default async function pairingRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  /** The television calls this; no session required. */
  app.post('/api/pair/start', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const key = requestBoundary(request).clientIp || 'unknown';
    if (startLimited(key)) {
      throw new ApiError(429, 'too_many_requests', 'Too many pairing attempts. Wait a few minutes.');
    }

    run("DELETE FROM pairing_codes WHERE expires_at < ?", new Date(Date.now() - 3_600_000).toISOString());

    let code = newNumericCode(6);
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const taken = get<{ code: string }>('SELECT code FROM pairing_codes WHERE code = ?', code);
      if (!taken) break;
      code = newNumericCode(6);
    }

    const token = newToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + CODE_TTL_MS).toISOString();
    run(
      `INSERT INTO pairing_codes (code, token_hash, profile_id, status, attempts, created_at, expires_at)
       VALUES (?, ?, NULL, 'pending', 0, ?, ?)`,
      code,
      hash(token),
      now.toISOString(),
      expiresAt,
    );

    const household = getHouseholdRow();
    return {
      code,
      token,
      expiresAt,
      householdName: household?.name ?? 'Family household',
    };
  });

  /**
   * The television polls this with the private token from /start. POST (not GET)
   * so the token never lands in a request log or browser history.
   */
  app.post('/api/pair/status', async (request) => {
    const query = z.object({ token: z.string().min(20).max(200) }).parse(request.body);
    const row = get<PairingRow>('SELECT * FROM pairing_codes WHERE token_hash = ?', hash(query.token));
    if (!row) throw new ApiError(404, 'pairing_not_found', 'This pairing request is no longer valid');
    if (row.status === 'redeemed') return { status: 'redeemed' as const };
    if (row.expires_at < nowIso()) return { status: 'expired' as const };
    if (row.status === 'approved') {
      const profile = row.profile_id
        ? get<{ display_name: string }>('SELECT display_name FROM profiles WHERE id = ?', row.profile_id)
        : null;
      return { status: 'approved' as const, profileName: profile?.display_name ?? null, expiresAt: row.expires_at };
    }
    return { status: 'pending' as const, expiresAt: row.expires_at, attemptsLeft: Math.max(0, MAX_APPROVAL_ATTEMPTS - row.attempts) };
  });

  /** A parent approves the code from a phone or computer. */
  app.post('/api/pair/approve', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    if (ctx.profile.role !== 'admin' && ctx.profile.role !== 'parent') {
      throw new ApiError(403, 'forbidden', 'Only a parent can pair a television');
    }
    const body = z.object({ code: z.string().regex(/^\d{6}$/) }).parse(request.body);

    const row = get<PairingRow>('SELECT * FROM pairing_codes WHERE code = ?', body.code);
    if (!row) throw new ApiError(404, 'pairing_not_found', 'That code does not match a waiting television');
    if (row.expires_at < nowIso()) throw new ApiError(410, 'pairing_expired', 'That code has expired — start again on the TV');
    if (row.status !== 'pending') throw new ApiError(409, 'pairing_used', 'That code has already been used');
    if (row.attempts >= MAX_APPROVAL_ATTEMPTS) {
      throw new ApiError(429, 'too_many_requests', 'Too many tries for that code. Start again on the TV.');
    }

    run(
      "UPDATE pairing_codes SET status = 'approved', profile_id = ?, approved_at = ? WHERE code = ?",
      ctx.profile.id,
      nowIso(),
      body.code,
    );

    return { ok: true, profileName: ctx.profile.displayName, device: 'television' };
  });

  /** The television trades its token for a session cookie once approved. */
  app.post('/api/pair/redeem', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const body = z.object({ token: z.string().min(20).max(200) }).parse(request.body);
    const row = get<PairingRow>('SELECT * FROM pairing_codes WHERE token_hash = ?', hash(body.token));
    if (!row) throw new ApiError(404, 'pairing_not_found', 'This pairing request is no longer valid');
    if (row.status === 'redeemed') throw new ApiError(409, 'pairing_used', 'This television is already paired');
    if (row.expires_at < nowIso()) throw new ApiError(410, 'pairing_expired', 'Pairing took too long — start again on the TV');
    if (row.status !== 'approved' || !row.profile_id) {
      throw new ApiError(409, 'pairing_pending', 'Nobody has approved this television yet');
    }

    const profile = get<{ id: string; active: number }>(
      'SELECT id, active FROM profiles WHERE id = ?',
      row.profile_id,
    );
    if (!profile || profile.active === 0) {
      throw new ApiError(403, 'forbidden', 'That profile is no longer active');
    }

    const sessionToken = createSession(
      profile.id,
      'tv',
      'tv',
      config.sessionDays,
      null,
      tvDeviceKeyFromRequest(request),
    );
    run("UPDATE pairing_codes SET status = 'redeemed' WHERE code = ?", row.code);

    reply.header(
      'Set-Cookie',
      serializeCookie(SESSION_COOKIE, sessionToken, {
        maxAgeSeconds: config.sessionDays * 86_400,
        secure: isHttpsRequest(request),
      }),
    );
    return { ok: true };
  });

  /** Sessions, so a household can see and revoke the screens that are signed in. */
  app.get('/api/devices', async (request) => {
    const ctx = requireAuth(request);
    const isAdmin = ctx.profile.role === 'admin';
    const rows = all<{
      id: string;
      profile_id: string;
      device: string;
      device_key: string | null;
      kind: string;
      created_at: string;
      last_seen_at: string;
      expires_at: string;
      display_name: string;
      avatar: string;
      has_screen: number;
    }>(
      `SELECT s.id, s.profile_id, s.device, s.device_key, s.kind, s.created_at, s.last_seen_at, s.expires_at,
              p.display_name, p.avatar,
              CASE WHEN f.device_key IS NULL THEN 0 ELSE 1 END AS has_screen
         FROM sessions s
         JOIN profiles p ON p.id = s.profile_id
         LEFT JOIN frame_tv_settings f
           ON f.household_id = p.household_id AND f.device_key = s.device_key
          AND s.device = 'tv' AND f.kiosk_locked = 1
        WHERE s.expires_at > ?
          ${isAdmin ? '' : 'AND s.profile_id = ?'}
        ORDER BY s.last_seen_at DESC`,
      ...(isAdmin ? [nowIso()] : [nowIso(), ctx.profile.id]),
    );

    return {
      current: ctx.sessionId,
      devices: rows.map((row) => ({
        id: row.id,
        profileId: row.profile_id,
        profileName: row.display_name,
        avatar: row.avatar,
        device: row.device,
        deviceKey: row.has_screen ? row.device_key : null,
        kind: row.kind,
        createdAt: row.created_at,
        lastSeenAt: row.last_seen_at,
        expiresAt: row.expires_at,
        current: row.id === ctx.sessionId,
      })),
    };
  });

  app.delete('/api/devices/:id', async (request) => {
    const ctx = requireAuth(request);
    const params = z.object({ id: z.string().min(3).max(80) }).parse(request.params);
    const row = get<{ id: string; profile_id: string }>('SELECT id, profile_id FROM sessions WHERE id = ?', params.id);
    if (!row) throw new ApiError(404, 'not_found', 'That device is not signed in');
    if (ctx.profile.role !== 'admin' && row.profile_id !== ctx.profile.id) {
      throw new ApiError(403, 'forbidden', 'Only an administrator can sign out another person’s device');
    }
    run('DELETE FROM sessions WHERE id = ?', row.id);
    return { ok: true };
  });
}
