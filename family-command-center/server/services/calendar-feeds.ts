import { createHash } from 'node:crypto';
import { all, bool, get, run, tx } from '../db.js';
import { ApiError } from '../lib/http.js';
import { newId } from '../lib/ids.js';
import { safeFetch } from '../lib/outbound.js';
import { addDays, dateTimeToUtc, isValidTimezone, localDate, nowIso } from '../lib/time.js';
import type { CalendarFeed, ImportedOccurrence } from '../../shared/types.js';
import { commit } from '../http/helpers.js';
import { calendarName, expandFeed, parseIcs, type FeedOccurrence } from './ics-import.js';

/**
 * Subscribed (read-only) calendars.
 *
 * An administrator pastes an iCalendar address; the server fetches it, keeps the
 * parsed events in SQLite and serves them alongside the household's own events.
 * Nothing about the household is ever sent to the source, no cookies or
 * credentials travel with the request, and a feed that stops answering simply
 * keeps its last good copy.
 */

const FEED_COLORS = ['#38bdf8', '#a78bfa', '#f472b6', '#34d399', '#fbbf24', '#fb7185'];
const MAX_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
const REFRESH_AFTER_MS = 60 * 60_000;
const PRUNE_AFTER_DAYS = 200;

export interface FeedRow {
  id: string;
  name: string;
  url: string;
  color: string;
  enabled: number;
  last_sync_at: string | null;
  last_status: string | null;
  last_error: string | null;
  last_hash: string | null;
  event_count: number;
  created_at: string;
  updated_at: string;
}

function toFeed(row: FeedRow): CalendarFeed {
  // A feed that has not loaded yet (or never will) is still listed by its source,
  // so a broken address is identifiable instead of showing an empty row.
  let fallbackName = row.url;
  try {
    fallbackName = new URL(row.url).hostname;
  } catch {
    /* keep the raw address */
  }
  return {
    id: row.id,
    name: row.name.trim() || fallbackName,
    url: row.url,
    color: row.color,
    enabled: bool(row.enabled),
    lastSyncAt: row.last_sync_at,
    lastStatus: row.last_status === 'ok' || row.last_status === 'error' ? row.last_status : null,
    lastError: row.last_error,
    eventCount: row.event_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listFeeds(): CalendarFeed[] {
  return all<FeedRow>('SELECT * FROM calendar_feeds ORDER BY created_at').map(toFeed);
}

export function getFeedRow(id: string): FeedRow | undefined {
  return get<FeedRow>('SELECT * FROM calendar_feeds WHERE id = ?', id);
}

export function getFeed(id: string): CalendarFeed | undefined {
  const row = getFeedRow(id);
  return row ? toFeed(row) : undefined;
}

export function normalizeFeedUrl(raw: string): string {
  // "webcal://" is what Apple and Google publish links look like; it is only a
  // scheme hint, the file itself is served over https.
  const candidate = raw.trim().replace(/^webcals?:\/\//i, 'https://');
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw ApiError.badRequest('That does not look like a calendar address');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw ApiError.badRequest('Calendar addresses must start with http:// or https://');
  }
  return url.toString();
}

export function createFeed(input: { name?: string; url: string; color?: string }): CalendarFeed {
  const now = nowIso();
  const existing = listFeeds().length;
  const id = newId('feed');
  run(
    `INSERT INTO calendar_feeds (id, name, url, color, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, 1, ?, ?)`,
    id,
    input.name?.trim() ?? '',
    normalizeFeedUrl(input.url),
    input.color ?? FEED_COLORS[existing % FEED_COLORS.length]!,
    now,
    now,
  );
  return getFeed(id)!;
}

export function updateFeed(
  id: string,
  patch: { name?: string; url?: string; enabled?: boolean; color?: string },
): CalendarFeed {
  const row = getFeedRow(id);
  if (!row) throw ApiError.notFound('That subscribed calendar no longer exists');
  const url = patch.url ? normalizeFeedUrl(patch.url) : row.url;
  const urlChanged = url !== row.url;
  run(
    `UPDATE calendar_feeds SET name = ?, url = ?, enabled = ?, color = ?, last_hash = ?, updated_at = ?
     WHERE id = ?`,
    patch.name?.trim() || row.name,
    url,
    patch.enabled === undefined ? row.enabled : patch.enabled ? 1 : 0,
    patch.color ?? row.color,
    urlChanged ? null : row.last_hash,
    nowIso(),
    id,
  );
  return getFeed(id)!;
}

export function deleteFeed(id: string): void {
  const row = getFeedRow(id);
  if (!row) throw ApiError.notFound('That subscribed calendar no longer exists');
  tx(() => {
    run('DELETE FROM calendar_feed_events WHERE feed_id = ?', id);
    run('DELETE FROM calendar_feeds WHERE id = ?', id);
  });
  commit(['calendar', 'dashboard']);
}

async function fetchFeedText(url: string): Promise<string> {
  let response: Response;
  try {
    // safeFetch checks the address and each redirect hop: a public calendar
    // link must never reach link-local metadata space.
    response = await safeFetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        accept: 'text/calendar, text/plain;q=0.9, */*;q=0.5',
        'user-agent': 'FamilyCommandCenter/0.1 (self-hosted family calendar)',
      },
    });
  } catch (err) {
    const reason = err instanceof Error && err.name === 'TimeoutError' ? 'it took too long to answer' : 'it could not be reached';
    throw new Error(`The calendar server could not be read: ${reason}`);
  }
  if (!response.ok) {
    throw new Error(`The calendar address answered ${response.status} ${response.statusText}`.trim());
  }
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (declared > MAX_BYTES) throw new Error('That calendar is larger than 5 MB');
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength > MAX_BYTES) throw new Error('That calendar is larger than 5 MB');
  return buffer.toString('utf8').replace(/^\uFEFF/, '');
}

