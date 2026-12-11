import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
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

/**
 * Refuses a URL that points at link-local space, including a hostname that
 * resolves there. Any other failure to resolve is left to the request itself,
 * so the household still sees the provider's own "could not be reached" text.
 */
export async function assertSafeOutbound(url: URL): Promise<void> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw ApiError.badRequest('Only http:// and https:// addresses can be read.');
  }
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

/**
 * `fetch` with the address guard applied to the first request and to every
 * redirect. Redirects are followed here rather than by fetch so the next hop is
 * checked before it is used.
 */
export async function safeFetch(rawUrl: string, init: RequestInit = {}, redirects = 4): Promise<Response> {
  let url = new URL(rawUrl);
  for (let hop = 0; ; hop += 1) {
    await assertSafeOutbound(url);
    const response = await fetch(url, { ...init, redirect: 'manual' });
    const location = response.headers.get('location');
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) return response;
    await response.body?.cancel();
    if (hop >= redirects) throw ApiError.badRequest('That address redirected too many times.');
    url = new URL(location, url);
  }
}
