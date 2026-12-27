import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { APP_VERSION } from '../version.js';
import { get, run, tx } from '../db.js';
import { ApiError } from '../lib/http.js';
import { newId } from '../lib/ids.js';
import { isValidTimezone, nowIso } from '../lib/time.js';
import { defaultSettings, getHouseholdRow, householdExists, requireHouseholdRow } from '../services/household.js';
import { listProfiles, listProfileRows, permissionsFor, toProfile } from '../services/profiles.js';
import {
  clearAttempts,
  createSession,
  deleteProfileSessions,
  deleteSessionByToken,
  hashSecret,
  isLockedOut,
  noteFailedAttempt,
  serializeCookie,
  SESSION_COOKIE,
  setSessionKioskFingerprint,
  verifySecret,
} from '../auth/session.js';
import {
  assertSameOrigin,
  optionalAuth,
  requireAuth,
  houseToApi,
  sessionToken,
  type AuthContext,
} from '../auth/guards.js';
import { screenKeyFromRequest, tvDeviceKeyFromRequest, tvDevicePreferences } from '../auth/tv-interaction.js';
import { kioskDeviceFingerprint } from '../auth/kiosk-lock.js';
import { bindKioskFingerprint, isKioskLocked } from '../services/frame.js';
import { requestBoundary, requireSetupAccess, setupScreenAllowed } from '../auth/request-boundary.js';
import { browserAdmission, INVITATION_REQUIRED, transitionSignIn } from './household-access.js';
import { isHttpsRequest, isPublicRequest } from '../auth/guards.js';
import { commit } from '../http/helpers.js';
import { ensureTemplates } from '../services/trips.js';
import { ensureAssignments } from '../services/chores.js';
import { seedDemoData } from '../services/demo.js';
import { getSettings } from '../services/household.js';
import { MODULE_IDS, moduleStateFromActive } from '../../shared/modules.js';
import { brandingRev, getBranding } from '../services/branding.js';

const VERSION = APP_VERSION;
const UNKNOWN_PASSWORD = hashSecret('unavailable-profile');

function checkLogin(request: Parameters<typeof requestBoundary>[0], identifier: string, secret: string) {
  const boundary = requestBoundary(request);
  const remote = isPublicRequest(request);
  const profiles = listProfileRows().filter((profile) => profile.active === 1);
  const nameMatches = remote ? profiles.filter((profile) => profile.display_name === identifier) : [];
  const row = profiles.find((profile) => profile.id === identifier) ?? (nameMatches.length === 1 ? nameMatches[0] : undefined);
  const accountKey = `login:account:${row?.id ?? identifier}`;
  const ipKey = `login:ip:${boundary.clientIp}`;
  if (isLockedOut(accountKey) || (remote && isLockedOut(ipKey))) throw ApiError.tooMany();

  const passwordMatches = verifySecret(secret, row?.password_hash ?? (remote ? UNKNOWN_PASSWORD : null));
  if (!row || (!passwordMatches && (remote || !verifySecret(secret, row.pin_hash)))) {
    noteFailedAttempt(accountKey);
    if (remote) noteFailedAttempt(ipKey);
    throw new ApiError(401, 'invalid_credentials', 'The profile or credentials did not match');
  }
  clearAttempts(accountKey);
  return row;
}

