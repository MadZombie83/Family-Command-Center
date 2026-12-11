import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { run } from '../db.js';
import { tvCalendarSources } from '../services/tv-calendars.js';
import { requireAuth,requirePermission } from '../auth/guards.js';
import { clearAttempts, isLockedOut, noteFailedAttempt, verifySecret } from '../auth/session.js';
import { requestBoundary } from '../auth/request-boundary.js';
import { ApiError } from '../lib/http.js';
import { listProfileRows } from '../services/profiles.js';
import { personalDay } from '../services/tv-personal.js';
import type { TvPersonalData, TvViewer } from '../../shared/tv-profiles.js';
import { nativeTvDisplay } from '../services/native-tv.js';

function television(request: FastifyRequest) {
  const ctx = requireAuth(request);
  if (ctx.device !== 'tv') throw ApiError.forbidden('Choose a viewer on an approved television.');
  return ctx;
}
export default async function tvProfileRoutes(app: FastifyInstance) {
  app.get('/api/tv/display', async (request, reply) => {
    const ctx = television(request);
    if (ctx.tvViewerMode && !ctx.tvViewerId) throw new ApiError(409, 'no_profile', 'Choose a TV profile.');
    reply.header('cache-control', 'private, no-store');
    return nativeTvDisplay(ctx);
  });
  app.post('/api/tv/lock',async request=>{
    const ctx=television(request);
    if(request.headers.origin!==requestBoundary(request).origin)throw ApiError.forbidden();
    run("UPDATE sessions SET tv_viewer_id=NULL,tv_viewer_mode='profile',kind='tv' WHERE id=?",ctx.sessionId);
    return {previousId:ctx.tvViewerId};
  });
  app.get('/api/tv/calendar-sources',async request=>{const ctx=requireAuth(request);requirePermission(ctx,'manage_profiles');return {sources:tvCalendarSources()};});
  app.get('/api/tv/profiles', async (request) => {
    const ctx = television(request);
    const profiles: TvViewer[] = listProfileRows().filter((p) => p.active && p.household_id === ctx.household.id).map((p) => ({
      id: p.id, displayName: p.display_name, avatar: p.avatar, color: p.color, role: p.role,
      needsSecret: p.role === 'admin' || p.role === 'parent',
    }));
    const owner=listProfileRows().find(p=>p.id===ctx.deviceOwnerId);
    return { householdApprover:owner?.display_name??'Approving parent',profiles, selectedId: ctx.tvViewerId, personal: ctx.tvViewerMode };
  });
  app.post('/api/tv/profile', async (request) => {
    const ctx = television(request);
    if (request.headers.origin !== requestBoundary(request).origin) throw ApiError.forbidden('Choose a viewer from this TV.');
    const body = z.object({ profileId: z.string().min(1).max(60).nullable(), secret: z.string().max(200).optional() }).strict().parse(request.body);
    const row = listProfileRows().find((p) => p.id === (body.profileId ?? ctx.deviceOwnerId) && p.active && p.household_id === ctx.household.id);
    if (!row) throw ApiError.notFound('That profile is no longer available.');
    const adult = row.role === 'admin' || row.role === 'parent';
    if (body.profileId === null && !adult) throw ApiError.forbidden('A parent must approve the household display.');
    if (adult) {
      const key = `tv-viewer:${ctx.sessionId}:${row.id}`;
      const accountKey = `tv-viewer:profile:${row.id}`;
      if (isLockedOut(key) || isLockedOut(accountKey)) throw ApiError.tooMany();
      if (!body.secret || !(verifySecret(body.secret, row.pin_hash) || verifySecret(body.secret, row.password_hash))) {
        noteFailedAttempt(key); noteFailedAttempt(accountKey);
        throw new ApiError(401, 'viewer_credentials', 'Enter this adult’s PIN or password.');
      }
      clearAttempts(key); clearAttempts(accountKey);
    }
    // Keep the original revocable TV grant and invitation lineage. Selecting a
    // viewer changes effective authorization, never the device owner or cookie.
    run('UPDATE sessions SET tv_viewer_id = ?, tv_viewer_mode = ?, kind = ? WHERE id = ?',
      body.profileId, body.profileId ? 'profile' : 'household', 'tv', ctx.sessionId);
    return { ok: true };
  });
  app.get('/api/tv/me', async (request): Promise<TvPersonalData> => {
    const ctx = television(request);
    if (!ctx.tvViewerMode || !ctx.tvViewerId) throw ApiError.badRequest('Choose a personal TV profile first.');
    return personalDay(ctx);
  });
}
