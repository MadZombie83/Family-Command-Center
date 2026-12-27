import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { assertSameOrigin, requireAuth, requirePermission } from '../auth/guards.js';
import { createFeed, deleteFeed, getFeed, listFeeds, syncFeed, updateFeed } from '../services/calendar-feeds.js';

/**
 * Subscribed (read-only) calendars. Adding, editing or removing one changes who
 * the household shares its schedule with, so it needs `connect_calendars`;
 * any signed-in member can read the list and the imported events.
 */

const feedInput = z.object({
  // The name is optional: the feed's own X-WR-CALNAME is used when it has one.
  name: z.string().trim().max(60).optional(),
  url: z.string().trim().min(8).max(600),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
});

export default async function calendarFeedRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  app.get('/api/calendar/feeds', async (request) => {
    const ctx = requireAuth(request);
    // A subscribed calendar address often contains a private token. Only a
    // profile that can manage calendars gets the address back.
    const canManage = ctx.permissions.connect_calendars;
    return { feeds: listFeeds().map((feed) => (canManage ? feed : { ...feed, url: '' })) };
  });

  app.post('/api/calendar/feeds', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'connect_calendars');
    const input = feedInput.parse(request.body);
    const feed = createFeed(input);
    // Import straight away so the person who added the address sees whether it works.
    const sync = await syncFeed(feed.id, ctx.household.timezone);
    reply.code(201);
    return { feed: getFeed(feed.id) ?? feed, sync };
  });

  app.patch('/api/calendar/feeds/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'connect_calendars');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const patch = feedInput.partial().extend({ enabled: z.boolean().optional() }).parse(request.body);
    const feed = updateFeed(id, patch);
    const sync = patch.url ? await syncFeed(id, ctx.household.timezone) : null;
    return { feed: getFeed(id) ?? feed, sync };
  });

  app.delete('/api/calendar/feeds/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'connect_calendars');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    deleteFeed(id);
    return { ok: true };
  });

  app.post('/api/calendar/feeds/:id/sync', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'connect_calendars');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    return { sync: await syncFeed(id, ctx.household.timezone) };
  });
}
