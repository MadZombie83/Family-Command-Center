import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { assertSameOrigin, requireAuth } from '../auth/guards.js';
import { ApiError } from '../lib/http.js';
import {
  dispatchTestPush,
  getVapidKeys,
  listPushSubscriptions,
  removePushSubscription,
  savePushSubscription,
} from '../services/push.js';

const subscribeSchema = z.object({
  endpoint: z.string().url().max(2048),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({
    p256dh: z.string().min(16).max(200).regex(/^[A-Za-z0-9_-]+=*$/),
    auth: z.string().min(8).max(100).regex(/^[A-Za-z0-9_-]+=*$/),
  }),
});

function phoneOrComputer(request: Parameters<typeof requireAuth>[0]) {
  const ctx = requireAuth(request);
  if (ctx.device === 'tv' || ctx.tvViewerMode || ctx.tvFamilyMode) {
    throw ApiError.forbidden('Push notifications are for phones and computers, not the shared TV.');
  }
  return ctx;
}

function assertHttpsEndpoint(endpoint: string): void {
  try {
    if (new URL(endpoint).protocol !== 'https:') throw new Error('not https');
  } catch {
    throw ApiError.badRequest('A push subscription needs an HTTPS endpoint.');
  }
}

export default async function pushRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  // The VAPID public key is needed by the browser to create its subscription.
  // The private key is never sent.
  app.get('/api/push/config', async (request, reply) => {
    requireAuth(request);
    reply.header('Cache-Control', 'private, no-store');
    return { publicKey: getVapidKeys().publicKey };
  });

  app.get('/api/push/subscriptions', async (request) => {
    const ctx = phoneOrComputer(request);
    return {
      subscriptions: listPushSubscriptions({
        householdId: ctx.household.id,
        profileId: ctx.profile.id,
        sessionId: ctx.sessionId,
      }),
    };
  });

  app.post('/api/push/subscribe', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = phoneOrComputer(request);
    const body = subscribeSchema.parse(request.body);
    assertHttpsEndpoint(body.endpoint);
    savePushSubscription({
      householdId: ctx.household.id,
      profileId: ctx.profile.id,
      sessionId: ctx.sessionId,
      endpoint: body.endpoint,
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
      userAgent: typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : '',
    });
    return { ok: true };
  });

  app.delete('/api/push/subscribe', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = phoneOrComputer(request);
    const { endpoint } = z.object({ endpoint: z.string().max(2048) }).parse(request.body ?? {});
    const removed = removePushSubscription({ sessionId: ctx.sessionId, endpoint });
    return { ok: true, removed };
  });

  app.post('/api/push/test', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = phoneOrComputer(request);
    const sent = await dispatchTestPush(ctx.profile.id);
    return { ok: true, sent };
  });
}
