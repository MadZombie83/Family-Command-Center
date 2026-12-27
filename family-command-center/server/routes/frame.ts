import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { requireAuth, assertSameOrigin } from '../auth/guards.js';
import { kioskDeviceFingerprint } from '../auth/kiosk-lock.js';
import { setSessionKioskFingerprint } from '../auth/session.js';
import { FAMILY_READ_ONLY_MESSAGE } from '../auth/tv-family-policy.js';
import { requestBoundary } from '../auth/request-boundary.js';
import { ApiError } from '../lib/http.js';
import { commit } from '../http/helpers.js';
import { getSettings } from '../services/household.js';
import { run } from '../db.js';
import { noteAttempt } from '../lib/rate-limit.js';
import {
  FRAME_MAX_PHOTO_BYTES_CAP,
  FRAME_PHOTO_BUNDLE_TYPE,
  parseFramePhotoBundle,
  type FramePhotoVariant,
} from '../../shared/frame.js';
import {
  addGuestPhoto,
  addPhoto,
  albumView,
  createAlbum,
  createInvite,
  deleteAlbum,
  deleteScreen,
  deviceSettings,
  frameStorageView,
  guestUploadLink,
  guestView,
  isKioskLocked,
  listAlbums,
  listInvites,
  listScreens,
  photoFile,
  removePhoto,
  revokeInvite,
  saveDeviceSettings,
  saveFrameStorageSettings,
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
  kioskLocked: z.boolean().optional(),
});
const idSchema = z.object({ id: z.string().min(1).max(80) });
const screenKeySchema = z.object({ key: z.string().trim().min(1).max(80) });
const tokenSchema = z.object({ token: z.string().min(20).max(80) });

type FrameManagerAccess = 'household' | 'tv-albums' | 'tv-self';

/** Albums are household management, not a child's, guest's or TV's toy. */
function manager(
  request: Parameters<typeof requireAuth>[0],
  access: FrameManagerAccess = 'household',
) {
  const ctx = requireAuth(request);
  // The shared family session keeps the approving parent's role, so the role
  // alone cannot authorize album management. The route policy already refuses
  // it; this keeps a future frame route from bypassing that decision.
  if (ctx.tvFamilyMode) throw ApiError.forbidden(FAMILY_READ_ONLY_MESSAGE);
  if (ctx.tvViewerMode && access !== 'tv-self') {
    throw ApiError.forbidden('This TV profile can only view Family Frame.');
  }
  if (ctx.device === 'tv' && access === 'household') {
    throw ApiError.forbidden('Manage Family Frame from a signed-in phone or computer.');
  }
  if (ctx.profile.role !== 'admin' && ctx.profile.role !== 'parent') {
    throw ApiError.forbidden('Only a parent can change the family albums.');
  }
  return ctx;
}

// A guest has no session. Count uploads in the database, keyed by the
// validated link and client address, so invalid tokens cannot grow the table.
const GUEST_UPLOAD_LIMIT = 60;
const GUEST_UPLOAD_WINDOW_MS = 60 * 60_000;
function guestUploadKey(ip: string, token: string): string {
  const digest = createHash('sha256').update(token).digest('hex');
  return `frame-upload:${ip || 'unknown'}:${digest}`;
}

interface ParsedPhotoUpload {
  bytes: Buffer;
  displayBytes?: Buffer | null;
  thumbnailBytes?: Buffer | null;
}

function rawImage(request: { headers: Record<string, unknown>; body: unknown }): ParsedPhotoUpload {
  const type = String(request.headers['content-type'] ?? '').split(';')[0];
  if (type === FRAME_PHOTO_BUNDLE_TYPE) {
    if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
      throw ApiError.badRequest('The photo did not arrive. Try again.');
    }
    try {
      const bundle = parseFramePhotoBundle(request.body);
      return {
        bytes: Buffer.from(bundle.original),
        displayBytes: bundle.display ? Buffer.from(bundle.display) : null,
        thumbnailBytes: bundle.thumbnail ? Buffer.from(bundle.thumbnail) : null,
      };
    } catch (err) {
      throw ApiError.badRequest(err instanceof Error ? err.message : 'Upload a JPEG or PNG photo.');
    }
  }
  if (type !== 'image/jpeg' && type !== 'image/png') {
    throw ApiError.badRequest('Upload a JPEG or PNG photo.');
  }
  if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
    throw ApiError.badRequest('The photo did not arrive. Try again.');
  }
  if (request.body.length > FRAME_MAX_PHOTO_BYTES_CAP) {
    throw ApiError.badRequest('That photo is too large.');
  }
  return { bytes: request.body };
}

