import { householdExists } from './services/household.js';
import Fastify, { type FastifyInstance, type FastifyReply, LogController } from 'fastify';
import fastifyStatic from '@fastify/static';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ZodError } from 'zod';
import type { AppConfig } from './config.js';
import { ApiError } from './lib/http.js';
import { closeDatabase, migrate, openDatabase } from './db.js';
import { idempotencyLookup, idempotencyStore, isReplayablePath } from './http/helpers.js';
import { ensureDirs } from './config.js';
import { buildDashboard } from './services/dashboard.js';
import { listProfiles } from './services/profiles.js';
import { assertSameOrigin, isHttpsRequest, isPublicRequest, optionalAuth, requireAuth } from './auth/guards.js';
import { isTvInteractiveAction } from './auth/tv-interaction.js';
import { kioskLockedRouteAllowed } from './auth/kiosk-lock.js';
import { FAMILY_READ_ONLY_MESSAGE, familyRouteAccess } from './auth/tv-family-policy.js';
import { getSettings } from './services/household.js';
import { isModuleActive, moduleForApiPath } from '../shared/modules.js';
import { KIOSK_PREVIEW_QUERY } from '../shared/kiosk-studio.js';
import { closeAll } from './realtime/hub.js';
import { generateNotifications } from './services/notifications.js';
import { APP_VERSION } from './version.js';
import { migrateLegacyPushKey, setPushKeyFile, setPushSubject } from './services/push.js';

import setupRoutes from './routes/setup.js';
import eventRoutes from './routes/events.js';
import choreRoutes from './routes/chores.js';
import groceryRoutes from './routes/groceries.js';
import billRoutes from './routes/bills.js';
import tripRoutes from './routes/trips.js';
import profileRoutes from './routes/profiles.js';
import systemRoutes from './routes/system.js';
import pushRoutes from './routes/push.js';
import pairingRoutes from './routes/pairing.js';
import calendarFeedRoutes from './routes/calendar-feeds.js';
import calendarConnectionRoutes from './routes/calendar-connections.js';
import inviteRoutes from './routes/invites.js';
import brandingRoutes from './routes/branding.js';
import installationRoutes from './routes/installation.js';
import rewardRoutes from './routes/rewards.js';
import recipeRoutes from './routes/recipes.js';
import reelcipeSyncRoutes from './routes/reelcipe-sync.js';
import messageRoutes from './routes/messages.js';
import alertRoutes from './routes/alerts.js';
import readingRoutes from './routes/reading.js';
import frameRoutes from './routes/frame.js';
import householdAccessRoutes, { browserAdmission, INVITATION_REQUIRED, transitionSignIn } from './routes/household-access.js';
import { classifyRequest, publicAccessOrigins, rememberBoundary, requestBoundary } from './auth/request-boundary.js';
import { sendInvitationScript, sendPublicConnectScript, sendPublicWelcome } from './http/public-welcome.js';
import { sendDeviceConnectPage, sendDeviceConnectScript } from './http/device-connect.js';
import deviceConnectRoutes from './routes/device-connect.js';
import displayVisualRoutes from './routes/display-visuals.js';
import scenePackRoutes from './routes/scene-packs.js';
import tvProfileRoutes from './routes/tv-profiles.js';
import kioskRoutes from './routes/kiosk.js';
import connectionsRoutes from './routes/connections.js';
import { sendConnectPage, sendConnectScript } from './http/connect.js';

export interface BuildOptions {
  config: AppConfig;
  /** Override for tests: uses an in-memory or temporary database file. */
  databasePath?: string;
  serveStatic?: boolean;
  logger?: boolean;
  /** Test hook: observes every route as Fastify registers it. */
  onRoute?: (route: { method: string | string[]; url: string }) => void;
}

const PUBLIC_CAPABILITIES = new Set([
  '/api/device-connect/start',
  '/api/device-connect/status',
  '/api/device-connect/redeem',
  '/api/device-connect/inspect',
  '/api/device-connect/approve',
  '/api/health',
  '/api/household-access/redeem',
  '/api/invite/:token',
  '/api/invite/:token/rsvp',
  '/api/feed/:token/calendar.ics',
  // An invited relative uploads to one album and reads nothing back.
  '/api/frame/invite/:token',
  '/api/frame/invite/:token/photos',
  '/api/calendar/connections/oauth/:provider/callback',
  // A paired Reelcipe phone carries its own token, not a household session.
  '/api/reelcipe/pair',
  '/api/reelcipe/state',
  '/api/reelcipe/push',
  '/api/reelcipe/pull',
  '/api/reelcipe/recipes/:id/photo',
  '/api/reelcipe/*',
]);

