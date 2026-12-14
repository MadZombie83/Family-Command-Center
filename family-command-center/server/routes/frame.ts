import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { requireAuth, assertSameOrigin } from '../auth/guards.js';
import { FAMILY_READ_ONLY_MESSAGE } from '../auth/tv-family-policy.js';
import { requestBoundary } from '../auth/request-boundary.js';
import { ApiError } from '../lib/http.js';
import { commit } from '../http/helpers.js';
import { getSettings } from '../services/household.js';
import { FRAME_MAX_BYTES } from '../../shared/frame.js';
import {
  addGuestPhoto,
  addPhoto,
  albumView,
  createAlbum,
  createInvite,
  deleteAlbum,
  deviceSettings,
  guestView,
  listAlbums,
  listInvites,
  listScreens,
  photoFile,
  removePhoto,
  revokeInvite,
  saveDeviceSettings,
  setPhotoStatus,
  slideshow,
  updateAlbum,
} from '../services/frame.js';

/**
 * Family Frame.
 *
 * Two audiences share this file. A household member manages albums, handles the
 * photos and creates upload links. An invited relative has no session: their
 * token reaches two public endpoints that add a photo and answer with nothing
 * else — no album, no photo list, no household data.
 */

const nameSchema = z.object({ name: z.string().trim().min(1).max(60) });
const albumPatchSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  approvalRequired: z.boolean().optional(),
});
const inviteSchema = z.object({ label: z.string().trim().max(60).optional() });
const deviceSchema = z.object({
  key: z.string().trim().min(1).max(80),
  name: z.string().trim().max(40).optional(),
  albumId: z.string().trim().max(80).nullable().optional(),
  startOnPhotos: z.boolean().optional(),
  idleMinutes: z.number().int().min(0).max(240).optional(),
  slideshowSeconds: z.number().int().min(5).max(120).optional(),
  interactionMode: z.enum(['display', 'remote', 'touch']).optional(),
  pinInput: z.enum(['physical', 'keypad', 'hybrid']).optional(),
});
const idSchema = z.object({ id: z.string().min(1).max(80) });
const tokenSchema = z.object({ token: z.string().min(20).max(80) });

/** Albums are household management, not a child's, guest's or family TV's toy. */
function manager(request: Parameters<typeof requireAuth>[0]) {
  const ctx = requireAuth(request);
  // The shared family session keeps the approving parent's role, so the role
  // alone cannot authorize album management. The route policy already refuses
  // it; this keeps a future frame route from bypassing that decision.
  if (ctx.tvFamilyMode) throw ApiError.forbidden(FAMILY_READ_ONLY_MESSAGE);
  if (ctx.profile.role !== 'admin' && ctx.profile.role !== 'parent') {
    throw ApiError.forbidden('Only a parent can change the family albums.');
  }
  return ctx;
}

// A guest has no session. Limit the damage a leaked link can do.
const guestHits = new Map<string, { count: number; resetAt: number }>();
function tooManyGuestUploads(key: string): boolean {
  const now = Date.now();
  const entry = guestHits.get(key);
  if (!entry || entry.resetAt < now) {
    guestHits.set(key, { count: 1, resetAt: now + 60 * 60_000 });
    return false;
  }
  entry.count += 1;
  return entry.count > 60;
}

function rawImage(request: { headers: Record<string, unknown>; body: unknown }): Buffer {
  const type = String(request.headers['content-type'] ?? '').split(';')[0];
  if (type !== 'image/jpeg' && type !== 'image/png') {
    throw ApiError.badRequest('Upload a JPEG or PNG photo.');
  }
  if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
    throw ApiError.badRequest('The photo did not arrive. Try again.');
  }
  if (request.body.length > FRAME_MAX_BYTES) {
    throw ApiError.badRequest('That photo is too large. The limit is 12 MB.');
  }
  return request.body;
}