export default async function frameRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  // Photos arrive as raw bytes or in a small binary envelope with optimised
  // copies. No multipart parser is needed; the route-level limit is above the
  // largest configurable photo plus its display and thumbnail copies.
  app.addContentTypeParser(['image/jpeg', 'image/png', FRAME_PHOTO_BUNDLE_TYPE], { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body);
  });
  const uploadLimit = { bodyLimit: FRAME_MAX_PHOTO_BYTES_CAP + 16 * 1024 * 1024 };

  /* ------------------------------- household ------------------------------- */

  app.get('/api/frame/albums', async (request) => {
    const ctx = manager(request, 'tv-albums');
    return { albums: listAlbums(ctx.household.id) };
  });

  app.post('/api/frame/albums', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = manager(request, 'tv-albums');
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
    const upload = rawImage(request);
    const photo = addPhoto({
      householdId: ctx.household.id,
      albumId: id,
      bytes: upload.bytes,
      displayBytes: upload.displayBytes,
      thumbnailBytes: upload.thumbnailBytes,
      config,
    });
    commit(['frame'], ctx.profile.id);
    reply.code(201);
    return photo;
  });

  app.get('/api/frame/storage', async (request) => {
    const ctx = manager(request);
    return frameStorageView(ctx.household.id);
  });

  app.put('/api/frame/storage', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = manager(request);
    const body = z.object({
      maxPhotoBytes: z.number().int().optional(),
      maxTotalBytes: z.number().int().optional(),
    }).parse(request.body ?? {});
    const view = saveFrameStorageSettings(ctx.household.id, body);
    commit(['frame', 'settings'], ctx.profile.id);
    return view;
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
    const query = z.object({
      variant: z.enum(['original', 'display', 'thumbnail']).optional(),
    }).parse(request.query);
    const file = photoFile(ctx.household.id, id, config, (query.variant ?? 'original') as FramePhotoVariant, {
      approvedOnly: ctx.device === 'tv' || ctx.tvViewerMode || ctx.tvFamilyMode,
    });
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

  // A TV running Kiosk Studio asks with `screen=1`, which lists it as a kiosk
  // screen. A browser or tablet asking with `screen=1` only reads settings:
  // it joins the TV list only when it is locked into Kiosk Studio.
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
    // Bind older TV sessions to the first screen key they use, so deleting a
    // screen can sign them out with it.
    if (ctx.device === 'tv') {
      run('UPDATE sessions SET device_key = ? WHERE id = ? AND device_key IS NULL', query.key, ctx.sessionId);
    }
    return deviceSettings(ctx.household.id, query.key, {
      register: query.screen === '1',
      name: query.name,
      tvScreen: ctx.device === 'tv',
    });
  });

  app.get('/api/frame/devices', async (request) => {
    const managerCtx = manager(request);
    return { screens: listScreens(managerCtx.household.id) };
  });

  app.delete('/api/frame/devices/:key', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = manager(request);
    const { key } = screenKeySchema.parse(request.params);
    deleteScreen(ctx.household.id, key);
    commit(['frame', 'settings'], ctx.profile.id);
    return { ok: true };
  });

  app.put('/api/frame/device', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = manager(request, 'tv-self');
    const body = deviceSchema.parse(request.body);
    // A TV may change its own album and name, but the household decides
    // whether that screen accepts remote or touch input. Allowing a TV session
    // to write the mode would let it unlock its own actions.
    if (ctx.device === 'tv') {
      const current = deviceSettings(ctx.household.id, body.key);
      const modeChanged = body.interactionMode !== undefined && body.interactionMode !== current.interactionMode;
      const pinChanged = body.pinInput !== undefined && body.pinInput !== current.pinInput;
      const kioskChanged = body.kioskLocked !== undefined && body.kioskLocked !== current.kioskLocked;
      if (modeChanged || pinChanged || kioskChanged) {
        throw new ApiError(403, 'tv_mode_locked', 'Change this TV\u2019s interaction mode, PIN method or kiosk setting from a phone or computer.');
      }
    }
    const fingerprint = ctx.device === 'tv' ? undefined : kioskDeviceFingerprint(request);
    const settings = saveDeviceSettings(ctx.household.id, body, {
      tvScreen: ctx.device === 'tv',
      fingerprint,
    });
    // Remember the locked browser on this session too. A manager saving another
    // locked screen does not match the locked fingerprint, so it stays unlocked.
    if (settings.kioskLocked && ctx.device !== 'tv' && fingerprint && isKioskLocked(ctx.household.id, { fingerprint })) {
      setSessionKioskFingerprint(ctx.sessionId, fingerprint);
    }
    // The settings scope makes a locked tablet refresh its bootstrap and return
    // to the dashboard when a manager unlocks it from another device.
    commit(['frame', 'settings'], ctx.profile.id);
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
    // Check that the link exists before counting, so a random token is just 404.
    const link = guestUploadLink(token);
    const ip = requestBoundary(request).clientIp;
    if (!noteAttempt(guestUploadKey(ip, token), GUEST_UPLOAD_LIMIT, GUEST_UPLOAD_WINDOW_MS)) {
      reply.code(429);
      return { error: 'rate_limited', message: 'Too many uploads. Try again in an hour.' };
    }
    const upload = rawImage(request);
    const photo = addGuestPhoto(link, upload.bytes, config, {
      displayBytes: upload.displayBytes,
      thumbnailBytes: upload.thumbnailBytes,
    });
    commit(['frame']);
    reply.code(201);
    return { ok: true, status: photo.status, duplicate: photo.duplicate === true };
  });
}