export default async function setupRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  /* ------------------------------- bootstrap ------------------------------- */

  app.get('/api/bootstrap', async (request) => {
    const configured = householdExists();
    const ctx = optionalAuth(request);
    const boundary = requestBoundary(request);
    const remote = isPublicRequest(request);
    // A fresh server shows the setup screen to the server computer and, during
    // the first-run window, to a phone on the home network.
    if (!configured && !setupScreenAllowed(request, config)) {
      throw ApiError.forbidden(remote ? INVITATION_REQUIRED : 'The setup window has closed. Restart FCC on the server computer, then finish setup within the first hour.');
    }
    if (remote && !ctx) return { setupRequired: false, remoteSignIn: true, me: null };
    const household = configured ? houseToApi(requireHouseholdRow()) : null;
    const profiles = configured ? listProfiles() : [];
    const loginProfiles = listProfileRows().map((row) => ({
      id: row.id,
      displayName: row.display_name,
      avatar: row.avatar,
      color: row.color,
      role: row.role,
      hasPin: Boolean(row.pin_hash),
      hasPassword: Boolean(row.password_hash),
    }));
    // Before sign-in, a TV sends its screen key so the sign-in screen knows
    // whether to hide the keypad. That is a display preference, not access.
    // After sign-in, the mode comes from the TV session that was paired with
    // the screen; another header cannot change it.
    const screenKey = ctx ? null : tvDeviceKeyFromRequest(request);
    const screenPin = configured && screenKey
      ? tvDevicePreferences(requireHouseholdRow().id, screenKey).pinInput
      : 'hybrid' as const;
    const tvPreferences = ctx
      ? { interactionMode: ctx.tvInteractionMode, pinInput: ctx.tvPinInput }
      : { interactionMode: 'display' as const, pinInput: screenPin };
    // The server holds the tablet kiosk lock. A signed-in tablet is locked when
    // its screen key, saved session fingerprint or current device fingerprint
    // matches a locked row; a signed-out device from the same browser also sees
    // the locked state so its sign-in screen can say so. The header is never
    // the only proof, so clearing browser data cannot unlock the tablet.
    const householdId = configured ? requireHouseholdRow().id : '';
    const clientScreenKey = screenKeyFromRequest(request);
    const fingerprint = configured ? kioskDeviceFingerprint(request) : '';
    if (configured && ctx && ctx.kioskLocked && ctx.device !== 'tv' && fingerprint && !ctx.kioskFingerprint) {
      // Upgrade an older locked row that has no fingerprint yet, then remember
      // the browser on this session so a changed address keeps the lock.
      if (clientScreenKey) bindKioskFingerprint(householdId, clientScreenKey, fingerprint);
      if (isKioskLocked(householdId, { fingerprint })) {
        setSessionKioskFingerprint(ctx.sessionId, fingerprint);
      }
    }
    const kioskLocked = configured
      ? ctx
        ? ctx.kioskLocked
        : isKioskLocked(householdId, { fingerprint })
      : false;
    return {
      version: VERSION,
      serverTime: nowIso(),
      setupRequired: !configured,
      // An FCC OS appliance may shut the computer down from the screen.
      appliance: config.appliance,
      // Branding is fetched separately (it can be large); this revision tells a
      // client when that copy is stale.
      brandingRev: brandingRev(),
      brandingName: getBranding().appName,
      household,
      profiles: ctx?.tvViewerMode
        ? profiles.filter((profile) => profile.id === ctx.profile.id).map((profile) => ({...profile,email:null,notificationPrefs:{},permissions:{}}))
        : ctx?.tvFamilyMode
          ? profiles.map((profile) => ({...profile,email:null,notificationPrefs:{},permissions:{}}))
          : ctx
            ? profiles
            : profiles.map((profile) => ({
                id: profile.id,
                displayName: profile.displayName,
                avatar: profile.avatar,
                color: profile.color,
                role: profile.role,
                active: profile.active,
              })),
      tvViewerId: ctx?.tvViewerId ?? null,
      tvViewerMode: ctx?.tvViewerMode ?? false,
      tvFamilyMode: ctx?.tvFamilyMode ?? false,
      tvViewerAvailable: ctx?.tvViewerAvailable ?? true,
      loginProfiles,
      me: ctx?.profile ?? null,
      permissions: ctx?.permissions ?? null,
      device: ctx?.device ?? null,
      kioskLocked,
      tvInteractionMode: tvPreferences.interactionMode,
      tvPinInput: tvPreferences.pinInput,
      readOnly: ctx != null && ctx.device === 'tv' && (getSettings().tvReadOnly || ctx.tvViewerMode || ctx.tvFamilyMode),
      financesLocked:
        ctx != null && ctx.device === 'tv' && (ctx.tvFamilyMode || ctx.tvViewerMode || ctx.kind !== 'tv-unlocked' && getSettings().tvFinancePrivacy),
      capabilities: {
        sse: true,
        pwa: true,
        tizen: true,
        offlineQueue: true,
      },
      timezoneFallback: Intl.DateTimeFormat().resolvedOptions().timeZone,
      lanHost: request.headers.host ?? null,
    };
  });

  /* --------------------------------- setup --------------------------------- */

  const setupSchema = z.object({
    householdName: z.string().trim().min(1).max(80),
    timezone: z.string().trim().min(1).max(64),
    adminName: z.string().trim().min(1).max(40),
    password: z.string().min(8).max(200),
    pin: z
      .string()
      .regex(/^\d{4,8}$/)
      .optional()
      .or(z.literal('').transform(() => undefined)),
    loadSampleData: z.boolean().optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    /** Initial active module order; omitted means every default module. */
    modules: z.array(z.enum(MODULE_IDS)).max(MODULE_IDS.length).optional(),
  });

  app.post('/api/setup', async (request, reply) => {
    requireSetupAccess(request, config);
    if (householdExists()) throw new ApiError(409, 'already_setup', 'This server already has a household');
    const setupBoundary = requestBoundary(request);
    if (setupBoundary.kind === 'lan') {
      request.log.warn({ clientIp: setupBoundary.clientIp }, 'Household setup was completed from the home network');
    }
    const input = setupSchema.parse(request.body);
    if (!isValidTimezone(input.timezone)) throw ApiError.badRequest('That timezone is not recognised');
    const now = nowIso();
    const householdId = newId('hh');
    const adminId = newId('prf');

    const initialSettings = defaultSettings();
    if (input.modules) {
      const modules = moduleStateFromActive(input.modules);
      initialSettings.modules = modules;
      initialSettings.rewardsEnabled = modules.active.includes('rewards');
    }

    tx(() => {
      run(
        'INSERT INTO household (id, name, timezone, settings, created_at, rev) VALUES (?, ?, ?, ?, ?, 1)',
        householdId,
        input.householdName,
        input.timezone,
        JSON.stringify(initialSettings),
        now,
      );
      run(
        `INSERT INTO profiles (id, household_id, display_name, role, color, avatar, pin_hash, password_hash,
           permissions, notification_prefs, active, sort_order, created_at, updated_at, version)
         VALUES (?, ?, ?, 'admin', ?, '🏠', ?, ?, '{}', '{}', 1, 0, ?, ?, 1)`,
        adminId,
        householdId,
        input.adminName,
        input.color ?? '#3b82f6',
        input.pin ? hashSecret(input.pin) : null,
        hashSecret(input.password),
        now,
        now,
      );
      run(
        `INSERT INTO grocery_lists (id, household_id, name, store, kind, is_default, sort_order, created_at)
         VALUES (?, ?, 'Groceries', NULL, 'shopping', 1, 0, ?)`,
        newId('lst'),
        householdId,
        now,
      );
      ensureTemplates(householdId);
    });

    if (input.loadSampleData) {
      try {
        seedDemoData({ householdId, tz: input.timezone, adminId, adminName: input.adminName });
      } catch (err) {
        request.log.warn({ err }, 'sample data could not be loaded');
      }
    }

    const device = String(request.headers['x-fcc-device'] ?? 'web');
    const token = createSession(
      adminId,
      device,
      device === 'tv' ? 'tv' : 'password',
      config.sessionDays,
      null,
      device === 'tv' ? tvDeviceKeyFromRequest(request) : null,
    );
    reply.header(
      'Set-Cookie',
      serializeCookie(SESSION_COOKIE, token, {
        maxAgeSeconds: config.sessionDays * 86_400,
        secure: isHttpsRequest(request),
      }),
    );
    commit(['dashboard', 'profiles', 'groceries', 'settings', 'chores', 'trips'], adminId);
    return { ok: true, token, bootstrap: bootstrapFor(adminId) };
  });

  /* ---------------------------------- auth --------------------------------- */

  const loginSchema = z.object({
    profileId: z.string().trim().min(1).max(80),
    secret: z.string().min(1).max(200),
    device: z.enum(['web', 'mobile', 'tv', 'tablet']).optional(),
  });

  app.post('/api/auth/login', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const body = loginSchema.parse(request.body);
    const remote = isPublicRequest(request);
    const existing = optionalAuth(request);
    const admission = remote ? browserAdmission(request) ?? existing?.householdInvitationId ?? null : null;
    if (remote && !admission && !existing && !transitionSignIn()) throw ApiError.forbidden(INVITATION_REQUIRED);
    const row = checkLogin(request, body.profileId, body.secret);
    const fingerprint = kioskDeviceFingerprint(request);
    const lockedBrowser = isKioskLocked(row.household_id, { fingerprint });
    let device = body.device ?? (request.headers['x-fcc-device'] as string) ?? 'web';
    // A locked browser is a tablet even if it opens a TV address. Keeping it a
    // web session stops it from creating a new TV row while it signs in again.
    if (device === 'tv' && lockedBrowser) device = 'web';
    if (remote && device === 'tv') throw ApiError.forbidden('Connect this television by scanning its QR with a signed-in parent’s phone.');
    const token = createSession(
      row.id,
      device,
      device === 'tv' ? 'tv' : 'password',
      config.sessionDays,
      admission,
      device === 'tv' ? tvDeviceKeyFromRequest(request) : null,
      device !== 'tv' && lockedBrowser ? fingerprint : '',
    );
    reply.header(
      'Set-Cookie',
      serializeCookie(SESSION_COOKIE, token, {
        maxAgeSeconds: config.sessionDays * 86_400,
        secure: isHttpsRequest(request),
      }),
    );
    return { ok: true, token, bootstrap: bootstrapFor(row.id) };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    const token = sessionToken(request);
    if (token) deleteSessionByToken(token);
    reply.header('Set-Cookie', serializeCookie(SESSION_COOKIE, '', { maxAgeSeconds: 0, secure: isHttpsRequest(request) }));
    return { ok: true };
  });

  /** TV finance privacy: an adult enters their PIN to reveal money on screen. */
  app.post('/api/auth/tv-unlock', async (request, reply) => {
    if (isPublicRequest(request)) throw ApiError.forbidden('Unlock TV finances on the household network.');
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    const body = z.object({ secret: z.string().min(1).max(200), minutes: z.number().int().min(1).max(120).optional() }).parse(request.body);
    const candidates = listProfileRows().filter((p) => p.role === 'admin' || p.role === 'parent');
    // The limit belongs to the household and the client address, not to one
    // session. Signing in again on the television gives a new session ID, so
    // a per-session counter would let someone guess parent PINs without end.
    const boundary = requestBoundary(request);
    const householdKey = `tv-unlock:household:${ctx.household.id}`;
    const clientKey = `tv-unlock:client:${ctx.household.id}:${boundary.clientIp}`;
    if (isLockedOut(householdKey) || isLockedOut(clientKey)) throw ApiError.tooMany();
    const match = candidates.find(
      (p) => verifySecret(body.secret, p.pin_hash) || verifySecret(body.secret, p.password_hash),
    );
    if (!match) {
      noteFailedAttempt(householdKey);
      noteFailedAttempt(clientKey);
      throw new ApiError(401, 'invalid_credentials', 'That PIN does not match a parent profile');
    }
    clearAttempts(householdKey);
    clearAttempts(clientKey);
    const minutes = body.minutes ?? 15;
    run(
      "UPDATE sessions SET kind = 'tv-unlocked', expires_at = ? WHERE id = ?",
      new Date(Date.now() + minutes * 60_000).toISOString(),
      ctx.sessionId,
    );
    void reply;
    return { ok: true, unlockedBy: match.display_name, minutes };
  });

  app.post('/api/auth/lock', async (request) => {
    const ctx = requireAuth(request);
    if (ctx.device === 'tv') {
      run("UPDATE sessions SET kind = 'tv' WHERE id = ?", ctx.sessionId);
    }
    return { ok: true };
  });

  /** Change your own PIN/password. Requires the current secret. */
  app.post('/api/auth/credentials', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    const body = z
      .object({
        currentSecret: z.string().min(1).max(200),
        pin: z.string().regex(/^\d{4,8}$/).nullable().optional(),
        password: z.string().min(8).max(200).nullable().optional(),
      })
      .parse(request.body);
    const row = get<{ pin_hash: string | null; password_hash: string | null }>(
      'SELECT pin_hash, password_hash FROM profiles WHERE id = ?',
      ctx.profile.id,
    );
    if (!row) throw ApiError.unauthorized();
    const boundary = requestBoundary(request);
    const profileKey = `credentials:profile:${ctx.profile.id}`;
    const clientKey = `credentials:client:${ctx.household.id}:${boundary.clientIp}`;
    if (isLockedOut(profileKey) || isLockedOut(clientKey)) throw ApiError.tooMany();
    const valid = verifySecret(body.currentSecret, row.password_hash) || verifySecret(body.currentSecret, row.pin_hash);
    if (!valid) {
      noteFailedAttempt(profileKey);
      noteFailedAttempt(clientKey);
      throw new ApiError(401, 'invalid_credentials', 'Your current PIN or password did not match');
    }
    clearAttempts(profileKey);
    clearAttempts(clientKey);
    if (body.pin !== undefined) {
      run(
        'UPDATE profiles SET pin_hash = ?, updated_at = ?, version = version + 1 WHERE id = ?',
        body.pin ? hashSecret(body.pin) : null,
        nowIso(),
        ctx.profile.id,
      );
    }
    if (body.password !== undefined) {
      run(
        'UPDATE profiles SET password_hash = ?, updated_at = ?, version = version + 1 WHERE id = ?',
        body.password ? hashSecret(body.password) : null,
        nowIso(),
        ctx.profile.id,
      );
    }
    deleteProfileSessions(ctx.profile.id);
    commit(['profiles'], ctx.profile.id);
    return { ok: true, reauthRequired: true };
  });

  app.get('/api/auth/session', async (request) => {
    const ctx = optionalAuth(request);
    if (!ctx) return { authenticated: false };
    return {
      authenticated: true,
      me: ctx.profile,
      permissions: ctx.permissions,
      device: ctx.device,
      kind: ctx.kind,
      readOnly: ctx.device === 'tv' && (getSettings().tvReadOnly || ctx.tvViewerMode || ctx.tvFamilyMode),
      household: ctx.household,
    };
  });

  /** Switch profile on a shared device without signing the whole browser out. */
  app.post('/api/auth/switch', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    const remote = isPublicRequest(request);
    const admission = remote ? browserAdmission(request) ?? ctx.householdInvitationId : null;
    const body = loginSchema.parse(request.body);
    const row = checkLogin(request, body.profileId, body.secret);
    const fingerprint = kioskDeviceFingerprint(request);
    const lockedBrowser = isKioskLocked(ctx.household.id, { fingerprint });
    let device = body.device ?? ctx.device;
    if (device === 'tv' && lockedBrowser) device = 'web';
    if (remote && device === 'tv') throw ApiError.forbidden('Pair televisions on the household network.');
    const previous = sessionToken(request);
    const token = tx(() => {
      if (previous) deleteSessionByToken(previous);
      return createSession(
        row.id,
        device,
        device === 'tv' ? 'tv' : 'password',
        config.sessionDays,
        admission,
        device === 'tv' ? tvDeviceKeyFromRequest(request) : null,
        device !== 'tv' && lockedBrowser ? fingerprint : '',
      );
    });
    reply.header(
      'Set-Cookie',
      serializeCookie(SESSION_COOKIE, token, {
        maxAgeSeconds: config.sessionDays * 86_400,
        secure: isHttpsRequest(request),
      }),
    );
    return { ok: true, token, bootstrap: bootstrapFor(row.id) };
  });

  /* ------------------------------ server info ------------------------------ */

  app.get('/api/server', async (request) => {
    const ctx = requireAuth(request);
    const tz = ctx.household.timezone;
    ensureAssignments(tz, new Date().toISOString().slice(0, 10), new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10));
    return {
      version: VERSION,
      household: ctx.household,
      me: ctx.profile,
      permissions: ctx.permissions,
      device: ctx.device,
      kind: ctx.kind,
      tz,
      config: { sessionDays: config.sessionDays, databasePath: config.databasePath.replace(/^.*\//, '…/') },
      profiles: listProfiles(),
      hostedAt: request.headers.host ?? null,
    };
  });
}

/** Build the post-login payload directly from the profile, since the new
 *  session cookie is only in the response and not on the request yet. */
function bootstrapFor(profileId: string) {
  const row = get<Parameters<typeof toProfile>[0]>('SELECT * FROM profiles WHERE id = ?', profileId);
  if (!row) return null;
  const household = getHouseholdRow();
  if (!household) return null;
  return {
    me: toProfile(row),
    permissions: permissionsFor(row),
    household: houseToApi(household),
  };
}

export function permissionsOf(profileId: string) {
  const row = listProfileRows(true).find((p) => p.id === profileId);
  return row ? permissionsFor(row) : null;
}
