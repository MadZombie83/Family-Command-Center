import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { ApiError } from '../lib/http.js';
import { requireAuth, requirePermission } from '../auth/guards.js';
import { invitationOrigin, requestBoundary } from '../auth/request-boundary.js';
import { commit } from '../http/helpers.js';
import { noteAttempt } from '../lib/rate-limit.js';
import {
  authenticateLink, listLinks, pendingPairings, redeemPairing, revokeLink, startPairing, touchLink,
} from '../services/app-links.js';
import { pullChanges, pushRecipes, recipePhoto, type SyncPushItem } from '../services/reelcipe-sync.js';
import { getHouseholdRow, getSettings } from '../services/household.js';
import { listRecipeCategories } from '../services/recipes.js';
import { getProfile } from '../services/profiles.js';
import { recipeSchema } from './recipes.js';

/**
 * Recipes and the meal plan for a paired Reelcipe phone.
 *
 * These endpoints do not use a household session: the phone holds a token from
 * its QR pairing, and the token decides which profile it acts as. They answer
 * cross-origin on purpose — the app is not served from this origin and sends no
 * cookies, so a page in a browser has nothing to borrow. Every change is still
 * checked against the paired profile's Cookbook permissions.
 */

const PAIR_WINDOW_MS = 10 * 60_000;
const PAIR_LIMIT = 12;

/** Count one pairing attempt for this address, and refuse it when it is over the limit. */
function pairLimit(key: string): void {
  if (!noteAttempt(`phone-pair:${key}`, PAIR_LIMIT, PAIR_WINDOW_MS)) {
    throw ApiError.tooMany('Too many pairing attempts. Wait a few minutes.');
  }
}

function cors(request: FastifyRequest, reply: FastifyReply): void {
  const origin = request.headers.origin;
  if (origin) reply.header('Access-Control-Allow-Origin', origin).header('Vary', 'Origin');
  reply.header('Access-Control-Allow-Headers', 'authorization,content-type');
  reply.header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  reply.header('Access-Control-Max-Age', '600');
}

function bearer(request: FastifyRequest): string {
  const header = (request.headers.authorization ?? '').trim();
  const match = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/i.exec(header);
  if (!match?.[1]) {
    throw new ApiError(401, 'link_invalid', 'This request needs the pairing token from Family Command Center.');
  }
  return match[1];
}

const pushItemSchema = z.object({
  externalId: z.string().trim().min(1).max(80),
  updatedAt: z.number().int().min(0).max(9_999_999_999_999),
  deletedAt: z.number().int().min(0).max(9_999_999_999_999).nullable().optional(),
  force: z.boolean().optional(),
  adoptRecipeId: z.string().min(1).max(60).optional(),
  knownVersion: z.number().int().min(0).max(1_000_000).optional(),
  draft: recipeSchema.optional(),
});

const pushBodySchema = z.object({
  recipes: z.array(pushItemSchema).max(25),
});

const pullBodySchema = z.object({
  since: z.string().trim().max(512).nullable().optional(),
  known: z.record(z.string().max(80), z.number().int().min(0).max(1_000_000)).optional(),
  knownRecipes:z.record(z.string().max(80),z.string().min(1).max(60)).optional(),
});

