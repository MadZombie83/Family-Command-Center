import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { get } from '../db.js';
import { ApiError } from '../lib/http.js';
import { requireAuth, requirePermission, assertSameOrigin } from '../auth/guards.js';
import { createInvite, guestView, listInvites, respondToInvite, revokeInvite } from '../services/invites.js';
import { getEventForHousehold } from '../services/events.js';
import { localDate } from '../lib/time.js';
import { requestBoundary } from '../auth/request-boundary.js';
import { commit } from '../http/helpers.js';
import { noteAttempt } from '../lib/rate-limit.js';

/**
 * Guest links. The public endpoints are the only unauthenticated reads outside
 * setup and sign-in: they are keyed by an unguessable token, limited per address,
 * and answer with one event — never with the calendar.
 */

const createSchema = z.object({
  guestName: z.string().trim().max(80).optional(),
  occurrenceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const rsvpSchema = z.object({
  rsvp: z.enum(['accepted', 'declined', 'tentative']),
  note: z.string().trim().max(300).optional(),
});

/**
 * A guest link may be opened a limited number of times from one address.
 *
 * The count is kept in the database, so a restart or a second server process
 * does not hand out a fresh allowance.
 */
function tooMany(key: string, max = 90, windowMs = 10 * 60_000): boolean {
  return !noteAttempt(`invite:${key}`, max, windowMs);
}

/** A guest has no session, so the family's clock is read from the household row. */
function householdTimezone(): string {
  return get<{ timezone: string }>('SELECT timezone FROM household LIMIT 1')?.timezone ?? 'UTC';
}

export default async function inviteRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  /* ------------------------------- guest links ------------------------------ */

  app.get('/api/invite/:token', async (request, reply) => {
    const { token } = z.object({ token: z.string() }).parse(request.params);
    if (tooMany(`${requestBoundary(request).clientIp}:${token.slice(0, 8)}`)) {
      reply.code(429);
      return { error: 'rate_limited', message: 'Too many requests. Try again in a few minutes.' };
    }
    return guestView(token, householdTimezone());
  });

  app.post('/api/invite/:token/rsvp', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const { token } = z.object({ token: z.string() }).parse(request.params);
    if (tooMany(`${requestBoundary(request).clientIp}:${token.slice(0, 8)}`, 40)) {
      reply.code(429);
      return { error: 'rate_limited', message: 'Too many requests. Try again in a few minutes.' };
    }
    const body = rsvpSchema.parse(request.body);
    const view = respondToInvite(token, householdTimezone(), body);
    // The household's own screens show the answer without a reload.
    commit(['calendar']);
    return view;
  });

  /* ---------------------------- managing invites ---------------------------- */

  app.get('/api/events/:id/invites', async (request) => {
    const ctx = requireAuth(request);
    requirePermission(ctx, 'invite_guests');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    if (!getEventForHousehold(id, ctx.household.id)) {
      throw ApiError.notFound('That event no longer exists');
    }
    return { invites: listInvites(id) };
  });

  app.post('/api/events/:id/invites', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'invite_guests');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const body = createSchema.parse(request.body);
    const event = getEventForHousehold(id, ctx.household.id);
    if (!event) {
      reply.code(404);
      return { error: 'not_found', message: 'That event no longer exists' };
    }
    const created = createInvite({
      eventId: id,
      occurrenceDate: body.occurrenceDate ?? localDate(event.startsAt, ctx.household.timezone),
      guestName: body.guestName ?? null,
      createdBy: ctx.profile.id,
    });
    commit(['calendar'], ctx.profile.id);
    reply.code(201);
    return created;
  });

  app.delete('/api/invites/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'invite_guests');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    revokeInvite(id, ctx.household.id);
    commit(['calendar'], ctx.profile.id);
    return { ok: true };
  });
}