export default async function frameRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  // Photos arrive as raw bytes so a phone can send the file unchanged and no
  // multipart parser is needed. The route-level limit is just above the cap.
  app.addContentTypeParser(['image/jpeg', 'image/png'], { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body);
  });
  const uploadLimit = { bodyLimit: FRAME_MAX_BYTES + 2048 };

  /* ------------------------------- household ------------------------------- */

  app.get('/api/frame/albums', async (request) => {
    const ctx = manager(request);
    return { albums: listAlbums(ctx.household.id) };
  });

  app.post('/api/frame/albums', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = manager(request);
    // A locked TV may make the very first album, so a family can start the
    // frame from the television itself. Every later album needs a phone.
    const tvLocked = ctx.device === 'tv' && (getSettings().tvReadOnly || ctx.tvViewerMode);
    if (tvLocked && listAlbums(ctx.household.id).length > 0) {
      throw new ApiError(403, 'tv_read_only', 'TV mode is view-only. Make changes from a phone or computer.');
    }
    const body = nameSchema.parse(request.body);
    const album = createAlbum(ctx.household.id, body.name, ctx.profile.id);
    commit(['frame'], ctx.profile.id);
    reply.code(201);
    return album;
  });

  app.patch('/api/frame/albums/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = manager(request);
    const { id } = idSchema.parse(request.params);
    const body = albumPatchSchema.parse(request.body);
    const album = updateAlbum(ctx.household.id, id, body);
    commit(['frame'], ctx.profile.id);
    return album;
  });

  app.delete('/api/frame/albums/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = manager(request);
    const { id } = idSchema.parse(request.params);
    deleteAlbum(ctx.household.id, id, config);
    commit(['frame'], ctx.profile.id);
    return { ok: true };
  });

  app.get('/api/frame/albums/:id', async (request) => {
    const ctx = manager(request);
    const { id } = idSchema.parse(request.params);
    return albumView(ctx.household.id, id);
  });

  app.post('/api/frame/albums/:id/photos', uploadLimit, async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = manager(request);
    const { id } = idSchema.parse(request.params);
    const photo = addPhoto({
      householdId: ctx.household.id,
      albumId: id,
      bytes: rawImage(request),
      config,
    });
    commit(['frame'], ctx.profile.id);
    reply.code(201);
    return photo;
  });

  app.delete('/api/frame/photos/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = manager(request);
    const { id } = idSchema.parse(request.params);
    removePhoto(ctx.household.id, id, config);
    commit(['frame'], ctx.profile.id);
    return { ok: true };
  });

  app.post('/api/frame/photos/:id/approve', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = manager(request);
    const { id } = idSchema.parse(request.params);
    const photo = setPhotoStatus(ctx.household.id, id, 'approved');
    commit(['frame'], ctx.profile.id);
    return photo;
  });

  app.post('/api/frame/photos/:id/reject', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = manager(request);
    const { id } = idSchema.parse(request.params);
    removePhoto(ctx.household.id, id, config);
    commit(['frame'], ctx.profile.id);
    return { ok: true };
  });

  app.get('/api/frame/photos/:id/file', async (request, reply) => {
    const ctx = requireAuth(request);
    const { id } = idSchema.parse(request.params);
    const file = photoFile(ctx.household.id, id, config);
    reply.header('Cache-Control', 'private, max-age=86400');
    reply.header('Cross-Origin-Resource-Policy', 'same-origin');
    return reply.type(file.contentType).send(file.bytes);
  });

  // A relative outside the home needs the public address, not 127.0.0.1. When
  // the server has a public HTTPS origin, hand the finished link over.
  const withUrl = (invite: ReturnType<typeof listInvites>[number]) =>
    config.publicUrl ? { ...invite, url: `${config.publicUrl}/frame-upload/${invite.token}` } : invite;

  app.get('/api/frame/invites', async (request) => {
    const ctx = manager(request);
    return { invites: listInvites(ctx.household.id).map(withUrl) };
  });

  app.post('/api/frame/albums/:id/invites', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = manager(request);
    const { id } = idSchema.parse(request.params);
    const body = inviteSchema.parse(request.body ?? {});
    const invite = createInvite(ctx.household.id, id, body.label ?? '', ctx.profile.id);
    commit(['frame'], ctx.profile.id);
    reply.code(201);
    return withUrl(invite);
  });

  app.delete('/api/frame/invites/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = manager(request);
    const { id } = idSchema.parse(request.params);
    revokeInvite(ctx.household.id, id);
    commit(['frame'], ctx.profile.id);
    return { ok: true };
  });

  /* --------------------------------- screens -------------------------------- */

  // A TV asks with `screen=1`, which adds it to the household's screen list.
  app.get('/api/frame/device', async (request) => {
    const ctx = requireAuth(request);
    const query = z
      .object({
        key: z.string().trim().max(80).optional(),
        screen: z.enum(['0', '1']).optional(),
        name: z.string().trim().max(40).optional(),
      })
      .parse(request.query);
    if (!query.key) throw ApiError.badRequest('This screen has no settings key.');
    return deviceSettings(ctx.household.id, query.key, { register: query.screen === '1', name: query.name });
  });

  app.get('/api/frame/devices', async (request) => {
    const ctx = manager(request);
    return { screens: listScreens(ctx.household.id) };
  });

  app.put('/api/frame/device', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = manager(request);
    const body = deviceSchema.parse(request.body);
    // A TV may change its own album and name, but the household decides
    // whether that screen accepts remote or touch input. Allowing a TV session
    // to write the mode would let it unlock its own actions.
    if (ctx.device === 'tv') {
      const current = deviceSettings(ctx.household.id, body.key);
      const modeChanged = body.interactionMode !== undefined && body.interactionMode !== current.interactionMode;
      const pinChanged = body.pinInput !== undefined && body.pinInput !== current.pinInput;
      if (modeChanged || pinChanged) {
        throw new ApiError(403, 'tv_mode_locked', 'Change this TV\u2019s interaction mode or PIN method from a phone or computer.');
      }
    }
    const settings = saveDeviceSettings(ctx.household.id, body);
    commit(['frame'], ctx.profile.id);
    return settings;
  });

  app.get('/api/frame/slideshow', async (request) => {
    const ctx = requireAuth(request);
    const query = z
      .object({ key: z.string().trim().max(80).optional(), album: z.string().trim().max(80).optional() })
      .parse(request.query);
    return slideshow(ctx.household.id, { key: query.key, albumId: query.album });
  });

  /* ---------------------------------- guests -------------------------------- */

  app.get('/api/frame/invite/:token', async (request, reply) => {
    const { token } = tokenSchema.parse(request.params);
    reply.header('Cache-Control', 'no-store');
    return guestView(token);
  });

  app.post('/api/frame/invite/:token/photos', uploadLimit, async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const { token } = tokenSchema.parse(request.params);
    const ip = requestBoundary(request).clientIp;
    if (tooManyGuestUploads(`${ip}:${token.slice(0, 8)}`)) {
      reply.code(429);
      return { error: 'rate_limited', message: 'Too many uploads. Try again in an hour.' };
    }
    const photo = addGuestPhoto(token, rawImage(request), config);
    commit(['frame']);
    reply.code(201);
    return { ok: true, status: photo.status };
  });
}
