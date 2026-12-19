import { createHash } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { requestBoundary } from './request-boundary.js';

/**
 * A stable fingerprint for one browser on its current network path.
 *
 * A kiosk tablet can clear its site data and lose the screen key and session
 * cookie. The server uses this fingerprint to find the same locked tablet
 * again: the client address and the platform/browser name survive that reset,
 * while browser version numbers are removed so an update does not break the
 * lock. Other devices on the network normally have another address or browser
 * name, so they stay unlocked. A locked session saves this fingerprint too, so
 * a later network address change keeps the lock for that session.
 */
export function kioskDeviceFingerprint(request: FastifyRequest): string {
  const boundary = requestBoundary(request);
  const agent = String(request.headers['user-agent'] ?? '')
    .toLowerCase()
    .replace(/\d+(?:[._]\d+)*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
  return createHash('sha256').update(`${boundary.clientIp}|${agent}`).digest('hex');
}

/**
 * Routes a locked tablet still needs to show Kiosk Studio.
 *
 * Everything else, including Settings, the dashboard, profiles, album
 * management and the device settings write, stays refused by the server until
 * a parent unlocks the tablet from another device.
 */
const LOCKED_GET_PATHS = new Set([
  '/api/bootstrap',
  '/api/branding',
  '/api/sync/state',
  '/api/sync/stream',
  '/api/kiosk/studio',
  '/api/kiosk/me',
  '/api/frame/device',
  '/api/frame/slideshow',
  '/api/display-effects',
  '/api/weather',
  '/api/alerts',
  '/api/recipes',
]);

const LOCKED_GET_PATTERNS = [
  /^\/api\/recipes\/[^/]+$/,
  /^\/api\/recipes\/[^/]+\/photo$/,
];

const LOCKED_POST_PATTERNS = [
  /^\/api\/assignments\/[^/]+\/status$/,
  /^\/api\/groceries\/items\/[^/]+\/toggle$/,
];

export function kioskLockedRouteAllowed(method: string, url: string): boolean {
  const path = url.split('?')[0] ?? '';
  if (method === 'GET' || method === 'HEAD') {
    return LOCKED_GET_PATHS.has(path) || LOCKED_GET_PATTERNS.some((pattern) => pattern.test(path));
  }
  if (method === 'POST') {
    return LOCKED_POST_PATTERNS.some((pattern) => pattern.test(path));
  }
  return false;
}
