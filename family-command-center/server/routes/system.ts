import {packExists} from '../services/scene-packs.js';
import { weatherSettingsSchema, effectSettingsSchema } from '../../shared/display-visuals.js';
import { displayAppearanceSchema } from '../../shared/display.js';
import { kioskStudioSchema } from '../../shared/kiosk-studio.js';
import {
  disableWithDependents,
  enableWithDependencies,
  isModuleActive,
  moduleFeatureFlags,
  moduleStateSchema,
  moduleVisibilitySchema,
  normalizeModuleState,
  normalizeModuleVisibility,
  resolveModuleState,
} from '../../shared/modules.js';
import { sessionStillActive } from '../auth/session.js';
import type { FastifyInstance } from 'fastify';
import { createReadStream, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { APP_VERSION } from '../version.js';
import { all, get, run } from '../db.js';
import { ApiError } from '../lib/http.js';
import { isValidTimezone, localDate, nowIso } from '../lib/time.js';
import { assertSameOrigin, financesLockedForDevice, requireAuth, requirePermission } from '../auth/guards.js';
import { commit, isReplayablePath } from '../http/helpers.js';
import { addClient, clientCount, removeClient } from '../realtime/hub.js';
import { currentRev, getHouseholdRow, getSettings, updateSettings } from '../services/household.js';
import { openMeteoConfigured } from '../services/weather-providers.js';
import { weatherDiagnostics } from '../services/weather.js';
import { listProfiles } from '../services/profiles.js';
import {
  createNotification,
  listNotifications,
  markAllRead,
  markRead,
  generateNotifications,
} from '../services/notifications.js';
import { buildCalendar, feedToken, rotateFeedToken } from '../services/ics.js';
import { backupDiagnostics, createBackupFile, recordBackupFailure, recordManualBackupSuccess } from '../services/backup.js';

const settingsSchema = z.object({
  householdName: z.string().trim().min(1).max(80).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  settings: z
    .object({
      weather: weatherSettingsSchema.optional(),
      displayEffects: effectSettingsSchema.optional(),
      reminderLeadMinutes: z.array(z.number().int().min(0).max(10080)).max(6).optional(),
      quietHours: z
        .object({ start: z.string(), end: z.string(), enabled: z.boolean() })
        .optional(),
      backupSchedule: z
        .object({
          enabled: z.boolean(),
          intervalDays: z.number().int().min(1).max(30),
          keep: z.number().int().min(1).max(90),
        })
        .optional(),
      tvFinancePrivacy: z.boolean().optional(),
      tvReadOnly: z.boolean().optional(),
      kioskStudio: kioskStudioSchema.optional(),
      // The revision the editor started from. The server owns the stored value.
      kioskStudioRev: z.number().int().min(0).optional(),
      modules: moduleStateSchema.optional(),
      moduleVisibility: moduleVisibilitySchema.optional(),
      displayAppearance: displayAppearanceSchema.optional(),
      displayAppearanceShared: z.boolean().optional(),
      displayAppearanceSharedAll: z.boolean().optional(),
      kioskDisplayProtection: z.boolean().optional(),
      kioskRotationMinutes: z.union([z.literal(2), z.literal(5), z.literal(10)]).optional(),
      kioskTransition: z.enum(['slide', 'fade', 'none']).optional(),
      kioskPixelShift: z.boolean().optional(),
      kioskDimEnabled: z.boolean().optional(),
      kioskDimStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
      kioskDimEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
      kioskScreenOffEnabled: z.boolean().optional(),
      kioskScreenOffStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
      kioskScreenOffEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
      rewardsEnabled: z.boolean().optional(),
      requireChoreApproval: z.boolean().optional(),
      weekStartsOn: z.union([z.literal(0), z.literal(1)]).optional(),
      use24Hour: z.boolean().optional(),
      theme: z.enum(['midnight', 'aurora']).optional(),
      serverName: z.string().max(80).optional(),
      eventCategories: z
        .array(z.object({ id: z.string(), label: z.string(), color: z.string() }))
        .max(20)
        .optional(),
      billCategories: z.array(z.string().max(60)).max(30).optional(),
    })
    .optional(),
});

export default async function systemRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  /* ------------------------------- notifications ---------------------------- */

  app.get('/api/notifications', async (request) => {
    const ctx = requireAuth(request);
    generateNotifications(ctx.household.timezone, ctx.household.id, listProfiles());
    const privateDevice = ctx.device === 'tv' || ctx.tvViewerMode || ctx.tvViewerId;
    const canViewFinances = ctx.permissions.view_finances && !financesLockedForDevice(ctx);
    // A shared TV must not learn book titles and due dates from the inbox even
    // though the reading routes already refuse that session. Finances follow
    // the same permission and TV lock as the Bills routes.
    const notifications = listNotifications(ctx.profile, 40, { canViewFinances }).filter(
      (notification) => !privateDevice || notification.kind !== 'reading_due',
    );
    return {
      notifications,
      unread: notifications.filter((n) => !n.readAt).length,
    };
  });

  app.post('/api/notifications/:id/read', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    const { id } = z.object({ id: z.string() }).parse(request.params);
    markRead(id, ctx.profile);
    commit(['notifications'], ctx.profile.id);
    return { ok: true };
  });

  app.post('/api/notifications/read-all', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    markAllRead(ctx.profile);
    commit(['notifications'], ctx.profile.id);
    return { ok: true };
  });

  /* ---------------------------------- sync --------------------------------- */

  app.get('/api/sync/state', async (request) => {
    requireAuth(request);
    return { rev: currentRev(), time: nowIso() };
  });

  /**
   * Replay one queued offline mutation. Only changes that are safe to apply
   * late are accepted, and the original idempotency key travels with it so a
   * retry can never apply twice.
   */
  app.post('/api/sync/replay', async (request, reply) => {
    const ctx = requireAuth(request);
    const body = z
      .object({
        method: z.enum(['POST', 'PATCH', 'PUT', 'DELETE']),
        path: z.string().min(1).max(300),
        body: z.unknown().optional(),
      })
      .parse(request.body);
    if (!isReplayablePath(body.path)) {
      throw new ApiError(400, 'not_queueable', 'That change cannot be replayed offline');
    }
    const key = request.headers['idempotency-key'];
    const injected = await app.inject({
      method: body.method,
      url: body.path,
      remoteAddress: request.socket.remoteAddress,
      payload: (body.body ?? undefined) as never,
      headers: {
        host: request.headers.host,
        ...Object.fromEntries(Object.entries(request.headers).filter(([name]) => name.startsWith('x-forwarded-'))),
        cookie: request.headers.cookie ?? '',
        authorization: request.headers.authorization ?? '',
        'content-type': 'application/json',
        ...(typeof key === 'string' ? { 'idempotency-key': key } : {}),
      },
    });
    commit(['groceries', 'chores', 'dashboard'], ctx.profile.id);
    reply.code(injected.statusCode).type('application/json');
    return reply.send(injected.payload);
  });

  app.get('/api/sync/stream', async (request, reply) => {
    const ctx = requireAuth(request);
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    reply.raw.write(`retry: 3000\n\n`);
    reply.raw.write(`event: ready\ndata: ${JSON.stringify({ rev: currentRev(), profileId: ctx.profile.id })}\n\n`);
    const id = addClient(
      () => sessionStillActive(ctx.sessionId),
      (chunk) => reply.raw.write(chunk),
      () => reply.raw.end(),
    );
    const cleanup = () => removeClient(id);
    request.raw.on('close', cleanup);
    request.raw.on('error', cleanup);
    reply.raw.on('error', cleanup);
  });

  /* -------------------------------- settings ------------------------------- */

  app.get('/api/settings', async (request) => {
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_household');
    const household = getHouseholdRow()!;
    const token = feedToken();
    return {
      household: { id: household.id, name: household.name, timezone: household.timezone },
      settings: getSettings(),
      server: {
        version: APP_VERSION,
        node: process.version,
        platform: `${process.platform} ${process.arch}`,
        uptimeSeconds: Math.round(process.uptime()),
        databaseFile: path.basename(config.databasePath),
        databaseBytes: (() => {
          try {
            return statSync(config.databasePath).size;
          } catch {
            return 0;
          }
        })(),
        connections: clientCount(),
        sessionDays: config.sessionDays,
      },
      profiles: listProfiles(true),
      feed: { token, path: token ? `/api/feed/${token}/calendar.ics` : null },
      integrations: [
        {
          id: 'ics',
          name: 'Calendar feed (ICS)',
          description: 'Subscribe from Google Calendar, Apple Calendar or Outlook',
          status: 'available',
          detail: 'Read-only feed of this household calendar',
        },
        {
          id: 'google',
          name: 'Google Calendar',
          description: 'Read-only subscriptions or write-capable calendar connections',
          status: 'available',
          detail: 'Connect a calendar you own to add and delete events, or paste its iCal address for read-only access',
        },
        {
          id: 'microsoft',
          name: 'Microsoft 365 / Outlook',
          description: 'Write-capable calendar connections through Microsoft Graph',
          status: 'available',
          detail: 'Connect a calendar you own to add and delete events; requires a Microsoft Entra app registration',
        },
        {
          id: 'caldav',
          name: 'CalDAV accounts',
          description: 'Connect Apple, Fastmail or Nextcloud calendars',
          status: 'available',
          detail: 'Uses an app-specific password, stored encrypted on this server',
        },
        {
          id: 'email',
          name: 'Email reminders',
          description: 'Send reminders through your own SMTP server',
          status: 'planned',
          detail: 'Configure SMTP host, port and credentials locally',
        },
      ],
    };
  });

  app.patch('/api/settings', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_household');
    const body = settingsSchema.parse(request.body);
    if (body.settings?.weather?.provider === 'open-meteo' && !openMeteoConfigured()) {
      throw new ApiError(
        400,
        'provider_not_configured',
        'Open-Meteo needs FCC_OPEN_METEO_API_KEY for a commercial key, or FCC_OPEN_METEO_ALLOW_FREE=1 for a non-commercial install. Restart the server after setting it.',
      );
    }
    if (body.timezone && !isValidTimezone(body.timezone)) throw ApiError.badRequest('Unknown timezone');
    // Check the page revision before touching anything else, so a refused save
    // leaves the household exactly as it was.
    const background=body.settings?.displayAppearance?.background;
    if(background?.kind==='weather'&&!packExists(ctx.household.id,background.value))throw ApiError.badRequest('Choose an installed scene pack.');
    const currentStudioRev = getSettings().kioskStudioRev ?? 0;
    if (body.settings?.kioskStudio) {
      const expected = body.settings.kioskStudioRev;
      if (expected !== undefined && expected !== currentStudioRev) {
        throw new ApiError(
          409,
          'stale_studio',
          'These pages changed on another screen. Reload to get the latest pages, then make your change again.',
        );
      }
    }
    if (body.householdName) {
      run('UPDATE household SET name = ? WHERE id = ?', body.householdName, ctx.household.id);
    }
    if (body.timezone) {
      run('UPDATE household SET timezone = ? WHERE id = ?', body.timezone, ctx.household.id);
    }
    let settingsPatch: Record<string, unknown> = body.settings ? { ...body.settings } : {};
    if (body.settings?.modules) {
      const modules = normalizeModuleState(body.settings.modules);
      settingsPatch.modules = modules;
      // Keep the existing rewards feature flag equal to the Rewards module.
      settingsPatch.rewardsEnabled = moduleFeatureFlags(modules).rewardsEnabled;
    } else if (body.settings?.rewardsEnabled !== undefined) {
      // The legacy rewards switch still works and moves the Rewards tile too.
      const current = resolveModuleState(getSettings());
      const modules = body.settings.rewardsEnabled
        ? enableWithDependencies(current, 'rewards').state
        : disableWithDependents(current, 'rewards').state;
      settingsPatch.modules = modules;
      settingsPatch.rewardsEnabled = modules.active.includes('rewards');
    }
    if (body.settings?.moduleVisibility) {
      settingsPatch.moduleVisibility = normalizeModuleVisibility(body.settings.moduleVisibility);
    }
    if (body.settings?.kioskStudio) {
      // The server owns the revision: every saved page set moves it on, so the
      // next save from an older screen is refused instead of dropping a change.
      updateSettings({ ...(settingsPatch as typeof body.settings), kioskStudioRev: currentStudioRev + 1 });
    } else if (body.settings) {
      delete settingsPatch.kioskStudioRev;
      updateSettings(settingsPatch as Partial<import('../../shared/types.js').HouseholdSettings>);
    }
    commit(['settings', 'dashboard', 'profiles', 'calendar'], ctx.profile.id);
    return { ok: true, settings: getSettings() };
  });

  app.post('/api/settings/feed/rotate', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_household');
    const token = rotateFeedToken();
    commit(['settings'], ctx.profile.id);
    return { token, path: `/api/feed/${token}/calendar.ics` };
  });

  /* -------------------------------- backup --------------------------------- */

  app.post('/api/admin/backup', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_household');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    let target: string;
    try {
      const file = createBackupFile(config, { source: 'manual' });
      target = file.path;
      recordManualBackupSuccess(file.now);
    } catch (err) {
      recordBackupFailure('manual', err instanceof Error ? err.message : 'Backup failed.');
      throw err;
    }
    commit(['settings'], ctx.profile.id);
    // This download is temporary. Remove the snapshot after the response, so
    // no extra copy stays on disk. Manual backups stay in the backup folder.
    // The close handler retries on Windows if the file was still open during
    // an earlier error or aborted response.
    const cleanup = () => {
      try {
        unlinkSync(target);
      } catch {
        /* Already removed, or the stream close handler will retry. */
      }
    };
    const stream = createReadStream(target);
    stream.once('error', cleanup);
    stream.once('close', cleanup);
    reply.raw.once('close', () => stream.destroy());
    reply.header('Content-Type', 'application/octet-stream');
    reply.header('Content-Disposition', `attachment; filename="family-command-center-${stamp}.db"`);
    return reply.send(stream);
  });

  app.get('/api/admin/export', async (request, reply) => {
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_household');
    const tables = [
      'household',
      'profiles',
      'events',
      'event_participants',
      'event_exceptions',
      'chores',
      'chore_subtasks',
      'chore_assignments',
      'grocery_lists',
      'grocery_items',
      'inventory_items',
      'meal_plans',
      'meal_entries',
      'recipes',
      'chore_rewards',
      'reward_goals',
      'reward_requests',
      'ingredient_transfers',
      'bills',
      'bill_payments',
      'budgets',
      'expenses',
      'trips',
      'trip_itinerary',
      'trip_packing',
      'trip_tasks',
      'trip_meals',
      'packing_templates',
      'notifications',
    ];
    const dump: Record<string, unknown> = {
      exportedAt: nowIso(),
      version: 1,
      householdId: ctx.household.id,
    };
    for (const table of tables) {
      dump[table] = all(`SELECT * FROM ${table}`);
    }
    // Never export secret hashes in a portable text export.
    const profiles = (dump.profiles as Record<string, unknown>[]).map((p) => {
      const { pin_hash: _pin, password_hash: _pw, ...rest } = p;
      return rest;
    });
    dump.profiles = profiles;
    reply.header('Content-Type', 'application/json');
    reply.header(
      'Content-Disposition',
      `attachment; filename="family-command-center-export-${new Date().toISOString().slice(0, 10)}.json"`,
    );
    return reply.send(JSON.stringify(dump, null, 2));
  });

  app.get('/api/admin/diagnostics', async (request) => {
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_household');
    const count = (table: string) => get<{ c: number }>(`SELECT COUNT(*) AS c FROM ${table}`)?.c ?? 0;
    let dbBytes = 0;
    try {
      dbBytes = statSync(config.databasePath).size;
    } catch {
      /* missing file */
    }
    const settings = getSettings();
    return {
      serverTime: nowIso(),
      today: localDate(nowIso(), ctx.household.timezone),
      version: APP_VERSION,
      node: process.version,
      uptimeSeconds: Math.round(process.uptime()),
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      database: {
        file: path.basename(config.databasePath),
        bytes: dbBytes,
        migration: get<{ version: number }>('SELECT MAX(version) AS version FROM schema_migrations')?.version ?? 0,
        walMode: get<{ journal_mode: string }>('PRAGMA journal_mode')?.journal_mode ?? 'unknown',
      },
      counts: {
        profiles: count('profiles'),
        events: count('events'),
        chores: count('chores'),
        assignments: count('chore_assignments'),
        groceryItems: count('grocery_items'),
        bills: count('bills'),
        trips: count('trips'),
        notifications: count('notifications'),
      },
      weather: weatherDiagnostics(settings.weather, ctx.household.timezone),
      backup: backupDiagnostics(config),
      liveConnections: clientCount(),
      sessions: count('sessions'),
    };
  });

  app.post('/api/admin/test-notification', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_household');
    createNotification({
      householdId: ctx.household.id,
      profileId: ctx.profile.id,
      kind: 'test',
      title: 'Test notification',
      body: 'Notifications are working on this device',
      link: '/settings',
      dedupeKey: `test:${Date.now()}`,
    });
    commit(['notifications'], ctx.profile.id);
    return { ok: true };
  });

  /* ------------------------------- ICS feed -------------------------------- */

  app.get('/api/feed/:token/calendar.ics', async (request, reply) => {
    const { token } = z.object({ token: z.string() }).parse(request.params);
    const expected = feedToken(false);
    if (!expected || token !== expected || !isModuleActive(getSettings(), 'calendar')) {
      throw ApiError.notFound('That calendar feed is not available');
    }
    const household = getHouseholdRow();
    if (!household) throw ApiError.notFound();
    reply.header('Content-Type', 'text/calendar; charset=utf-8');
    reply.header('Cache-Control', 'no-store');
    return reply.send(buildCalendar(household.timezone, household.name));
  });
}
