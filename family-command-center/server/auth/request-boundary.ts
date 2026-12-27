import { isIP } from 'node:net';
import { hostname } from 'node:os';
import type { FastifyRequest } from 'fastify';
import type { AppConfig } from '../config.js';
import { localHttpsOrigin } from '../config.js';
import { ApiError } from '../lib/http.js';

type RequestBoundary = {
  kind: 'local' | 'lan' | 'public' | 'invalid';
  scheme: 'http' | 'https';
  origin: string;
  clientIp: string;
};
const boundaries = new WeakMap<FastifyRequest, RequestBoundary>();
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function privateAddress(address: string): boolean {
  const ip = address.replace(/^::ffff:/i, '');
  if (isIP(ip) === 4) {
    const [first, second] = ip.split('.').map(Number);
    return first === 10 || (first === 192 && second === 168) ||
      (first === 172 && second >= 16 && second <= 31) || (first === 169 && second === 254);
  }
  return isIP(ip) === 6 && /^(?:f[cd]|fe[89ab])/i.test(ip);
}

function originFromAuthority(authority: string | undefined, scheme: 'http' | 'https'): URL | undefined {
  if (!authority || !/^(?:[a-z0-9.-]+|\[[a-f0-9:.]+\])(?::\d{1,5})?$/i.test(authority)) return;
  try {
    return new URL(`${scheme}://${authority}`);
  } catch {
    return;
  }
}

export function publicAccessOrigins(config: AppConfig): Set<string> {
  const origins = new Set<string>();
  if (config.httpsDomain) {
    origins.add(`https://${config.httpsDomain}`);
    origins.add(`https://${config.httpsDomain}:${config.httpsPort}`);
  }
  if (config.sharedHttpsDomain) origins.add(`https://${config.sharedHttpsDomain}`);
  const configured = invitationOrigin(config);
  if (configured) origins.add(configured);
  return origins;
}

/** Separate LAN-only HTTPS origins. These never become public origins. */
export function localHttpsOrigins(config: AppConfig): Set<string> {
  const origins = new Set<string>();
  const origin = localHttpsOrigin(config);
  if (origin) origins.add(origin);
  return origins;
}

function lanClientAddress(address: string): boolean {
  const normalized = address.toLowerCase();
  if (normalized === '::1' || /^127\./.test(normalized) || /^::ffff:127\./.test(normalized)) return true;
  return privateAddress(normalized);
}

export function invitationOrigin(config: AppConfig): string | undefined {
  try {
    const url = new URL(config.publicUrl);
    if (url.protocol === 'https:' && !url.username && !url.password &&
        url.pathname === '/' && !url.search && !url.hash && !url.host.endsWith('.')) return url.origin;
  } catch {
    // Local-only servers may have no configured public origin.
  }
}

