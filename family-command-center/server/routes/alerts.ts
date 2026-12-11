import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { assertSameOrigin, requireAuth, requirePermission } from '../auth/guards.js';
import { commit } from '../http/helpers.js';
import { ApiError } from '../lib/http.js';
import {
  addAlertLocation,
  alertsNeedRefresh,
  getAlertsSnapshot,
  refreshAlerts,
  removeAlertLocation,
  renameAlertLocation,
} from '../services/alerts.js';
import { searchWeatherLocations } from '../services/weather-location.js';

export default async function alertRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  /**
   * The snapshot is always answered from SQLite. A refresh runs in the
   * background so a television never waits on weather.gov, and an unreachable
   * source keeps the last official copy marked stale rather than blanking it.
   */
  app.get('/api/alerts', async (request) => {
    const ctx = requireAuth(request);
    if (alertsNeedRefresh(ctx.household.id)) void refreshAlerts(ctx.household.id);
    return getAlertsSnapshot(ctx.household.id);
  });

  app.post('/api/alerts/refresh', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    await refreshAlerts(ctx.household.id);
    return getAlertsSnapshot(ctx.household.id);
  });

  app.get('/api/alerts/locations/search', async (request) => {
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_alert_locations');
    const { q } = z.object({ q: z.string().trim().min(2).max(120) }).parse(request.query);
    return { results: await searchWeatherLocations(q) };
  });

  app.post('/api/alerts/locations', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_alert_locations');
    const body = z.object({
      label: z.string().trim().min(1).max(120),
      latitude: z.number().min(-90).max(90).optional(),
      longitude: z.number().min(-180).max(180).optional(),
      query: z.string().trim().min(2).max(120).optional(),
    }).parse(request.body);
    let latitude = body.latitude;
    let longitude = body.longitude;
    let label = body.label;
    if (latitude === undefined || longitude === undefined) {
      if (!body.query) throw ApiError.badRequest('Choose a place by city or ZIP, or enter coordinates.');
      const [match] = await searchWeatherLocations(body.query);
      if (!match) throw ApiError.badRequest('No place matched that search. Try a nearby city or a ZIP code.');
      latitude = match.latitude;
      longitude = match.longitude;
      if (!label.trim()) label = match.label;
    }
    const location = addAlertLocation({
      householdId: ctx.household.id,
      profileId: ctx.profile.id,
      label,
      latitude,
      longitude,
    });
    commit(['alerts', 'settings'], ctx.profile.id);
    // A new place is checked immediately rather than waiting for the periodic
    // refresh: someone adding a city during a storm expects an answer now.
    void refreshAlerts(ctx.household.id);
    reply.code(201);
    return { location };
  });

  app.patch('/api/alerts/locations/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_alert_locations');
    const { id } = z.object({ id: z.string().min(1).max(64) }).parse(request.params);
    const body = z.object({ label: z.string().trim().min(1).max(120) }).parse(request.body);
    const location = renameAlertLocation(ctx.household.id, id, body.label);
    commit(['alerts'], ctx.profile.id);
    return { location };
  });

  app.delete('/api/alerts/locations/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_alert_locations');
    const { id } = z.object({ id: z.string().min(1).max(64) }).parse(request.params);
    removeAlertLocation(ctx.household.id, id);
    commit(['alerts', 'settings'], ctx.profile.id);
    return { ok: true };
  });
}
