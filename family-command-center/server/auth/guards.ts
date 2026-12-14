import type { FastifyRequest } from 'fastify';
import type { Household, PermissionKey, Profile } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/permissions.js';
import { requestBoundary } from './request-boundary.js';
import { ApiError } from '../lib/http.js';
import { parseCookies, sessionForToken, touchSession, SESSION_COOKIE } from './session.js';
import {
  getHouseholdRow,
  getSettings,
  requireHouseholdRow,
  type HouseholdRow,
} from '../services/household.js';
import { getProfileRow, permissionsFor, toProfile } from '../services/profiles.js';
import type { TvInteractionMode, TvPinInputMode } from '../../shared/frame.js';
import { isTvInteractiveAction, tvDevicePreferences } from './tv-interaction.js';
import { FAMILY_READ_ONLY_MESSAGE, familyRouteAccess } from './tv-family-policy.js';

export interface AuthContext {
  profile: Profile;
  permissions: Record<PermissionKey, boolean>;
  household: Household;
  sessionId: string;
  householdInvitationId: string | null;
  device: string;
  kind: string;
  secure: boolean;
  tvViewerId: string | null;
  tvViewerMode: boolean;
  /** The shared family overview: authenticated TV, but no personal viewer. */
  tvFamilyMode: boolean;
  tvViewerAvailable: boolean;
  deviceOwnerId: string;
  /**
   * This TV session's configured interaction mode, read from the screen the
   * session was paired with. Phones and computers are 'display'.
   */
  tvInteractionMode: TvInteractionMode;
  /** This TV session's configured PIN entry preference. */
  tvPinInput: TvPinInputMode;
}

const cache = new WeakMap<FastifyRequest, AuthContext | null>();

export function isSecureRequest(request: FastifyRequest): boolean {
  return requestBoundary(request).kind === 'public';
}

export function houseToApi(row: HouseholdRow): Household {
  return {
    id: row.id,
    name: row.name,
    timezone: row.timezone,
    createdAt: row.created_at,
    settings: getSettings(),
    rev: row.rev,
  };
}

export function sessionToken(request: FastifyRequest): string | undefined {
  const cookies = parseCookies(request.headers.cookie);
  const fromCookie = cookies[SESSION_COOKIE];
  if (fromCookie) return fromCookie;
  // TV and native shells may not keep cookies; allow an explicit bearer token.
  const auth = request.headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7).trim();
  return undefined;
}

export function optionalAuth(request: FastifyRequest): AuthContext | null {
  if (cache.has(request)) return cache.get(request) ?? null;
  const token = sessionToken(request);
  if (!token) {
    cache.set(request, null);
    return null;
  }
  const session = sessionForToken(token);
  if (!session) {
    cache.set(request, null);
    return null;
  }
  const owner = getProfileRow(session.profile_id);
  if (!owner || owner.active !== 1) {
    cache.set(request, null);
    return null;
  }
  const tvViewerMode = session.device === 'tv' && session.tv_viewer_mode === 'profile';
  const tvFamilyMode = session.device === 'tv' && session.tv_viewer_mode === 'family';
  const viewer = tvViewerMode && session.tv_viewer_id ? getProfileRow(session.tv_viewer_id) : null;
  const tvViewerAvailable = !tvViewerMode || !!(viewer?.active && viewer.household_id === owner.household_id);
  const row = tvViewerMode && tvViewerAvailable && viewer ? viewer : owner;
  touchSession(session.id);
  const granted = permissionsFor(row);
  const permissions = { ...granted };
  // A TV session is bound to the screen that created it at PIN sign-in or QR
  // pairing. A session with no key, including one made before this release, is
  // display-only until it signs in again; a later header cannot claim a screen.
  const tvPreferences = session.device === 'tv'
    ? tvDevicePreferences(owner.household_id, session.device_key)
    : null;
  const tvInteractionMode = tvPreferences?.interactionMode ?? 'display';
  // A television is for watching the household, not administering it. Strip
  // every mutating permission for TV sessions while the household keeps the
  // optional TV editing lock on (the default). The request hook in app.ts also
  // blocks writes that do not go through requirePermission.
  //
  // An interactive TV keeps only the permissions its short action list needs:
  // ticking groceries and approving a waiting chore. Those actions belong to a
  // person, so a TV with nobody signed in gets neither. The kiosk uses the
  // approval permission only in its Chores panel; the router still refuses
  // every other write, so this is not a general unlock.
  const tvReadOnly = session.device === 'tv' && (getSettings().tvReadOnly || tvViewerMode);
  if (tvReadOnly) {
    for (const permission of PERMISSIONS) {
      if (permission.key !== 'view_finances' && permission.key !== 'view_recipes') permissions[permission.key] = false;
    }
    if (tvInteractionMode !== 'display' && tvViewerMode) {
      permissions.edit_groceries = granted.edit_groceries;
      permissions.approve_chores = granted.approve_chores;
    }
  }
  // The family overview is read-only even if the household turns the general
  // TV editing lock off. It may read family recipes and nothing else.
  if (tvFamilyMode) {
    for (const permission of PERMISSIONS) permissions[permission.key] = false;
    permissions.view_recipes = granted.view_recipes;
  }
  // Kiosk actions belong to a person. A TV with nobody signed in never gets
  // them, even if a household turns the general TV editing lock off.
  if (session.device === 'tv' && !tvViewerMode) {
    permissions.edit_groceries = false;
    permissions.approve_chores = false;
  }
  if (tvViewerMode) permissions.view_finances = false;
  if (!tvViewerAvailable) for (const key of Object.keys(permissions)) permissions[key as PermissionKey] = false;
  const ctx: AuthContext = {
    tvViewerMode, tvViewerId: session.tv_viewer_id, tvFamilyMode, tvViewerAvailable, deviceOwnerId: owner.id,
    profile: tvViewerMode || tvFamilyMode ? { ...toProfile(row), email:null, notificationPrefs:{}, permissions:{} } : toProfile(row),
    permissions,
    household: houseToApi(requireHouseholdRow()),
    sessionId: session.id,
    householdInvitationId: session.household_invite_id,
    device: session.device,
    kind: session.kind,
    secure: isSecureRequest(request),
    tvInteractionMode,
    tvPinInput: tvPreferences?.pinInput ?? 'hybrid',
  };
  cache.set(request, ctx);
  return ctx;
}

