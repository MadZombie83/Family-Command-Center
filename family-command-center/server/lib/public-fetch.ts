import { lookup as dnsLookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import { BlockList, isIP } from 'node:net';
import { request as httpRequest, type ClientRequest, type IncomingMessage, type RequestOptions } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { ApiError } from './http.js';

const restricted = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) restricted.addSubnet(address, prefix, 'ipv4');
restricted.addAddress('168.63.129.16', 'ipv4'); // Azure's platform/metadata service.
for (const [address, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
] as const) restricted.addSubnet(address, prefix, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !restricted.check(address, 'ipv4');
  // Accept ordinary globally routed IPv6 only. This excludes loopback, ULA,
  // link-local, IPv4 mappings, multicast and translation address ranges.
  return family === 6 && /^[23]/i.test(address) && !restricted.check(address, 'ipv6');
}

export function publicRecipeUrl(raw: string): URL {
  let url: URL;
  try { url = new URL(raw.trim()); }
  catch { throw ApiError.badRequest('Enter a complete public http:// or https:// recipe address.'); }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      (url.port && url.port !== (url.protocol === 'https:' ? '443' : '80')) ||
      host.endsWith('.') || host.includes('%') ||
      /^(?:localhost|.*\.(?:localhost|local|internal|lan|home|test|invalid|example))$/i.test(host) ||
      (!isIP(host) && !host.includes('.')) || (isIP(host) && !isPublicAddress(host))) {
    throw ApiError.badRequest('Recipe imports require a public website on its standard HTTP or HTTPS port.');
  }
  url.hash = '';
  return url;
}

export interface PublicResource {
  url: string;
  contentType: string;
  body: Buffer;
}

export interface PublicFetchDependencies {
  lookup?: (hostname: string) => Promise<LookupAddress[]>;
  request?: (url: URL, options: RequestOptions, response: (res: IncomingMessage) => void) => ClientRequest;
  timeoutMs?: number;
  userAgent?: string;
}

export async function resolvePublicDestination(url: URL, lookup = defaultLookup): Promise<LookupAddress> {
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const family = isIP(hostname);
  const addresses = family ? [{ address: hostname, family }] : await lookup(hostname);
  if (!addresses.length || addresses.some((entry) => !isPublicAddress(entry.address))) {
    throw ApiError.badRequest('That website cannot be imported. Use manual entry for this recipe.');
  }
  return addresses.find((entry) => entry.family === 4) ?? addresses[0];
}

const defaultLookup = (hostname: string) => dnsLookup(hostname, { all: true, verbatim: true });

async function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let onAbort: () => void;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try { return await Promise.race([promise, aborted]); }
  finally { signal.removeEventListener('abort', onAbort!); }
}

export async function fetchPublicResource(
  rawUrl: string,
  kind: 'page' | 'image',
  dependencies: PublicFetchDependencies = {},
): Promise<PublicResource> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), dependencies.timeoutMs ?? 12_000);
  timer.unref?.();
  const maxBytes = kind === 'page' ? 2 * 1024 * 1024 : 512 * 1024;
  try {
    let url = publicRecipeUrl(rawUrl);
    for (let redirect = 0; redirect <= 4; redirect += 1) {
      const destination = await abortable(resolvePublicDestination(url, dependencies.lookup), controller.signal);
      const result = await new Promise<PublicResource | { location: string }>((resolve, reject) => {
        const request = dependencies.request ?? (url.protocol === 'https:' ? httpsRequest : httpRequest);
        const req = request(url, {
          agent: false,
          family: destination.family,
          signal: controller.signal,
          maxHeaderSize: 16 * 1024,
          // Pin the validated address for the connection, keeping the original
          // hostname for HTTP Host and HTTPS certificate/SNI verification.
          lookup: (_host, _options, callback) => callback(null, destination.address, destination.family),
          headers: {
            'User-Agent': dependencies.userAgent ?? 'FamilyCommandCenter-RecipeImport/1.0',
            Accept: kind === 'page' ? 'text/html, application/xhtml+xml' : 'image/png, image/jpeg, image/webp',
            'Accept-Encoding': 'identity',
          },
        }, (res) => {
          const status = res.statusCode ?? 0;
          if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
            const location = res.headers.location;
            res.destroy();
            resolve({ location });
            return;
          }
          const contentType = (res.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
          const allowed = kind === 'page'
            ? ['text/html', 'application/xhtml+xml'] : ['image/png', 'image/jpeg', 'image/webp'];
          if (status !== 200 || !allowed.includes(contentType) ||
              (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity') ||
              Number(res.headers['content-length'] ?? 0) > maxBytes) {
            res.destroy();
            reject(ApiError.badRequest('The website did not return a supported public recipe page or photo. Try manual entry.'));
            return;
          }
          const chunks: Buffer[] = [];
          let bytes = 0;
          res.on('data', (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > maxBytes) {
              res.destroy();
              reject(ApiError.badRequest('The recipe page or photo is too large to import.'));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => resolve({ url: url.href, contentType, body: Buffer.concat(chunks) }));
          res.on('error', reject);
          res.on('aborted', () => reject(new Error('Response ended early')));
        });
        req.on('error', reject);
        req.end();
      });
      if ('body' in result) return result;
      const next = publicRecipeUrl(new URL(result.location, url).href);
      if (url.protocol === 'https:' && next.protocol !== 'https:') {
        throw ApiError.badRequest('The website redirected to an insecure address. Try manual entry.');
      }
      url = next;
    }
    throw ApiError.badRequest('The website redirected too many times. Try manual entry.');
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw ApiError.badRequest('The website could not be read within the import limits. Try again or enter the recipe manually.');
  } finally {
    clearTimeout(timer);
  }
}