export function classifyRequest(request: FastifyRequest, config: AppConfig, publicOrigins: Set<string>): RequestBoundary {
  const peer = request.socket.remoteAddress ?? '';
  const headers = request.headers;
  const proxyHeaders = Object.keys(headers).some((name) => name.startsWith('x-forwarded-') ||
    name === 'forwarded' || name === 'x-carribrary-shared-https');
  const localPeer = loopback.has(peer);
  const plain = originFromAuthority(headers.host, 'http');
  const forwarded = originFromAuthority(headers.host, 'https');
  const invalid: RequestBoundary = { kind: 'invalid', scheme: 'http', origin: '', clientIp: peer };
  if (!plain || !forwarded) return invalid;
  const localOrigins = localHttpsOrigins(config);
  const publicForwarded = publicOrigins.has(forwarded.origin);
  const localForwarded = !publicForwarded && localOrigins.has(forwarded.origin);

  if (proxyHeaders || publicForwarded || localForwarded) {
    const forwardedHost = typeof headers['x-forwarded-host'] === 'string'
      ? originFromAuthority(headers['x-forwarded-host'], 'https') : undefined;
    const source = headers['x-forwarded-for'];
    const sharedMarker = headers['x-carribrary-shared-https'];
    if (publicForwarded) {
      // Caddy sets these three forwarding headers itself. Its upstream must be on
      // this machine, and each public authority must be explicitly configured.
      if (!(config.trustProxy || config.httpsDomain || config.sharedHttpsDomain) || !localPeer ||
          headers['x-forwarded-proto'] !== 'https' ||
          forwardedHost?.origin !== forwarded.origin || typeof source !== 'string' || !isIP(source) ||
          (sharedMarker !== undefined && (sharedMarker !== '1' || forwarded.hostname !== config.sharedHttpsDomain))) {
        return invalid;
      }
      return { kind: 'public', scheme: 'https', origin: forwarded.origin, clientIp: source };
    }
    if (localForwarded) {
      // The separate LAN Caddy child is the only trusted sender for this exact
      // origin. A public client address means a router forward or other fault.
      if (config.lanAccess === false || !localPeer || headers['x-forwarded-proto'] !== 'https' ||
          forwardedHost?.origin !== forwarded.origin || typeof source !== 'string' ||
          !isIP(source) || !lanClientAddress(source) || sharedMarker !== undefined) {
        return invalid;
      }
      return { kind: 'lan', scheme: 'https', origin: forwarded.origin, clientIp: source };
    }
    return invalid;
  }

  const port = Number(plain.port || 80);
  const internalPort = config.port;
  const actualPort = request.socket.localPort;
  const devPort = config.devWebPort;
  const host = plain.hostname.replace(/^\[|\]$/g, '');
  const localHost = host === 'localhost' || loopback.has(host);
  if (localPeer && localHost && (port === internalPort || port === actualPort || port === devPort)) {
    return { kind: 'local', scheme: 'http', origin: plain.origin, clientIp: peer };
  }
  const machine = hostname().toLowerCase();
  if ((localPeer || privateAddress(peer)) && port === internalPort &&
      (privateAddress(host) || host === machine || host === `${machine}.local` ||
       config.allowedOrigins.includes(plain.origin))) {
    return { kind: 'lan', scheme: 'http', origin: plain.origin, clientIp: peer };
  }
  return invalid;
}

export function rememberBoundary(request: FastifyRequest, boundary: RequestBoundary): void {
  boundaries.set(request, boundary);
}

export function requestBoundary(request: FastifyRequest): RequestBoundary {
  const boundary = boundaries.get(request);
  if (!boundary) throw new Error('Request boundary was not established');
  return boundary;
}

export function requireLocalSetup(request: FastifyRequest): void {
  const { kind, origin } = requestBoundary(request);
  if (kind !== 'local' || (request.headers.origin && request.headers.origin !== origin)) {
    throw ApiError.forbidden('Open FCC at localhost on the computer running the server.');
  }
}

/** The server process started here; the first-run setup window counts from it. */
const startedAt = Date.now();

/**
 * Whether a home-network device may finish first-run setup.
 *
 * Setup runs once, and only while the household is empty. The window keeps the
 * open door short: after it closes, setup from a phone is refused until the
 * server is restarted. A client on the server computer is always allowed.
 */
export function lanSetupOpen(minutes: number, now = Date.now(), started = startedAt): boolean {
  if (!(minutes > 0)) return false;
  return now - started < minutes * 60_000;
}

/**
 * First-run setup may be finished from the server computer or, during the
 * setup window, from a phone on the same home network. Public requests never
 * reach setup. After the household exists the setup route answers 409.
 */
export function requireSetupAccess(request: FastifyRequest, config: Pick<AppConfig, 'lanSetupMinutes'>): void {
  const { kind, origin } = requestBoundary(request);
  if (request.headers.origin && request.headers.origin !== origin) {
    throw ApiError.forbidden('Open FCC on the server address you typed.');
  }
  if (kind === 'local') return;
  if (kind === 'lan') {
    if (lanSetupOpen(config.lanSetupMinutes)) return;
    throw ApiError.forbidden(
      'The setup window has closed. Restart FCC on the server computer, then finish setup within the first hour.',
    );
  }
  throw ApiError.forbidden('Open FCC at localhost on the computer running the server.');
}

/** A home-network request that may see the setup screen on an empty server. */
export function setupScreenAllowed(request: FastifyRequest, config: Pick<AppConfig, 'lanSetupMinutes'>): boolean {
  const { kind } = requestBoundary(request);
  return kind === 'local' || (kind === 'lan' && lanSetupOpen(config.lanSetupMinutes));
}
