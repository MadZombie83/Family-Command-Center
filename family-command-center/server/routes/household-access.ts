import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { all, get, run, tx } from '../db.js';
import { ApiError } from '../lib/http.js';
import { newId, newToken } from '../lib/ids.js';
import { nowIso } from '../lib/time.js';
import { isPublicRequest, requireAuth, requirePermission } from '../auth/guards.js';
import { invitationOrigin, requestBoundary, requireLocalSetup } from '../auth/request-boundary.js';
import { isLockedOut, noteFailedAttempt, parseCookies, serializeCookie, tokenHash } from '../auth/session.js';

const COOKIE = '__Host-fcc_admission';
const LINK_MINUTES = 15;
const BROWSER_DAYS = 30;
export const INVITATION_REQUIRED = 'Use the private link from your household administrator.';

const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export function transitionSignIn(): boolean {
  return get<{ value: string }>("SELECT value FROM meta WHERE key = 'public_access_mode'")?.value === 'transition';
}

export function browserAdmission(request: FastifyRequest): string | null {
  const secret = parseCookies(request.headers.cookie)[COOKIE];
  if (!tokenSchema.safeParse(secret).success) return null;
  return get<{ id: string }>(
    'SELECT id FROM household_invitations WHERE browser_hash = ? AND browser_expires_at > ? AND revoked_at IS NULL',
    tokenHash(secret), nowIso(),
  )?.id ?? null;
}

function requireLocalAdmin(request: FastifyRequest): void {
  requireLocalSetup(request);
  const ctx = requireAuth(request);
  requirePermission(ctx, 'manage_household');
  if (ctx.profile.role !== 'admin' || ctx.device === 'tv') throw ApiError.forbidden();
}

export default async function householdAccessRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  const origin = invitationOrigin(config);
  app.get('/api/household-access', async (request) => {
    requireLocalAdmin(request);
    const invitations = all<{
      id: string; label: string; createdAt: string; expiresAt: string;
      redeemedAt: string | null; browserExpiresAt: string | null; revokedAt: string | null;
    }>(`SELECT id, label, created_at AS createdAt, expires_at AS expiresAt, redeemed_at AS redeemedAt,
               browser_expires_at AS browserExpiresAt, revoked_at AS revokedAt
          FROM household_invitations ORDER BY created_at DESC`);
    return { origin, transition: transitionSignIn(), linkMinutes: LINK_MINUTES, browserDays: BROWSER_DAYS, invitations };
  });

  app.patch('/api/household-access', async (request) => {
    requireLocalAdmin(request);
    const { transition } = z.object({ transition: z.boolean() }).parse(request.body);
    run(`INSERT INTO meta (key, value) VALUES ('public_access_mode', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`, transition ? 'transition' : 'invitation');
    return { transition };
  });

  app.post('/api/household-access/invitations', async (request, reply) => {
    requireLocalAdmin(request);
    if (!origin) throw ApiError.badRequest('Set up public HTTPS in Server setup first.');
    const { label } = z.object({ label: z.string().trim().min(1).max(80) }).parse(request.body);
    const id = newId('hin');
    const secret = newToken();
    const expiresAt = new Date(Date.now() + LINK_MINUTES * 60_000).toISOString();
    run('INSERT INTO household_invitations (id, label, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
      id, label, tokenHash(secret), nowIso(), expiresAt);
    return reply.code(201).send({ id, url: `${origin}/household-invite#${secret}`, expiresAt });
  });

  app.delete('/api/household-access/invitations/:id', async (request, reply) => {
    requireLocalAdmin(request);
    const { id } = z.object({ id: z.string().max(40) }).parse(request.params);
    tx(() => {
      run('UPDATE household_invitations SET revoked_at = ?, browser_hash = NULL WHERE id = ? AND revoked_at IS NULL',
        nowIso(), id);
      run('DELETE FROM sessions WHERE household_invite_id = ?', id);
    });
    return reply.code(204).send();
  });

  app.post('/api/household-access/redeem', { bodyLimit: 1024 }, async (request, reply) => {
    const boundary = requestBoundary(request);
    if (!isPublicRequest(request) || boundary.origin !== origin || request.headers.origin !== origin) {
      throw ApiError.forbidden(INVITATION_REQUIRED);
    }
    const key = `admission:${boundary.clientIp}`;
    if (isLockedOut(key)) throw ApiError.tooMany();
    const parsed = z.object({ token: tokenSchema }).safeParse(request.body);
    const invalid = () => {
      noteFailedAttempt(key);
      throw new ApiError(410, 'invitation_unavailable', 'This link is unavailable. Ask your household administrator for a new link.');
    };
    if (!parsed.success) return invalid();
    const browserSecret = newToken();
    const now = nowIso();
    const expires = new Date(Date.now() + BROWSER_DAYS * 86_400_000).toISOString();
    const redeemed = run(
      `UPDATE household_invitations SET redeemed_at = ?, browser_hash = ?, browser_expires_at = ?
        WHERE token_hash = ? AND expires_at > ? AND redeemed_at IS NULL AND revoked_at IS NULL`,
      now, tokenHash(browserSecret), expires, tokenHash(parsed.data.token), now,
    );
    if (!redeemed.changes) return invalid();
    reply.header('Set-Cookie', serializeCookie(COOKIE, browserSecret, {
      maxAgeSeconds: BROWSER_DAYS * 86_400, secure: true,
    }));
    return reply.code(204).send();
  });
}
