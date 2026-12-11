import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { assertSameOrigin, requireAuth, requirePermission } from '../auth/guards.js';
import { commit } from '../http/helpers.js';
import {
  acknowledgeMessage,
  createConversation,
  deleteConversation,
  deleteMessage,
  getConversation,
  listConversations,
  markConversationRead,
  sendMessage,
  unreadTotal,
} from '../services/messages.js';

const idSchema = z.object({ id: z.string().min(1).max(64) });

export default async function messageRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  app.get('/api/messages', async (request) => {
    const ctx = requireAuth(request);
    return {
      conversations: listConversations(ctx.profile, ctx.household.id),
      unread: unreadTotal(ctx.profile, ctx.household.id),
    };
  });

  app.get('/api/messages/unread', async (request) => {
    const ctx = requireAuth(request);
    return { unread: unreadTotal(ctx.profile, ctx.household.id) };
  });

  app.get('/api/messages/:id', async (request) => {
    const ctx = requireAuth(request);
    const { id } = idSchema.parse(request.params);
    return getConversation(ctx.profile, id);
  });

  app.post('/api/messages/threads', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'send_messages');
    const body = z.object({
      kind: z.enum(['direct', 'group', 'announcement']),
      title: z.string().max(120).optional(),
      memberIds: z.array(z.string().min(1).max(64)).min(1).max(40),
    }).parse(request.body);
    const conversation = createConversation({
      profile: ctx.profile,
      householdId: ctx.household.id,
      kind: body.kind,
      title: body.title,
      memberIds: body.memberIds,
    });
    commit(['messages'], ctx.profile.id);
    reply.code(201);
    return { conversation };
  });

  app.post('/api/messages', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'send_messages');
    const body = z.object({
      conversationId: z.string().min(1).max(64),
      body: z.string().trim().min(1).max(4000),
      kind: z.enum(['text', 'emergency']).optional(),
    }).parse(request.body);
    const message = sendMessage({
      profile: ctx.profile,
      conversationId: body.conversationId,
      body: body.body,
      kind: body.kind,
    });
    commit(['messages', 'notifications', 'dashboard'], ctx.profile.id);
    reply.code(201);
    return { message };
  });

  app.post('/api/messages/:id/read', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    const { id } = idSchema.parse(request.params);
    markConversationRead(ctx.profile, id);
    commit(['messages'], ctx.profile.id);
    return { ok: true };
  });

  app.post('/api/messages/:id/ack', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    const { id } = idSchema.parse(request.params);
    const result = acknowledgeMessage(ctx.profile, id);
    commit(['messages', 'notifications'], ctx.profile.id);
    return result;
  });

  /** Sender, or an administrator, removes one message for everybody. */
  app.delete('/api/messages/message/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    const { id } = idSchema.parse(request.params);
    const result = deleteMessage(ctx.profile, id);
    commit(['messages', 'dashboard'], ctx.profile.id);
    return result;
  });

  /** Administrators remove a whole conversation, messages and receipts included. */
  app.delete('/api/messages/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    const { id } = idSchema.parse(request.params);
    const result = deleteConversation(ctx.profile, ctx.household.id, id);
    commit(['messages', 'dashboard'], ctx.profile.id);
    return result;
  });
}