/** Throws 401 when unauthenticated, 409 when the household has never been set up. */
export function requireAuth(request: FastifyRequest): AuthContext {
  if (!getHouseholdRow()) {
    throw new ApiError(409, 'setup_required', 'Finish household setup to continue');
  }
  const ctx = optionalAuth(request);
  if (!ctx) throw ApiError.unauthorized();
  if (ctx.tvViewerMode) {
    const route = request.url.split('?')[0];
    // A signed-in viewer may read the household feed their own kiosk pages
    // render, plus their own day, the cookbook those pages show and the family
    // photos the kiosk shows. A recipe read is a GET only: every write stays
    // blocked below.
    const pageRead = request.method === 'GET'
      && (request.url.startsWith('/api/frame/') || request.url.startsWith('/api/recipes'));
    // A TV may still choose its own album and name. The frame route refuses a
    // mode or PIN change from a TV session, so this is not a self-unlock.
    const frameSelfEdit = request.method === 'PUT' && route === '/api/frame/device';
    const interactiveAction = ctx.tvInteractionMode !== 'display'
      && isTvInteractiveAction(request.method, request.url);
    // A person may tick their own chore on any TV, even when the screen is
    // otherwise passive. The route enforces ownership before it changes data.
    const ownChoreAction = request.method === 'POST'
      && /^\/api\/assignments\/[^/]+\/status$/.test(route);
    if (!['/api/tv/lock', '/api/tv/profiles', '/api/tv/profile', '/api/tv/me', '/api/tv/display', '/api/kiosk/studio', '/api/kiosk/me', '/api/sync/state', '/api/sync/stream', '/api/branding', '/api/weather', '/api/display-effects'].includes(route) &&
        !pageRead && !frameSelfEdit && !interactiveAction && !ownChoreAction) {
      throw ApiError.forbidden('This TV viewer can only access their personal display.');
    }
    if (!ctx.tvViewerAvailable && !['/api/tv/lock', '/api/tv/profiles', '/api/tv/profile', '/api/branding', '/api/sync/state', '/api/sync/stream', '/api/weather', '/api/display-effects'].includes(route)) {
      throw new ApiError(409, 'tv_profile_unavailable', 'Choose another TV profile.');
    }
  }
  if (ctx.tvFamilyMode && familyRouteAccess(request.method, request.url) === 'denied') {
    throw ApiError.forbidden(FAMILY_READ_ONLY_MESSAGE);
  }
  return ctx;
}

export function requirePermission(ctx: AuthContext, key: PermissionKey): void {
  if (!ctx.permissions[key]) {
    throw ApiError.forbidden(`The “${ctx.profile.displayName}” profile cannot do that (${key})`);
  }
}

/** Mutating requests must come from our own origin, which blocks CSRF. */
export function assertSameOrigin(request: FastifyRequest, extraOrigins: string[] = []): void {
  const origin = request.headers.origin;
  if (!origin) return;
  if (origin === requestBoundary(request).origin || extraOrigins.includes(origin)) return;
  throw new ApiError(403, 'bad_origin', 'This origin is not allowed to change household data');
}

export function canSeeFinances(ctx: AuthContext): boolean {
  return ctx.permissions.view_finances;
}

/** Shared TVs hide money until a parent unlocks the session with their PIN. */
export function financesLockedForDevice(ctx: AuthContext): boolean {
  if (ctx.tvFamilyMode || ctx.tvViewerMode || !ctx.permissions.view_finances) return true;
  if (ctx.device !== 'tv') return false;
  if (!getSettings().tvFinancePrivacy) return false;
  return ctx.kind !== 'tv-unlocked';
}
