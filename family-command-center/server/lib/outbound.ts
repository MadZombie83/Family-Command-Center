import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { request as httpRequest, type IncomingMessage, type RequestOptions } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';
import type { LookupAddress } from 'node:dns';
import { ApiError } from './http.js';

/**
 * Guards the addresses the server may fetch for a household-supplied link.
 *
 * Calendar subscriptions and CalDAV servers are typed by a family member, so
 * home-network and localhost addresses stay allowed on purpose. What never is
 * allowed is the link-local range: it holds the cloud metadata services
 * (169.254.169.254 and friends), which would hand out credentials, and nothing
 * a family calendar needs. Every redirect hop is checked too, because a public
 * calendar address can redirect to an address the household never typed.
 *
 * The checked address is also pinned for the actual connection. That stops a
 * DNS answer from changing between the safety check and the request.
 */
const neverAllowed = new BlockList();
for (const [address, prefix] of [
  ['169.254.0.0', 16], // link-local, includes 169.254.169.254
  ['168.63.129.16', 32], // Azure platform service
  ['100.100.100.200', 32], // Alibaba metadata service
] as const) {
  neverAllowed.addSubnet(address, prefix, 'ipv4');
}
neverAllowed.addSubnet('fe80::', 10, 'ipv6'); // IPv6 link-local
neverAllowed.addSubnet('fd00:ec2::', 64, 'ipv6'); // AWS IPv6 metadata

/** True when no outbound request may connect to this address. */
export function isBlockedOutboundAddress(address: string): boolean {
  const value = address.replace(/^\[|\]$/g, '');
  const family = isIP(value);
  if (family === 4) return neverAllowed.check(value, 'ipv4');
  if (family === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(value)?.[1];
    if (mapped) return neverAllowed.check(mapped, 'ipv4');
    return neverAllowed.check(value, 'ipv6');
  }
  return true;
}

function outboundProtocol(url: URL): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw ApiError.badRequest('Only http:// and https:// addresses can be read.');
  }
}

async function resolveOutbound(url: URL): Promise<LookupAddress[]> {
  outboundProtocol(url);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const family = isIP(host);
  if (family) return [{ address: host, family }];
  let addresses: LookupAddress[];
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw ApiError.badRequest('That address could not be resolved.');
  }
  return addresses;
}

/**
 * Refuses a URL that points at link-local space, including a hostname that
 * resolves there. Tests and callers use this for an early check; safeFetch
 * repeats the check and pins the resolved address for its connection.
 */
export async function assertSafeOutbound(url: URL): Promise<void> {
  outboundProtocol(url);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addresses: string[];
  if (isIP(host)) {
    addresses = [host];
  } else {
    try {
      addresses = (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address);
    } catch {
      return;
    }
  }
  if (!addresses.length || addresses.some(isBlockedOutboundAddress)) {
    throw ApiError.badRequest('That address is on the link-local network and cannot be read.');
  }
}

async function pinnedDestination(url: URL): Promise<LookupAddress> {
  const addresses = await resolveOutbound(url);
  if (!addresses.length || addresses.some((entry) => isBlockedOutboundAddress(entry.address))) {
    throw ApiError.badRequest('That address is on the link-local network and cannot be read.');
  }
  return addresses.find((entry) => entry.family === 4) ?? addresses[0]!;
}

function bodyBytes(body: RequestInit['body']): Buffer | undefined {
  if (body == null) return undefined;
  if (typeof body === 'string') return Buffer.from(body);
  if (body instanceof URLSearchParams) return Buffer.from(body.toString());
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  throw ApiError.badRequest('That request body is not supported.');
}

function requestHeaders(headersInit?: RequestInit['headers']): Headers {
  const headers = new Headers(headersInit);
  headers.delete('host');
  headers.delete('content-length');
  return headers;
}

function responseHeaders(raw: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(raw.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(name, item);
    } else {
      headers.set(name, value);
    }
  }
  return headers;
}

type HopResult =
  | { redirect: string }
  | { response: Response };

function requestHop(url: URL, method: string, headers: Headers, body: Buffer | undefined, destination: LookupAddress, signal?: AbortSignal | null): Promise<HopResult> {
  return new Promise<HopResult>((resolve, reject) => {
    const options: RequestOptions = {
      method,
      headers: Object.fromEntries(headers.entries()),
      signal: signal ?? undefined,
      // Pin the address that passed the link-local check. The original host
      // name stays in the URL for the Host header and TLS SNI/certificate.
      lookup: (_hostname, _options, callback) => callback(null, destination.address, destination.family),
    };
    let settled = false;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, options, (res) => {
      if (settled) {
        res.resume();
        return;
      }
      const status = res.statusCode ?? 0;
      const location = res.headers.location;
      if ([301, 302, 303, 307, 308].includes(status) && location) {
        res.resume();
        settled = true;
        resolve({ redirect: location });
        return;
      }
      const empty = method === 'HEAD' || [204, 205, 304].includes(status);
      const response = new Response(
        empty ? null : (Readable.toWeb(res) as never),
        { status, statusText: res.statusMessage ?? '', headers: responseHeaders(res) },
      );
      settled = true;
      resolve({ response });
    });
    req.on('error', fail);
    req.end(body);
  });
}

/**
 * `fetch` with the address guard applied to the first request and to every
 * redirect. Redirects are followed here rather than by fetch so the next hop is
 * checked before it is used. Credentials are removed when a redirect changes
 * origin, so a CalDAV password or bearer token cannot travel to another host.
 */
export async function safeFetch(rawUrl: string, init: RequestInit = {}, redirects = 4): Promise<Response> {
  let url = new URL(rawUrl);
  const method = (init.method ?? 'GET').toUpperCase();
  const body = bodyBytes(init.body);
  let headers = requestHeaders(init.headers);
  for (let hop = 0; ; hop += 1) {
    const destination = await pinnedDestination(url);
    const result = await requestHop(url, method, headers, body, destination, init.signal);
    if ('response' in result) return result.response;
    if (hop >= redirects) throw ApiError.badRequest('That address redirected too many times.');
    let next: URL;
    try {
      next = new URL(result.redirect, url);
    } catch {
      throw ApiError.badRequest('That address returned an invalid redirect.');
    }
    if (next.origin !== url.origin) {
      headers = new Headers(headers);
      headers.delete('authorization');
      headers.delete('proxy-authorization');
      headers.delete('cookie');
    }
    url = next;
  }
}
