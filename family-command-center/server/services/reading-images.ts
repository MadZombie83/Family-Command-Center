import { get } from '../db.js';
import { ApiError } from '../lib/http.js';
import { fetchPublicResource } from '../lib/public-fetch.js';
import { privateReaderHost } from './reading.js';

/**
 * Book covers and the linked library's own mark.
 *
 * The web page keeps a same-origin image policy, so the browser asks FCC and
 * FCC fetches the image. A cover is reading data: it is never kept in the
 * browser cache, and this server keeps only a small bounded copy in memory.
 *
 * A public image goes through the shared pinned-address fetcher used by recipe
 * imports, so a public host that resolves to a private address cannot turn this
 * route into a LAN scanner. A home-network image is allowed only when it is on
 * the linked Carribrary host itself. Every redirect is checked again.
 */

const IMAGE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const CACHE_MS = 6 * 60 * 60_000;
const MAX_CACHE_ENTRIES = 200;
const MAX_CACHE_BYTES = 16 * 1024 * 1024;
const ICON_CACHE_MS = 6 * 60 * 60_000;

interface ImageBytes {
  body: Buffer;
  contentType: string;
}

interface CachedImage extends ImageBytes {
  expires: number;
}

interface LinkRow {
  id: string;
  server_url: string;
  status: string;
}

function imageUnavailable(): ApiError {
  return new ApiError(404, 'image_unavailable', 'That book image is not available.');
}

function activeLink(profileId: string): (LinkRow & { host: string }) | null {
  const link = get<LinkRow>(
    'SELECT id, server_url, status FROM reader_links WHERE profile_id = ?',
    profileId,
  );
  if (!link || link.status !== 'active') return null;
  try {
    return { ...link, host: new URL(link.server_url).hostname.replace(/^\[|\]$/g, '').toLowerCase() };
  } catch {
    return null;
  }
}

/** A bounded fetch for an image on the linked Carribrary host itself. */
async function fetchPrivateImage(raw: string, allowedHost: string): Promise<ImageBytes> {
  let current: URL;
  try {
    current = new URL(raw);
  } catch {
    throw imageUnavailable();
  }
  for (let hop = 0; hop <= 3; hop += 1) {
    if (!['http:', 'https:'].includes(current.protocol) || current.username || current.password) {
      throw imageUnavailable();
    }
    const host = current.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (host !== allowedHost || !privateReaderHost(host)) throw imageUnavailable();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      let response: Response;
      try {
        response = await fetch(current.href, {
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif',
            'user-agent': 'FamilyCommandCenter-CarribraryLink/1.0',
          },
        });
      } catch {
        throw imageUnavailable();
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        if (!location) throw imageUnavailable();
        try {
          current = new URL(location, current);
        } catch {
          throw imageUnavailable();
        }
        continue;
      }
      if (response.status !== 200) throw imageUnavailable();
      const contentType = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
      if (!IMAGE_TYPES.has(contentType)) throw imageUnavailable();
      const declared = Number(response.headers.get('content-length') ?? 0);
      if (declared > MAX_IMAGE_BYTES) throw imageUnavailable();
      if (!response.body) throw imageUnavailable();
      const reader = response.body.getReader();
      const chunks: Buffer[] = [];
      let bytes = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.length;
        if (bytes > MAX_IMAGE_BYTES) {
          await reader.cancel().catch(() => undefined);
          throw imageUnavailable();
        }
        chunks.push(Buffer.from(value));
      }
      if (!bytes) throw imageUnavailable();
      return { body: Buffer.concat(chunks), contentType: contentType === 'image/jpg' ? 'image/jpeg' : contentType };
    } finally {
      clearTimeout(timer);
    }
  }
  throw imageUnavailable();
}

async function fetchImage(raw: string, allowedHost: string): Promise<ImageBytes> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw imageUnavailable();
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (privateReaderHost(host)) {
    if (host !== allowedHost) throw imageUnavailable();
    return fetchPrivateImage(raw, allowedHost);
  }
  if (url.protocol !== 'https:') throw imageUnavailable();
  try {
    const resource = await fetchPublicResource(raw, 'image', {
      userAgent: 'FamilyCommandCenter-CarribraryLink/1.0',
    });
    return { body: resource.body, contentType: resource.contentType };
  } catch {
    throw imageUnavailable();
  }
}

const coverCache = new Map<string, CachedImage>();
let coverCacheBytes = 0;

function cachedCover(url: string, allowedHost: string): Promise<ImageBytes> {
  const now = Date.now();
  const hit = coverCache.get(url);
  if (hit && hit.expires > now) return Promise.resolve(hit);
  if (hit) {
    coverCache.delete(url);
    coverCacheBytes -= hit.body.length;
  }
  return fetchImage(url, allowedHost).then((image) => {
    for (const [key, value] of coverCache) {
      if (value.expires <= now) {
        coverCache.delete(key);
        coverCacheBytes -= value.body.length;
      }
    }
    coverCache.set(url, { ...image, expires: now + CACHE_MS });
    coverCacheBytes += image.body.length;
    while ((coverCache.size > MAX_CACHE_ENTRIES || coverCacheBytes > MAX_CACHE_BYTES) && coverCache.size > 0) {
      const oldestKey = coverCache.keys().next().value;
      const oldest = oldestKey ? coverCache.get(oldestKey) : undefined;
      if (!oldestKey || !oldest) break;
      coverCache.delete(oldestKey);
      coverCacheBytes -= oldest.body.length;
    }
    return image;
  });
}

/** One reader's cached cover. The entry ID is scoped to that profile's link. */
export async function readingCover(profileId: string, entryId: string): Promise<ImageBytes> {
  const link = activeLink(profileId);
  if (!link) throw imageUnavailable();
  const row = get<{ cover_url: string }>(
    'SELECT cover_url FROM reading_cache WHERE link_id = ? AND entry_id = ?',
    link.id,
    entryId,
  );
  const coverUrl = row?.cover_url?.trim() ?? '';
  if (!coverUrl) throw imageUnavailable();
  return cachedCover(coverUrl, link.host);
}

/** A cover for a current loan, shown only when the reader grants loans. */
export async function readingLoanCover(profileId: string, loanId: string): Promise<ImageBytes> {
  const link = activeLink(profileId);
  if (!link) throw imageUnavailable();
  const row = get<{ cover_url: string }>(
    'SELECT cover_url FROM reading_loans WHERE link_id = ? AND loan_id = ?',
    link.id,
    loanId,
  );
  const coverUrl = row?.cover_url?.trim() ?? '';
  if (!coverUrl) throw imageUnavailable();
  return cachedCover(coverUrl, link.host);
}

const libraryIconCache = new Map<string, CachedImage>();

/** The linked library's own icon, cached briefly so a page load is one fetch. */
export async function readingLibraryIcon(profileId: string): Promise<ImageBytes> {
  const link = activeLink(profileId);
  if (!link) throw imageUnavailable();
  const iconUrl = new URL('/account/library-icon-192.png', link.server_url).href;
  const now = Date.now();
  const cached = libraryIconCache.get(iconUrl);
  if (cached && cached.expires > now) return cached;
  const image = await fetchImage(iconUrl, link.host);
  libraryIconCache.set(iconUrl, { ...image, expires: now + ICON_CACHE_MS });
  if (libraryIconCache.size > 50) {
    const oldest = libraryIconCache.keys().next().value;
    if (oldest) libraryIconCache.delete(oldest);
  }
  return image;
}