const SIGN_IN_API = new Set(['/api/bootstrap', '/api/auth/login']);

const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

/** Session-only actions a TV may still take while the editing lock is on. */
const TV_SESSION_ACTIONS = new Set([
  '/api/auth/logout',
  '/api/auth/lock',
  '/api/tv/profile',
  '/api/tv/lock',
  '/api/auth/tv-unlock',
  // Family Frame is the one household feature a TV may set up for itself: it
  // only changes which album this screen shows, and the family should not have
  // to unlock household administration to see its photos. Album, photo and
  // invite changes stay behind the lock and still need a phone or computer.
  '/api/frame/device',
  // The very first album may be made on a locked TV; the route refuses a second
  // one while the lock is on.
  '/api/frame/albums',
]);

/**
 * The built app is entirely self-hosted: scripts, styles, fonts, API and the SSE
 * stream all come from this origin. Inline styles stay allowed because theme
 * tokens and layout values are written as style attributes; scripts do not need
 * an exception because the theme boot file is served from /theme-boot.js.
 */
function contentSecurityPolicy(frameAncestors: "'none'" | "'self'"): string {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${frameAncestors}`,
    "object-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
  ].join('; ');
}

const CONTENT_SECURITY_POLICY = contentSecurityPolicy("'none'");
/**
 * Kiosk Studio shows a saved kiosk page in a same-origin preview iframe. That
 * one document may be framed, and only by this origin; every other response
 * still refuses framing.
 */
const CONTENT_SECURITY_POLICY_PREVIEW = contentSecurityPolicy("'self'");

/**
 * A path that names a file the browser fetches, not an app route or an HTML
 * page. A missing file has to 404: answering with the shell hands the browser
 * HTML where it asked for an image, a script or a manifest, so the failure
 * hides behind a decode error instead of showing up as the missing file it is.
 * The path is decoded the way the static handler decodes it, so `%2E` is a dot.
 */
const HTML_PAGE = /\.html?$/i;
function isFilePath(url: string): boolean {
  const raw = url.split('?')[0] ?? '';
  let path = raw;
  try { path = decodeURIComponent(raw); } catch { /* keep malformed escapes as written */ }
  const trimmed = path.replace(/\/+$/, '');
  const name = trimmed.slice(trimmed.lastIndexOf('/') + 1);
  return name.includes('.') && !HTML_PAGE.test(name);
}

function sendNotFound(reply: FastifyReply) {
  return reply.code(404).type('text/plain; charset=utf-8').send('Not found');
}

export async function buildApp(options: BuildOptions): Promise<FastifyInstance> {
  const { config } = options;
  setPushSubject(config.pushSubject);
  ensureDirs(config);
  openDatabase({ filename: options.databasePath ?? config.databasePath });
  migrate();
  setPushKeyFile(path.join(config.dataDir, 'push-vapid.json'));
  migrateLegacyPushKey();

  const sharedHttpsDomain = config.sharedHttpsDomain;
  const boundaryConfig = { ...config };
  const publicOrigins = publicAccessOrigins(boundaryConfig);
  const replayKeys = new WeakMap<object, string>();
  const app = Fastify({
    logger: options.logger === false ? false : { level: config.logLevel },
    // Client IPs are resolved by our origin boundary from Caddy's forwarding
    // headers. Fastify must never infer a host or scheme from arbitrary headers.
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: 4 * 1024 * 1024,
  });
  if (options.onRoute) app.addHook('onRoute', (route) => options.onRoute?.(route));

  // Browsers, TVs and simple API clients often POST/DELETE with a JSON content
  // type and no body. Treat that as an empty object instead of a 400.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
    const text = typeof body === 'string' ? body.trim() : '';
    if (text === '') return done(null, {});
    try {
      done(null, JSON.parse(text));
    } catch {
      done(new ApiError(400, 'invalid_json', 'Request body is not valid JSON'), undefined);
    }
  });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    const boundary = classifyRequest(request, boundaryConfig, publicOrigins);
    rememberBoundary(request, boundary);
    const path = request.url.split('?')[0];
    const query = request.query as { kiosk?: string; preview?: string };
    const kioskPreview = (boundary.kind === 'local' || boundary.kind === 'lan')
      && (request.method === 'GET' || request.method === 'HEAD')
      && path === '/'
      && query.kiosk === KIOSK_PREVIEW_QUERY.kiosk
      && query.preview === KIOSK_PREVIEW_QUERY.preview;
    reply.header('X-Frame-Options', kioskPreview ? 'SAMEORIGIN' : 'DENY');
    reply.header('Content-Security-Policy', kioskPreview ? CONTENT_SECURITY_POLICY_PREVIEW : CONTENT_SECURITY_POLICY);
    const apiPath = request.routeOptions.url?.startsWith('/api/') || /^\/?api(?:[/%]|$)/i.test(path);
    if (apiPath) reply.header('Cache-Control', 'no-store');

    if (boundary.kind === 'invalid') {
      const status = path === '/api/shared-https-probe' ? 404 : 421;
      return reply.code(status).send({ error: 'unavailable', message: 'This address is unavailable.' });
    }
    if (isHttpsRequest(request)) reply.header('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');

    // Check the family policy in the first shared request hook, before any
    // route-level hook or body parsing. The auth guard repeats this check for
    // routes reached outside the normal request path.
    if (MUTATING.has(request.method) && request.url.startsWith('/api/')) {
      const family = optionalAuth(request);
      if (family?.tvFamilyMode && familyRouteAccess(request.method, request.url) === 'denied') {
        throw ApiError.forbidden(FAMILY_READ_ONLY_MESSAGE);
      }
    }

    if (MUTATING.has(request.method) && !request.url.startsWith('/api/reelcipe/')) {
      assertSameOrigin(request, boundary.kind === 'public' ? [] : config.allowedOrigins);
    }
    if (boundary.kind !== 'public') return;
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cache-Control', 'no-store');

    const reading = request.method === 'GET' || request.method === 'HEAD';
    if (reading && /^\/weather\/countryside-v1\/images\/(clear|cloudy|rain|snow)\/(dawn|day|dusk|night)\.webp$/.test(path)) return;
    if (reading && path === '/connect') return sendConnectPage(reply);
    if (reading && path === '/connect.js') return sendConnectScript(reply);
    if (reading && path === '/tv-connect') {
      if (optionalAuth(request)?.device === 'tv') return reply.redirect('/?tv=1');
      return sendDeviceConnectPage(reply);
    }
    if (reading && path === '/device-approve') return sendDeviceConnectPage(reply, true);
    if (reading && path === '/device-approve.js') return sendDeviceConnectScript(reply, true);
    if (reading && path === '/device-connect.js') return sendDeviceConnectScript(reply, false);
    if (reading && path === '/household-invite') return sendPublicWelcome(reply, true);
    if (reading && path === '/household-invite.js') return sendInvitationScript(reply);
    if (reading && path === '/public-connect.js') return sendPublicConnectScript(reply);
    const route = request.routeOptions.url ?? '';
    if (PUBLIC_CAPABILITIES.has(route)) return;
    if (route === '/api/setup' || route.startsWith('/api/pair/') && route !== '/api/pair/approve') {
      throw ApiError.forbidden(INVITATION_REQUIRED);
    }
    const current = optionalAuth(request);
    if (reading && path === '/' && (request.query as { tv?: string }).tv === '1' && current?.device !== 'tv') return sendDeviceConnectPage(reply);
    if (current) return;

    const admitted = browserAdmission(request) !== null;
    const transition = !admitted && transitionSignIn();
    if (apiPath) {
      if (SIGN_IN_API.has(route) && (admitted || transition)) return;
      if (admitted || transition) throw ApiError.unauthorized();
      throw new ApiError(403, 'invitation_required', INVITATION_REQUIRED);
    }
    if (!reading) throw ApiError.notFound();
    if (admitted || (transition && path === '/sign-in')) return;
    // Event guests can load the same compiled client with only their scoped
    // API capability. Dynamic branding, manifests and the SPA shell stay gated.
    if (/^\/invite\/[A-Za-z0-9_-]{43}$/.test(path) ||
        /^\/frame-upload\/[A-Za-z0-9_-]{43}$/.test(path) ||
        /^\/assets\/[A-Za-z0-9_.-]+\.(?:js|css|woff2?|png|svg|webp)$/.test(path) ||
        ['/theme-boot.js', '/sw.js', '/icons/icon-192.png'].includes(path)) return;
    if (isFilePath(path)) return sendNotFound(reply);
    // The welcome page offers sign-in whenever the household allows it, so the
    // button is present exactly when /sign-in and its APIs will answer.
    return sendPublicWelcome(reply, false, { signIn: transitionSignIn() });
  });

  // A tablet locked into Kiosk Studio is held there by the server, not only by
  // the screen. Settings, the dashboard and other routes stay closed even if
  // the browser clears its data, changes its screen key or opens a new address.
  app.addHook('preHandler', async (request) => {
    if (!householdExists()) return;
    const path = request.url.split('?')[0] ?? '';
    if (!path.startsWith('/api/')) return;
    const ctx = optionalAuth(request);
    if (!ctx?.kioskLocked) return;
    if (kioskLockedRouteAllowed(request.method, request.url)) return;
    throw new ApiError(
      403,
      'kiosk_locked',
      'This tablet is locked into Kiosk Studio. Unlock it from another device in Settings → Family Frame → TV screens.',
    );
  });

  app.addHook('preHandler', async (request, reply) => {
    if (!MUTATING.has(request.method) || !request.url.startsWith('/api/')) return;
    const path = request.url.split('?')[0];
    const ctx = optionalAuth(request);
    if (TV_SESSION_ACTIONS.has(path)) return;
    if (ctx?.device === 'tv' && (getSettings().tvReadOnly || ctx.tvViewerMode)) {
      const interactiveAction = ctx.tvViewerMode && ctx.tvInteractionMode !== 'display'
        && isTvInteractiveAction(request.method, request.url);
      // A signed-in person may tick their own chore on any TV. The chore route
      // checks ownership; the family overview has no viewer and stays blocked.
      const ownChoreAction = ctx.tvViewerMode && request.method === 'POST'
        && /^\/api\/assignments\/[^/]+\/status$/.test(path);
      if (!interactiveAction && !ownChoreAction) {
        throw new ApiError(403, 'tv_read_only', 'TV mode is view-only. Make changes from a phone or computer.');
      }
    }

    const key = request.headers['idempotency-key'];
    if (!ctx || typeof key !== 'string' || key.length < 8 || key.length > 128 || !isReplayablePath(path)) return;
    assertSameOrigin(request, config.allowedOrigins);
    const scopedKey = createHash('sha256')
      .update(JSON.stringify([ctx.sessionId, request.method, request.url, key])).digest('hex');
    replayKeys.set(request, scopedKey);
    const hit = idempotencyLookup(scopedKey);
    if (hit) return reply.code(hit.status).type('application/json').header('X-Idempotent-Replay', '1').send(hit.payload);
  });

  // A household-wide module switch turns off that module's API as well as its
  // navigation entry. Settings, setup, auth, dashboard, kiosk frames and sync
  // stay reachable so the household can turn the module back on. Weather is
  // intentionally unguarded because its settings panel still needs to save a
  // provider while the dashboard tile is turned off.
  app.addHook('preHandler', async (request) => {
    const path = request.url.split('?')[0] ?? '';
    if (!path.startsWith('/api/')) return;
    const owner = moduleForApiPath(path);
    if (!owner || !householdExists()) return;
    // Rewards keeps its existing feature-toggle route behaviour: reads answer
    // with enabled:false and writes refuse while rewardsEnabled is false.
    if (owner.id === 'rewards') return;
    const settings = getSettings();
    if (!isModuleActive(settings, owner.id)) {
      throw new ApiError(403, 'module_disabled', `${owner.name} is turned off in Modules.`);
    }
  });

  app.addHook('onSend', async (request, reply, payload) => {
    const key = replayKeys.get(request);
    if (!key || reply.statusCode >= 400 || typeof payload !== 'string') return payload;
    if (reply.getHeader('X-Idempotent-Replay')) return payload;
    try {
      idempotencyStore(key, optionalAuth(request)!.profile.id, reply.statusCode, payload);
    } catch {
      /* idempotency is best-effort */
    }
    return payload;
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError) {
      return reply.code(error.status).send({
        error: error.code,
        message: error.message,
        details: error.details,
        current: error.current,
      });
    }
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: 'validation_failed',
        message: error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '),
        details: error.issues,
      });
    }
    const err = error as Error & { statusCode?: number };
    if (err.statusCode && err.statusCode < 500) {
      return reply.code(err.statusCode).send({ error: 'bad_request', message: err.message });
    }
    request.log.error({ err: error }, 'unhandled request error');
    return reply.code(500).send({
      error: 'server_error',
      message: 'Something went wrong on the household server. Check the logs for details.',
    });
  });

  app.get('/api/health', async (request) => isPublicRequest(request)
    ? { ok: true }
    : { ok: true, version: APP_VERSION, time: new Date().toISOString() });

  app.get('/tv-connect', async (request, reply) => optionalAuth(request)?.device === 'tv'
    ? reply.redirect('/?tv=1') : sendDeviceConnectPage(reply));
  app.get('/device-approve', async (_request, reply) => sendDeviceConnectPage(reply, true));
  app.get('/device-approve.js', async (_request, reply) => sendDeviceConnectScript(reply, true));
  app.get('/device-connect.js', async (_request, reply) => sendDeviceConnectScript(reply, false));
  app.get('/connect', async (_request, reply) => sendConnectPage(reply));
  app.get('/connect.js', async (_request, reply) => sendConnectScript(reply));

  app.get('/api/shared-https-probe', async (request, reply) => {
    if (request.headers.host !== `127.0.0.1:${config.port}` ||
        request.socket.remoteAddress !== '127.0.0.1' ||
        request.headers['x-forwarded-for'] || request.headers['x-forwarded-host'] ||
        request.headers['x-forwarded-proto']) return reply.code(404).send();
    return {
      product: 'family-command-center',
      sharedHttpsOrigin: sharedHttpsDomain && householdExists() ? `https://${sharedHttpsDomain}` : null,
    };
  });

  app.get('/api/dashboard', async (request) => {
    const ctx = requireAuth(request);
    const profiles = listProfiles();
    const tz = ctx.household.timezone;
    try {
      generateNotifications(tz, ctx.household.id, profiles);
    } catch (err) {
      request.log.warn({ err }, 'notification generation failed');
    }
    const fullLists = (request.query as { fullLists?: string }).fullLists === '1';
    return buildDashboard(ctx, profiles, { fullLists });
  });

  await setupRoutes(app, config);
  await brandingRoutes(app, config);
  await installationRoutes(app, config);
  await eventRoutes(app, config);
  await choreRoutes(app, config);
  await groceryRoutes(app, config);
  await billRoutes(app, config);
  await tripRoutes(app, config);
  await profileRoutes(app, config);
  await systemRoutes(app, config);
  await pushRoutes(app, config);
  await pairingRoutes(app, config);
  await calendarFeedRoutes(app, config);
  await calendarConnectionRoutes(app, config);
  await inviteRoutes(app, config);
  await householdAccessRoutes(app, config);
  await deviceConnectRoutes(app, config);
  await connectionsRoutes(app, config);
  await tvProfileRoutes(app);
  await kioskRoutes(app);
  await displayVisualRoutes(app);
  await scenePackRoutes(app, config);
  await recipeRoutes(app);
  await reelcipeSyncRoutes(app, config);
  await rewardRoutes(app);
  await messageRoutes(app, config);
  await alertRoutes(app, config);
  await readingRoutes(app, config);
  await frameRoutes(app, config);

  if (options.serveStatic !== false && existsSync(config.webDistPath)) {
    await app.register(fastifyStatic, {
      root: config.webDistPath,
      prefix: '/',
      index: ['index.html'],
      setHeaders: (response, filePath) => {
        if (filePath.endsWith('index.html')) {
          if (requestBoundary(response.request).kind !== 'public') response.header('X-FCC-App-Shell', 'local');
          response.header('Cache-Control', 'no-store');
        } else if (filePath.endsWith('sw.js')) {
          response.header('Cache-Control', 'no-cache');
        }
      },
    });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'not_found', message: 'No such endpoint' });
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return reply.code(405).send({ error: 'method_not_allowed', message: 'Method not allowed' });
      }
      if (isFilePath(request.url.split('?')[0] ?? '')) {
        return sendNotFound(reply);
      }
      return reply.type('text/html').sendFile('index.html');
    });
  } else {
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'not_found', message: 'No such endpoint' });
      }
      if (isFilePath(request.url.split('?')[0] ?? '')) {
        return sendNotFound(reply);
      }
      return reply
        .code(200)
        .type('text/html')
        .send(
          '<!doctype html><meta charset="utf-8"><title>Family Command Center</title>' +
            '<body style="font-family:system-ui;background:#08122a;color:#e8f0ff;padding:3rem">' +
            '<h1>Family Command Center server is running</h1>' +
            '<p>The web client has not been built yet. Run <code>npm run build</code>, then restart the server.</p>' +
            '<p>During development open <a style="color:#60a5fa" href="http://localhost:5173">http://localhost:5173</a>.</p></body>',
        );
    });
  }

  app.addHook('onClose', async () => {
    closeAll();
    closeDatabase();
  });

  return app;
}
