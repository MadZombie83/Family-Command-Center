import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireAuth, requirePermission, type AuthContext } from '../auth/guards.js';
import { getSettings } from '../services/household.js';
import { ApiError } from '../lib/http.js';
import { commit } from '../http/helpers.js';
import { deleteReward, requestReward, reviewRewardRequest, rewardCatalog, rewardMembers, saveReward, setRewardGoal } from '../services/rewards.js';

const canManage = (ctx: AuthContext) =>
  (ctx.profile.role === 'admin' || ctx.profile.role === 'parent') && ctx.permissions.manage_rewards;
const rewardSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).default(''),
  cost: z.number().int().min(1).max(1000000),
  active: z.boolean().default(true),
});
const version = z.number().int().positive();
const idSchema = z.object({ id: z.string().min(1).max(60) });

function member(request: FastifyRequest) {
  const ctx = requireAuth(request);
  if (ctx.profile.role === 'guest') throw ApiError.forbidden('Rewards are for household members.');
  return ctx;
}
function writing(request: FastifyRequest) {
  const ctx = member(request);
  if (!getSettings().rewardsEnabled) throw ApiError.forbidden('Points and rewards are turned off in household settings.');
  return ctx;
}
function parent(request: FastifyRequest) {
  const ctx = writing(request);
  requirePermission(ctx, 'manage_rewards');
  if (!canManage(ctx)) throw ApiError.forbidden('Only a parent or administrator can manage rewards.');
  return ctx;
}

export default async function rewardRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/rewards', async (request) => {
    const ctx = member(request);
    if (!getSettings().rewardsEnabled) return { enabled: false, canManage: false, rewards: [], members: [] };
    const manage = canManage(ctx);
    return { enabled: true, canManage: manage, rewards: rewardCatalog(ctx.household.id, manage),
      members: rewardMembers(ctx.household.id, manage ? undefined : ctx.profile.id) };
  });
  app.post('/api/rewards', async (request, reply) => {
    const ctx = parent(request);
    const reward = saveReward(ctx.household.id, ctx.profile.id, rewardSchema.parse(request.body));
    commit(['chores'], ctx.profile.id);
    return reply.code(201).send({ reward });
  });
  app.put('/api/rewards/:id', async (request) => {
    const ctx = parent(request);
    const { id } = idSchema.parse(request.params);
    const { version: expectedVersion, ...draft } = rewardSchema.extend({ version }).parse(request.body);
    const reward = saveReward(ctx.household.id, ctx.profile.id, draft, id, expectedVersion);
    commit(['chores'], ctx.profile.id);
    return { reward };
  });
  app.delete('/api/rewards/:id', async (request, reply) => {
    const ctx = parent(request);
    const { id } = idSchema.parse(request.params);
    const { version: expectedVersion } = z.object({ version: z.coerce.number().int().positive() }).parse(request.query);
    deleteReward(ctx.household.id, id, expectedVersion);
    commit(['chores'], ctx.profile.id);
    return reply.code(204).send();
  });
  app.put('/api/rewards/goals/:id', async (request) => {
    const ctx = writing(request);
    const { id } = idSchema.parse(request.params);
    if (id !== ctx.profile.id && !canManage(ctx)) throw ApiError.forbidden('Choose a goal for your own profile.');
    const { rewardId } = z.object({ rewardId: z.string().min(1).max(60).nullable() }).parse(request.body);
    setRewardGoal(ctx.household.id, id, rewardId);
    commit(['chores'], ctx.profile.id);
    return { ok: true };
  });
  app.post('/api/rewards/requests', async (request, reply) => {
    const ctx = writing(request);
    const body = z.object({
      rewardId: z.string().min(1).max(60), profileId: z.string().min(1).max(60).optional(),
      version, requestKey: z.string().min(16).max(100).regex(/^[A-Za-z0-9_-]+$/),
    }).parse(request.body);
    const profileId = body.profileId ?? ctx.profile.id;
    if (profileId !== ctx.profile.id && !canManage(ctx)) throw ApiError.forbidden('Request rewards for your own profile.');
    const requestRow = requestReward(ctx.household.id, profileId, body.rewardId, body.version, body.requestKey);
    commit(['chores'], ctx.profile.id);
    return reply.code(201).send({ request: requestRow });
  });
  app.post('/api/rewards/requests/:id/review', async (request) => {
    const ctx = writing(request);
    const { id } = idSchema.parse(request.params);
    const body = z.object({ status: z.enum(['approved', 'declined', 'cancelled']), version }).parse(request.body);
    const requestRow = reviewRewardRequest(ctx.household.id, ctx.profile.id, id, body.status, body.version, canManage(ctx));
    commit(['chores'], ctx.profile.id);
    return { request: requestRow };
  });
}
