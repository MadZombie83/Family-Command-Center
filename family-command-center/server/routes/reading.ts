import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { ApiError } from '../lib/http.js';
import { requireAuth, type AuthContext } from '../auth/guards.js';
import { getProfile, getProfileRow } from '../services/profiles.js';
import {
  confirmReaderLink,
  disconnectReaderLink,
  previewReaderLink,
  syncReaderLink,
  updateReadingProgress,
} from '../services/reading.js';
import { readingCover, readingLibraryIcon, readingLoanCover } from '../services/reading-images.js';

/**
 * Private reading endpoints. Every call is scoped to the signed-in profile.
 * Administrators do not get a route to another member's Carribrary link, and a
 * shared TV session is refused here even before its read-only rules apply.
 */
function reader(request: Parameters<typeof requireAuth>[0]): AuthContext {
  const ctx = requireAuth(request);
  if (ctx.device === 'tv' || ctx.tvViewerMode || ctx.tvViewerId) {
    throw ApiError.forbidden('Reading is private to a member profile. Open it on a phone or computer.');
  }
  if (ctx.profile.role === 'guest') {
    throw ApiError.forbidden('Guest profiles cannot keep a long-lived Carribrary link. Use a family profile.');
  }
  return ctx;
}

/**
 * The private My Reading list stays locked in Carribrary. FCC has no field for
 * its passphrase or recovery code and refuses one outright, so a client cannot
 * quietly start collecting it.
 */
const SECRET_FIELDS = ['passphrase', 'passPhrase', 'recoveryCode', 'recoveryPhrase', 'masterPassword', 'vaultKey'];

function refuseSecretFields(body: unknown): void {
  if (!body || typeof body !== 'object') return;
  const record = body as Record<string, unknown>;
  if (SECRET_FIELDS.some((field) => field in record)) {
    throw ApiError.badRequest(
      'FCC never asks for the private-list passphrase or recovery code. Allow progress sharing inside Carribrary instead.',
    );
  }
}

const previewSchema = z.object({
  serverUrl: z.string().trim().min(1).max(500),
  code: z.string().trim().min(6).max(20),
  profileId: z.string().trim().min(1).max(80).optional(),
});

const confirmSchema = z.object({
  previewId: z.string().trim().min(3).max(80),
  profileId: z.string().trim().min(1).max(80).optional(),
});

/**
 * A profile links only itself, except that a parent or administrator may link a
 * child in the same household. That is the parental authorization for a child's
 * Carribrary connection; a child cannot create one alone.
 */
function linkTarget(ctx: AuthContext, requested?: string) {
  const target = requested ? getProfile(requested) : ctx.profile;
  const row = target ? getProfileRow(target.id) : undefined;
  if (!target || !row || row.household_id !== ctx.household.id || !target.active || target.role === 'guest') {
    throw ApiError.notFound('That household profile is not available.');
  }
  if (target.id === ctx.profile.id) {
    if (target.role === 'child') {
      throw ApiError.forbidden('A parent or administrator must connect Carribrary for a child profile.');
    }
    return target;
  }
  if ((ctx.profile.role !== 'admin' && ctx.profile.role !== 'parent') || target.role !== 'child') {
    throw ApiError.forbidden('A parent or administrator can connect only a child profile.');
  }
  return target;
}

const progressSchema = z.object({
  entryId: z.string().trim().min(1).max(80),
  currentPage: z.number().int().min(0).max(100000),
  totalPages: z.number().int().min(0).max(100000).optional(),
  requestId: z.string().trim().min(8).max(128).optional(),
});

const coverParams = z.object({ entryId: z.string().trim().min(1).max(80) });
const loanCoverParams = z.object({ loanId: z.string().trim().min(1).max(80) });

export default async function readingRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  app.get('/api/reading', async (request) => {
    const ctx = reader(request);
    return syncReaderLink(ctx.profile.id, config);
  });

  app.post('/api/reading/link/preview', async (request) => {
    const ctx = reader(request);
    refuseSecretFields(request.body);
    const body = previewSchema.parse(request.body);
    const target = linkTarget(ctx, body.profileId);
    return previewReaderLink(
      { profileId: target.id, householdId: ctx.household.id, profileName: target.displayName },
      { serverUrl: body.serverUrl, code: body.code },
      config,
    );
  });

  app.post('/api/reading/link', async (request) => {
    const ctx = reader(request);
    refuseSecretFields(request.body);
    const body = confirmSchema.parse(request.body);
    const target = linkTarget(ctx, body.profileId);
    return confirmReaderLink({ profileId: target.id, householdId: ctx.household.id }, body.previewId, config);
  });

  app.delete('/api/reading/link', async (request) => {
    const ctx = reader(request);
    return disconnectReaderLink(ctx.profile.id, config);
  });

  app.post('/api/reading/sync', async (request) => {
    const ctx = reader(request);
    return syncReaderLink(ctx.profile.id, config, true);
  });

  app.post('/api/reading/progress', async (request) => {
    const ctx = reader(request);
    const body = progressSchema.parse(request.body);
    return updateReadingProgress(ctx.profile.id, body, config);
  });

  // Covers and the library mark are fetched by this server, not the browser:
  // the page keeps a same-origin image policy and no third party sees the
  // reader's IP address. Both are scoped to the signed-in profile's own link.
  app.get('/api/reading/cover/:entryId', async (request, reply) => {
    const ctx = reader(request);
    const { entryId } = coverParams.parse(request.params);
    const image = await readingCover(ctx.profile.id, entryId);
    // A cover is reading data. The server keeps its own bounded copy, but the
    // browser must not store the private shelf in its cache.
    return reply.header('Cache-Control', 'no-store').type(image.contentType).send(image.body);
  });

  app.get('/api/reading/loan-cover/:loanId', async (request, reply) => {
    const ctx = reader(request);
    const { loanId } = loanCoverParams.parse(request.params);
    const image = await readingLoanCover(ctx.profile.id, loanId);
    return reply.header('Cache-Control', 'no-store').type(image.contentType).send(image.body);
  });

  app.get('/api/reading/library-icon', async (request, reply) => {
    const ctx = reader(request);
    const image = await readingLibraryIcon(ctx.profile.id);
    return reply.header('Cache-Control', 'private, max-age=3600').type(image.contentType).send(image.body);
  });
}
