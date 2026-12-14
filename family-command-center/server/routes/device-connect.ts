import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import qrcode from 'qrcode-generator';
import type { AppConfig } from '../config.js';
import { get, run, tx } from '../db.js';
import { requireAuth } from '../auth/guards.js';
import { requestBoundary } from '../auth/request-boundary.js';
import { createSession, serializeCookie, SESSION_COOKIE, sessionStillActive, tokenHash } from '../auth/session.js';
import { newId, newToken, newNumericCode } from '../lib/ids.js';
import { ApiError } from '../lib/http.js';
import { nowIso } from '../lib/time.js';
import { qrPngDataUrl } from '../lib/qr-png.js';
import { noteAttempt } from '../lib/rate-limit.js';
import { tvDeviceKeyFromRequest } from '../auth/tv-interaction.js';

const tokenSchema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict();
interface Connection {
  id: string; token_hash: string; approval_hash: string; display_code: string;
  status: 'pending' | 'approved' | 'redeemed'; profile_id: string | null;
  approver_session_id: string | null; household_invite_id: string | null; expires_at: string;
}
function sameOrigin(request: FastifyRequest) {
  const boundary = requestBoundary(request);
  if (request.headers.origin !== boundary.origin) throw ApiError.forbidden('Open this connection on the household server.');
  return boundary;
}
function connection(token: string, column: 'token_hash' | 'approval_hash') {
  const row = get<Connection>(`SELECT * FROM device_connections WHERE ${column} = ?`, tokenHash(token));
  if (!row || row.expires_at <= nowIso() || row.status === 'redeemed') {
    throw new ApiError(410, 'connection_expired', 'This connection expired or was already used. Show a new QR code on the TV.');
  }
  return row;
}
function approver(request: FastifyRequest) {
  sameOrigin(request);
  const ctx = requireAuth(request);
  if (ctx.device === 'tv' || !['admin', 'parent'].includes(ctx.profile.role)) {
    throw ApiError.forbidden('A signed-in parent must approve this television from a phone or computer.');
  }
  return ctx;
}

export default async function deviceConnectRoutes(app: FastifyInstance, config: AppConfig) {
  app.post('/api/device-connect/start', { bodyLimit: 512 }, async (request) => {
    const boundary = sameOrigin(request);
    const now = Date.now();
    // The count is stored, so a restart or a second server process still counts.
    if (!noteAttempt(`qr-start:${boundary.clientIp}`, 12, 10 * 60_000)) {
      throw ApiError.tooMany('Wait a few minutes before showing another QR code.');
    }
    run('DELETE FROM device_connections WHERE expires_at <= ?', nowIso());
    if (get<{ count: number }>('SELECT COUNT(*) count FROM device_connections')!.count >= 1000) throw ApiError.tooMany();
    const token = newToken(), approval = newToken();
    const expiresAt = new Date(now + 10 * 60_000).toISOString();
    const displayCode = newNumericCode(6);
    run(`INSERT INTO device_connections (id,token_hash,approval_hash,display_code,status,created_at,expires_at)
      VALUES (?,?,?,?,'pending',?,?)`, newId('dc'), tokenHash(token), tokenHash(approval), displayCode, nowIso(), expiresAt);
    const approvalUrl = `${boundary.origin}/device-approve#${approval}`;
    const qr = qrcode(0, 'M'); qr.addData(approvalUrl); qr.make();
    return { token, approvalUrl, qr: qr.createDataURL(6, 24), qrPng: qrPngDataUrl(qr), displayCode, expiresAt };
  });

  app.post('/api/device-connect/status', { bodyLimit: 512 }, async (request) => {
    sameOrigin(request);
    const { token } = tokenSchema.parse(request.body);
    const row = connection(token, 'token_hash');
    return { status: row.status, expiresAt: row.expires_at };
  });

  app.post('/api/device-connect/inspect', { bodyLimit: 512 }, async (request) => {
    approver(request);
    const { token } = tokenSchema.parse(request.body);
    const row = connection(token, 'approval_hash');
    return { status: row.status, displayCode: row.display_code, expiresAt: row.expires_at };
  });

  app.post('/api/device-connect/approve', { bodyLimit: 512 }, async (request) => {
    const ctx = approver(request);
    const { token } = tokenSchema.parse(request.body);
    return tx(() => {
      const row = connection(token, 'approval_hash');
      if (row.status !== 'pending') {
        if (row.profile_id === ctx.profile.id) return { ok: true };
        throw ApiError.conflict('This TV connection was already approved.');
      }
      run(`UPDATE device_connections SET status='approved', profile_id=?, approver_session_id=?, household_invite_id=? WHERE id=?`,
        ctx.profile.id, ctx.sessionId, ctx.householdInvitationId, row.id);
      return { ok: true };
    });
  });

  app.post('/api/device-connect/redeem', { bodyLimit: 512 }, async (request, reply) => {
    sameOrigin(request);
    const { token } = tokenSchema.parse(request.body);
    const session = tx(() => {
      const row = connection(token, 'token_hash');
      if (row.status !== 'approved' || !row.profile_id || !row.approver_session_id || !sessionStillActive(row.approver_session_id)) {
        throw ApiError.forbidden('A signed-in parent must approve this television first.');
      }
      const profile = get<{ role: string; active: number }>('SELECT role, active FROM profiles WHERE id=?', row.profile_id);
      if (!profile?.active || !['admin', 'parent'].includes(profile.role)) throw ApiError.forbidden();
      const sessionToken = createSession(
        row.profile_id,
        'tv',
        'tv',
        config.sessionDays,
        row.household_invite_id,
        tvDeviceKeyFromRequest(request),
      );
      run("UPDATE device_connections SET status='redeemed' WHERE id=?", row.id);
      return sessionToken;
    });
    const secure = requestBoundary(request).kind === 'public';
    reply.header('Set-Cookie', serializeCookie(SESSION_COOKIE, session, { maxAgeSeconds: config.sessionDays * 86400, secure }));
    return { ok: true };
  });
}