export interface FeedSyncOutcome {
  ok: boolean;
  changed: boolean;
  count: number;
  message: string;
  feed: CalendarFeed | null;
}

function importWindow(tz: string): { start: string; end: string } {
  const today = localDate(nowIso(), tz);
  return { start: addDays(today, -90), end: addDays(today, 420) };
}

/**
 * Fetch a feed and replace its stored events. Failure never deletes what is
 * already stored: an unreachable calendar greys out, it does not empty the week.
 */
export async function syncFeed(id: string, tz: string, options: { broadcast?: boolean } = {}): Promise<FeedSyncOutcome> {
  const row = getFeedRow(id);
  if (!row) throw ApiError.notFound('That subscribed calendar no longer exists');
  const zone = isValidTimezone(tz) ? tz : 'UTC';
  const attemptedAt = nowIso();

  let occurrences: FeedOccurrence[];
  let detectedName: string | null = null;
  try {
    const text = await fetchFeedText(row.url);
    detectedName = calendarName(text);
    const events = parseIcs(text, zone);
    const window = importWindow(zone);
    occurrences = expandFeed(events, zone, window.start, window.end);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'The calendar could not be read';
    run(
      `UPDATE calendar_feeds SET last_sync_at = ?, last_status = 'error', last_error = ?, updated_at = ?
       WHERE id = ?`,
      attemptedAt,
      message.slice(0, 400),
      attemptedAt,
      id,
    );
    return {
      ok: false,
      changed: false,
      count: row.event_count,
      message,
      feed: getFeed(id) ?? null,
    };
  }

  const hash = createHash('sha256').update(JSON.stringify(occurrences)).digest('hex');
  if (hash === row.last_hash) {
    run(
      `UPDATE calendar_feeds SET last_sync_at = ?, last_status = 'ok', last_error = NULL, event_count = ?
       WHERE id = ?`,
      attemptedAt,
      occurrences.length,
      id,
    );
    return {
      ok: true,
      changed: false,
      count: occurrences.length,
      message: 'Already up to date',
      feed: getFeed(id) ?? null,
    };
  }

  tx(() => {
    // A feed without a name is named by the feed itself, so one paste is enough.
    if (!row.name.trim()) {
      const fallback = detectedName ?? new URL(row.url).hostname;
      run('UPDATE calendar_feeds SET name = ? WHERE id = ?', fallback.slice(0, 60), id);
    }
    run('DELETE FROM calendar_feed_events WHERE feed_id = ?', id);
    for (const occurrence of occurrences) {
      run(
        `INSERT OR REPLACE INTO calendar_feed_events
           (feed_id, uid, title, description, location, starts_at, ends_at, all_day, imported_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        occurrence.uid.slice(0, 340),
        occurrence.title,
        occurrence.description,
        occurrence.location,
        occurrence.startsAt,
        occurrence.endsAt,
        occurrence.allDay ? 1 : 0,
        attemptedAt,
      );
    }
    run(
      `UPDATE calendar_feeds SET last_sync_at = ?, last_status = 'ok', last_error = NULL,
         last_hash = ?, event_count = ?, updated_at = ? WHERE id = ?`,
      attemptedAt,
      hash,
      occurrences.length,
      attemptedAt,
      id,
    );
    run(
      'DELETE FROM calendar_feed_events WHERE ends_at < ?',
      new Date(Date.now() - PRUNE_AFTER_DAYS * 86_400_000).toISOString(),
    );
  });
  if (options.broadcast !== false) commit(['calendar', 'dashboard']);
  return {
    ok: true,
    changed: true,
    count: occurrences.length,
    message: occurrences.length === 1 ? '1 event imported' : `${occurrences.length} events imported`,
    feed: getFeed(id) ?? null,
  };
}

export interface ImportedRow {
  feed_id: string;
  feed_name: string;
  feed_color: string;
  uid: string;
  title: string;
  description: string | null;
  location: string | null;
  starts_at: string;
  ends_at: string;
  all_day: number;
}

/** Stored occurrences that overlap a local date range, ready for the calendar. */
export function importedOccurrences(from: string, to: string, tz: string): ImportedOccurrence[] {
  const start = dateTimeToUtc(from, '00:00', tz);
  const end = dateTimeToUtc(addDays(to, 1), '00:00', tz);
  const rows = all<ImportedRow>(
    `SELECT e.feed_id, f.name AS feed_name, f.color AS feed_color, e.uid, e.title, e.description,
            e.location, e.starts_at, e.ends_at, e.all_day
       FROM calendar_feed_events e
       JOIN calendar_feeds f ON f.id = e.feed_id
      WHERE f.enabled = 1 AND e.starts_at < ? AND e.ends_at > ?
      ORDER BY e.starts_at`,
    end,
    start,
  );
  return rows.map((row) => ({
    uid: row.uid,
    feedId: row.feed_id,
    feedName: row.feed_name,
    feedColor: row.feed_color,
    title: row.title,
    description: row.description,
    location: row.location,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    allDay: bool(row.all_day),
    occurrenceDate: localDate(row.starts_at, tz),
  }));
}

/** Refresh every enabled feed that has not been read in the last hour. */
export async function syncDueFeeds(
  tz: string,
  log?: { warn: (obj: unknown, msg?: string) => void },
): Promise<number> {
  const cutoff = new Date(Date.now() - REFRESH_AFTER_MS).toISOString();
  const due = all<{ id: string }>(
    'SELECT id FROM calendar_feeds WHERE enabled = 1 AND (last_sync_at IS NULL OR last_sync_at < ?)',
    cutoff,
  );
  let synced = 0;
  for (const feed of due) {
    try {
      await syncFeed(feed.id, tz);
      synced += 1;
    } catch (err) {
      log?.warn({ err, feedId: feed.id }, 'calendar feed refresh failed');
    }
  }
  return synced;
}

/**
 * Background refresh. Runs in the server process only; tests drive syncFeed
 * directly. The timer is unref'd so it never holds the process open.
 */
export function startFeedScheduler(log: { info: (obj: unknown, msg?: string) => void; warn: (obj: unknown, msg?: string) => void }): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const household = get<{ timezone: string }>('SELECT timezone FROM household LIMIT 1');
      if (!household) return;
      const feeds = get<{ c: number }>('SELECT COUNT(*) AS c FROM calendar_feeds WHERE enabled = 1')?.c ?? 0;
      if (feeds === 0) return;
      const count = await syncDueFeeds(household.timezone, log);
      if (count > 0) log.info({ count }, 'subscribed calendars refreshed');
    } catch (err) {
      log.warn({ err }, 'calendar feed scheduler failed');
    } finally {
      running = false;
    }
  };
  const first = setTimeout(() => void tick(), 15_000);
  first.unref?.();
  const timer = setInterval(() => void tick(), 15 * 60_000);
  timer.unref?.();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
