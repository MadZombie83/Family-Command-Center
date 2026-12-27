import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { assertSameOrigin, requireAuth, requirePermission } from '../auth/guards.js';
import { ApiError } from '../lib/http.js';
import { get, run } from '../db.js';
import {
  changeConnectionCalendar,
  completeOAuth,
  createCaldavConnection,
  createOAuthState,
  deleteImportedExternalEvent,
  getConnection,
  importAllProviderCalendars,
  listAvailableCalendars,
  listConnections,
  oauthAuthorizeUrl,
  oauthConfigured,
  removeConnection,
  syncConnection,
} from '../services/calendar-connections.js';

const providerSchema = z.enum(['google', 'microsoft']);
const oauthStartSchema = z.object({
  calendarId: z.string().trim().max(500).optional(),
  allCalendars: z.enum(['1', '0']).optional(),
  name: z.string().trim().max(80).optional(),
});
const caldavSchema = z.object({
  name: z.string().trim().max(80).optional(),
  url: z.string().trim().min(8).max(800),
  username: z.string().trim().min(1).max(160),
  password: z.string().min(1).max(400),
});

function callbackUrl(config: AppConfig, params: Record<string, string>): string {
  const query = new URLSearchParams(params).toString();
  return `${config.publicUrl}/settings?${query}`;
}

/**
 * Write-capable calendars. Any member with the `connect_calendars` permission
 * (administrators and parents by default) can add or manage a connection; any
 * signed-in member can read the list so the event editor can offer it as a
 * destination. The server still enforces role permissions when an event is
 * written.
 */
export default async function calendarConnectionRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  app.get('/api/calendar/connections', async (request) => {
    const ctx = requireAuth(request);
    // Event editors need the destination id and name, not the account email
    // label. Keep that label on the profile that can manage connections.
    const canManage = ctx.permissions.connect_calendars;
    return {
      connections: listConnections().map((connection) =>
        canManage ? connection : { ...connection, accountLabel: null },
      ),
      oauth: oauthConfigured(config),
      callbackBase: config.publicUrl,
    };
  });

  app.post('/api/calendar/connections/caldav', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'connect_calendars');
    const input = caldavSchema.parse(request.body);
    const connection = await createCaldavConnection(input, config);
    const sync = await syncConnection(connection.id, ctx.household.timezone, config);
    reply.code(201);
    return { connection: getConnection(connection.id) ?? connection, sync };
  });

  app.get('/api/calendar/connections/oauth/:provider/start', async (request, reply) => {
    const ctx = requireAuth(request);
    requirePermission(ctx, 'connect_calendars');
    const { provider } = z.object({ provider: providerSchema }).parse(request.params);
    const input = oauthStartSchema.parse(request.query);
    if (!oauthConfigured(config)[provider]) {
      throw ApiError.badRequest(`${provider === 'google' ? 'Google' : 'Microsoft'} OAuth is not configured on this server`);
    }
    const state = createOAuthState(provider, {
      calendarId: input.calendarId ?? 'primary',
      allCalendars: input.allCalendars !== '0',
      name: input.name,
      householdId: ctx.household.id,
      profileId: ctx.profile.id,
    });
    return reply.redirect(oauthAuthorizeUrl(provider, state, config));
  });

  app.get('/api/calendar/connections/oauth/:provider/callback', async (request, reply) => {
    const { provider } = z.object({ provider: providerSchema }).parse(request.params);
    const query = z
      .object({ code: z.string().optional(), state: z.string().optional(), error: z.string().optional() })
      .parse(request.query);
    if (query.error || !query.code || !query.state) {
      return reply.redirect(
        callbackUrl(config, {
          calendar: 'error',
          message: query.error ? 'The provider declined the sign-in request' : 'The provider did not return a sign-in code',
        }),
      );
    }
    try {
      const connections = await completeOAuth(provider, query.code, query.state, config);
      const timezone = get<{ timezone: string }>('SELECT timezone FROM household LIMIT 1')?.timezone ?? 'UTC';
      for (const connection of connections) {
        await syncConnection(connection.id, timezone, config);
      }
      return reply.redirect(callbackUrl(config, { calendar: 'connected', provider, count: String(connections.length) }));
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'The calendar could not be connected';
      return reply.redirect(callbackUrl(config, { calendar: 'error', message }));
    }
  });

  app.get('/api/calendar/connections/:id/calendars', async (request) => {
    const ctx = requireAuth(request);
    requirePermission(ctx, 'connect_calendars');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    return { calendars: await listAvailableCalendars(id, config) };
  });

  app.post('/api/calendar/connections/:id/all-calendars', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'connect_calendars');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const connections = await importAllProviderCalendars(id, config);
    const syncs = [];
    for (const connection of connections) {
      syncs.push(await syncConnection(connection.id, ctx.household.timezone, config));
    }
    return { connections: connections.map((connection) => getConnection(connection.id) ?? connection), syncs };
  });

  app.post('/api/calendar/connections/:id/sync', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'connect_calendars');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    return { sync: await syncConnection(id, ctx.household.timezone, config) };
  });

  app.delete('/api/calendar/connections/:id/events/:externalId', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_other_events');
    const { id, externalId } = z
      .object({ id: z.string(), externalId: z.string().min(1) })
      .parse(request.params);
    try {
      await deleteImportedExternalEvent(id, externalId, config);
      return { ok: true };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw ApiError.badRequest((err as Error).message || 'That external event could not be deleted');
    }
  });

  app.patch('/api/calendar/connections/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'connect_calendars');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const input = z
      .object({
        enabled: z.boolean().optional(),
        name: z.string().trim().min(1).max(80).optional(),
        calendarId: z.string().trim().min(1).max(500).optional(),
      })
      .parse(request.body);
    const row = getConnection(id);
    if (!row) throw ApiError.notFound('That calendar connection no longer exists');
    // Provider/account changes need a fresh OAuth grant; only the selected
    // calendar, name and enabled state can change here.
    if (input.enabled !== undefined || input.name) {
      const now = new Date().toISOString();
      run(
        'UPDATE calendar_connections SET enabled = ?, name = ?, updated_at = ? WHERE id = ?',
        input.enabled === undefined ? (row.enabled ? 1 : 0) : input.enabled ? 1 : 0,
        input.name ?? row.name,
        now,
        id,
      );
    }
    if (input.calendarId) {
      await changeConnectionCalendar(id, input.calendarId, config);
      const sync = await syncConnection(id, ctx.household.timezone, config);
      return { connection: getConnection(id), sync };
    }
    return { connection: getConnection(id) };
  });

  app.delete('/api/calendar/connections/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'connect_calendars');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    removeConnection(id);
    return { ok: true };
  });
}