export default async function reelcipeSyncRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  void config;

  app.options('/api/reelcipe/*', async (request, reply) => {
    cors(request, reply);
    return reply.code(204).send();
  });

  /** The phone redeems the QR it just scanned, or the six-digit fallback code. */
  app.post('/api/reelcipe/pair', { bodyLimit: 2048 }, async (request, reply) => {
    cors(request, reply);
    pairLimit(requestBoundary(request).clientIp || 'unknown');
    const body = z.object({
      token: z.string().min(20).max(200).optional(),
      code: z.string().regex(/^\d{6}$/).optional(),
      name: z.string().trim().max(60).optional(),
    }).refine((value) => Boolean(value.token || value.code), 'Send the QR token or the pairing code.')
      .parse(request.body);

    const result = redeemPairing(body);
    const profile = getProfile(result.link.profile_id);
    const household = getHouseholdRow();
    return {
      token: result.token,
      already: result.already,
      link: { id: result.link.id, name: result.link.name },
      householdName: household?.name ?? 'Family Command Center',
      profileName: profile?.displayName ?? '',
      permissions: { editRecipes: true },
    };
  });

  /** What this phone is allowed to do and where its last sync stands. */
  app.get('/api/reelcipe/state', async (request, reply) => {
    cors(request, reply);
    const identity = authenticateLink(bearer(request));
    touchLink(identity.link.id);
    const profile = getProfile(identity.profileId);
    const household = getHouseholdRow();
    const settings = getSettings();
    return {
      link: { id: identity.link.id, name: identity.link.name, createdAt: identity.link.created_at, lastSyncAt: identity.link.last_sync_at },
      household: {
        name: household?.name ?? 'Family Command Center',
        timezone: household?.timezone ?? 'UTC',
        weekStartsOn: settings.weekStartsOn,
      },
      profile: { id: identity.profileId, displayName: profile?.displayName ?? '' },
      canEdit: identity.permissions.edit_recipes,
      // The phone offers these names, so a recipe picked on the phone is filed
      // under the same category the household Cookbook uses.
      categories: listRecipeCategories(identity.link.household_id),
      serverTime: new Date().toISOString(),
    };
  });

  app.post('/api/reelcipe/push', { bodyLimit: 8 * 1024 * 1024 }, async (request, reply) => {
    cors(request, reply);
    const identity = authenticateLink(bearer(request));
    const body = pushBodySchema.parse(request.body);
    const items: SyncPushItem[] = body.recipes.map((item) => {
      if (!item.deletedAt && !item.draft) {
        throw ApiError.badRequest('A recipe change must include its recipe.');
      }
      if (item.draft) {
        const { allowDuplicate: _ignored, ...draft } = item.draft;
        return { ...item, draft };
      }
      return { ...item, draft: undefined };
    });

    const { results, changed } = pushRecipes(identity.link.household_id, identity.profileId, identity.link.id, items);
    touchLink(identity.link.id);
    if (changed) commit(['recipes'], identity.profileId);
    return { results, serverTime: new Date().toISOString() };
  });

  app.post('/api/reelcipe/pull', { bodyLimit: 512 * 1024 }, async (request, reply) => {
    cors(request, reply);
    const identity = authenticateLink(bearer(request));
    const body = pullBodySchema.parse(request.body ?? {});
    touchLink(identity.link.id);
    const household = getHouseholdRow();
    const since = body.since??null;
    const result = pullChanges(
      identity.link.household_id, identity.link.id, since, body.known ?? {},
      household?.timezone ?? 'UTC',body.knownRecipes??{},
    );
    const settings = getSettings();
    return {
      ...result,
      categories: listRecipeCategories(identity.link.household_id),
      household: {
        name: household?.name ?? 'Family Command Center',
        timezone: household?.timezone ?? 'UTC',
        weekStartsOn: settings.weekStartsOn,
      },
    };
  });

  app.get('/api/reelcipe/recipes/:id/photo', async (request, reply) => {
    cors(request, reply);
    const identity = authenticateLink(bearer(request));
    const { id } = z.object({ id: z.string().min(1).max(60) }).parse(request.params);
    const photo = recipePhoto(identity.link.household_id, id);
    return reply.header('Cache-Control', 'no-store').type(photo.contentType).send(photo.bytes);
  });

  /* ----------------------------- household side ---------------------------- */

  app.get('/api/app-links', async (request) => {
    const ctx = requireAuth(request);
    requirePermission(ctx, 'view_recipes');
    return {
      links: listLinks(ctx.household.id),
      pendingPairings: pendingPairings(ctx.household.id),
    };
  });

  /** Show a QR on this screen. It carries a one-time secret, never a password. */
  app.post('/api/app-links/reelcipe/pair', async (request) => {
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_recipes');
    if (!['admin', 'parent'].includes(ctx.profile.role)) {
      throw ApiError.forbidden('A parent must pair a phone that syncs the household cookbook.');
    }
    const pairing = startPairing(ctx.household.id, ctx.profile.id, 'reelcipe');
    // The QR must carry an address a phone can reach from anywhere. Carribrary
    // pins paired phones to the configured public hostname for the same reason:
    // the request origin is whatever page the parent happened to open, so a code
    // created on the LAN page would otherwise bake http://192.168.x.x:8123 into
    // the QR and stop answering the moment the phone leaves the house. The
    // configured public HTTPS origin therefore wins over the request origin; a
    // server with no public origin keeps advertising its own address.
    const boundary = requestBoundary(request);
    const origin = invitationOrigin(config) ?? boundary.origin;
    const payload = `fcc1:${encodeURIComponent(JSON.stringify({ v: 1, url: origin, token: pairing.token, code: pairing.code }))}`;
    return {
      id: pairing.id,
      code: pairing.code,
      payload,
      url: origin,
      expiresAt: pairing.expiresAt,
      householdName: ctx.household.name,
      profileName: ctx.profile.displayName,
    };
  });

  app.delete('/api/app-links/:id', async (request) => {
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_recipes');
    const { id } = z.object({ id: z.string().min(3).max(80) }).parse(request.params);
    const link = listLinks(ctx.household.id).find((item) => item.id === id);
    if (!link) throw ApiError.notFound('That paired phone is not connected to this household.');
    if (!['admin', 'parent'].includes(ctx.profile.role) && link.profileId !== ctx.profile.id) {
      throw ApiError.forbidden('Only a parent can remove another person’s paired phone.');
    }
    revokeLink(ctx.household.id, id);
    return { ok: true };
  });
}
