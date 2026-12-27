import { createHash } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { requestBoundary } from './request-boundary.js';

/**
 * A stable fingerprint for the device at a network address.
 *
 * A kiosk tablet can clear its site data, lose the screen key and session
 * cookie, and change its browser name or user agent. The client address is
 * the part the browser cannot change, so the server uses only that address.
 * A locked session also saves this fingerprint, so a later network address
 * change keeps the lock for that session. Other devices on the home network
 * have another address and stay unlocked.
 */
export function kioskDeviceFingerprint(request: FastifyRequest): string {
  const boundary = requestBoundary(request);
  // The v2 prefix marks a network-only fingerprint. Older rows may hold a
  // hash that also included the browser name.
  return `v2:${createHash('sha256').update(boundary.clientIp).digest('hex')}`;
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
