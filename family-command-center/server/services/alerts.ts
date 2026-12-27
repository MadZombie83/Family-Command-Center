import { all, get, run, tx } from '../db.js';
import { ApiError } from '../lib/http.js';
import { newId } from '../lib/ids.js';
import { nowIso } from '../lib/time.js';
import { broadcast } from '../realtime/hub.js';
import { APP_VERSION } from '../version.js';
import type {
  AlertLocation,
  AlertSeverity,
  AlertsSnapshot,
  HouseholdAlert,
} from '../../shared/alerts.js';
import { normalizeSeverity, severityRank, summarizeAlertArea } from '../../shared/alerts.js';
import { bumpRev } from './household.js';
import { createNotification } from './notifications.js';

/**
 * Official weather alerts from the US National Weather Service.
 *
 * The server polls the public NWS API — the household never talks to it
 * directly, so nothing about family members leaves the house. The last good
 * copy of an alert stays in SQLite; if the feed is unreachable the snapshot is
 * returned marked stale instead of pretending the warning is gone.
 */
const NWS = 'https://api.weather.gov';
const REFRESH_MS = 5 * 60_000;
const STALE_MS = 10 * 60_000;

interface AlertLocationRow {
  id: string;
  household_id: string;
  label: string;
  latitude: number;
  longitude: number;
  state: string | null;
  zone: string | null;
  timezone: string | null;
  created_at: string;
}

interface AlertRow {
  id: string;
  event: string;
  headline: string;
  description: string;
  instruction: string;
  severity: string;
  certainty: string;
  urgency: string;
  category: string;
  area: string;
  sender_name: string;
  effective: string | null;
  expires: string | null;
  ends: string | null;
  location_ids: string;
  state: string;
  first_seen: string;
  last_seen: string;
}

interface SyncState {
  at: number;
  error: string | null;
}

const syncKey = (householdId: string) => `alerts_sync:${householdId}`;
const inflight = new Map<string, Promise<void>>();

/** Test seam: swap the NWS client without touching a live network. */
let injectedFetcher: typeof fetch | null = null;
export function setAlertsFetcher(fetcher: typeof fetch | null): void {
  injectedFetcher = fetcher;
}
const activeFetcher = (explicit?: typeof fetch): typeof fetch => explicit ?? injectedFetcher ?? fetch;

function headers(): Record<string, string> {
  // NWS asks clients to identify themselves; a contact is not required for a
  // self-hosted household app but the product string is.
  return {
    'User-Agent': `FamilyCommandCenter/${APP_VERSION} (self-hosted household server)`,
    Accept: 'application/geo+json',
  };
}

function readSync(householdId: string): SyncState | null {
  const row = get<{ value: string }>('SELECT value FROM meta WHERE key = ?', syncKey(householdId));
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value) as SyncState;
    return typeof parsed?.at === 'number' ? parsed : null;
  } catch {
    return null;
  }
}

function writeSync(householdId: string, state: SyncState): void {
  run(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    syncKey(householdId),
    JSON.stringify(state),
  );
}

export function listAlertLocations(householdId: string): AlertLocation[] {
  return all<AlertLocationRow>(
    'SELECT * FROM alert_locations WHERE household_id = ? ORDER BY created_at',
    householdId,
  ).map((row) => ({
    id: row.id,
    label: row.label,
    latitude: row.latitude,
    longitude: row.longitude,
    state: row.state,
    zone: row.zone,
    timezone: row.timezone,
    createdAt: row.created_at,
  }));
}

/** Resolve the NWS forecast zone for a coordinate; the answer is stored once. */
export async function resolveAlertZone(
  latitude: number,
  longitude: number,
  fetcher: typeof fetch = fetch,
): Promise<{ zone: string | null; state: string | null; timezone: string | null }> {
  const response = await fetcher(`${NWS}/points/${latitude.toFixed(4)},${longitude.toFixed(4)}`, {
    headers: headers(),
    signal: AbortSignal.timeout(6000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error(`NWS points returned ${response.status}`);
  const body = (await response.json()) as {
    properties?: { forecastZone?: string; timeZone?: string; relativeLocation?: { properties?: { state?: string } } };
  };
  const forecastZone = body.properties?.forecastZone ?? '';
  return {
    zone: forecastZone.split('/').filter(Boolean).pop() ?? null,
    state: body.properties?.relativeLocation?.properties?.state ?? null,
    timezone: body.properties?.timeZone ?? null,
  };
}

export function addAlertLocation(input: {
  householdId: string;
  profileId: string;
  label: string;
  latitude: number;
  longitude: number;
  zone?: string | null;
}): AlertLocation {
  const fetcher = activeFetcher();
  const id = newId('alr');
  const now = nowIso();
  run(
    `INSERT INTO alert_locations (id, household_id, label, latitude, longitude, state, zone, timezone, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?)`,
    id,
    input.householdId,
    input.label.trim().slice(0, 120),
    input.latitude,
    input.longitude,
    input.zone ?? null,
    input.profileId,
    now,
    now,
  );
  // Zone lookup is a convenience, not a requirement: a household with no
  // internet still keeps its saved place, and the next refresh resolves it.
  if (!input.zone) void resolveZoneForLocation(id, fetcher).catch(() => undefined);
  return listAlertLocations(input.householdId).find((location) => location.id === id)!;
}

export async function resolveZoneForLocation(locationId: string, fetcher?: typeof fetch): Promise<void> {
  const row = get<AlertLocationRow>('SELECT * FROM alert_locations WHERE id = ?', locationId);
  if (!row || row.zone) return;
  const resolved = await resolveAlertZone(row.latitude, row.longitude, activeFetcher(fetcher));
  if (!resolved.zone) return;
  run(
    'UPDATE alert_locations SET zone = ?, state = ?, timezone = ?, updated_at = ? WHERE id = ?',
    resolved.zone,
    resolved.state,
    resolved.timezone,
    nowIso(),
    locationId,
  );
}

export function renameAlertLocation(householdId: string, id: string, label: string): AlertLocation {
  const row = get<AlertLocationRow>('SELECT * FROM alert_locations WHERE id = ? AND household_id = ?', id, householdId);
  if (!row) throw ApiError.notFound('That alert location no longer exists');
  run('UPDATE alert_locations SET label = ?, updated_at = ? WHERE id = ?', label.trim().slice(0, 120), nowIso(), id);
  return listAlertLocations(householdId).find((location) => location.id === id)!;
}

export function removeAlertLocation(householdId: string, id: string): void {
  const row = get<AlertLocationRow>('SELECT * FROM alert_locations WHERE id = ? AND household_id = ?', id, householdId);
  if (!row) throw ApiError.notFound('That alert location no longer exists');
  run('DELETE FROM alert_locations WHERE id = ?', id);
  // Alerts stay until the next successful refresh stops listing them, so a
  // place that is still covered by a warning is not silently cleared.
}

interface NwsProperties {
  id?: string;
  areaDesc?: string;
  event?: string;
  headline?: string;
  description?: string;
  instruction?: string;
  severity?: string;
  certainty?: string;
  urgency?: string;
  category?: string;
  senderName?: string;
  effective?: string;
  onset?: string;
  expires?: string;
  ends?: string;
  status?: string;
  messageType?: string;
}

interface SeenAlert {
  properties: NwsProperties;
  locationIds: string[];
}

function isoOrNull(value: string | undefined): string | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

async function runRefresh(
  householdId: string,
  options: { fetcher?: typeof fetch; now?: number },
): Promise<void> {
  const now = options.now ?? Date.now();
  const fetcher = activeFetcher(options.fetcher);
  const locations = listAlertLocations(householdId);
  if (locations.length === 0) {
    writeSync(householdId, { at: now, error: null });
    return;
  }
  const seen = new Map<string, SeenAlert>();
  let failed = 0;
  let error: string | null = null;
  let attempted = 0;
  for (const location of locations) {
    if (!location.zone) {
      // Somebody added a place while the server was offline; resolve it now.
      // An unresolved place is an outage, not an empty feed.
      let resolveError: string | null = null;
      try {
        await resolveZoneForLocation(location.id, fetcher);
      } catch (failure) {
        resolveError = (failure as Error).message || 'NWS alert zone lookup failed';
      }
      const refreshed = get<AlertLocationRow>('SELECT * FROM alert_locations WHERE id = ?', location.id);
      if (!refreshed?.zone) {
        failed += 1;
        error = resolveError ?? 'NWS alert zone was not confirmed';
        continue;
      }
      location.zone = refreshed.zone;
    }
    attempted += 1;
    try {
      const response = await fetcher(`${NWS}/alerts/active?zone=${encodeURIComponent(location.zone)}`, {
        headers: headers(),
        signal: AbortSignal.timeout(7000),
        redirect: 'error',
      });
      if (!response.ok) throw new Error(`NWS returned ${response.status}`);
      const body = (await response.json()) as { features?: unknown } | null;
      if (!body || !Array.isArray(body.features)) throw new Error('NWS alerts response is invalid');
      const entries: (NwsProperties & { id: string })[] = body.features.map((item) => {
        const properties = (item as { properties?: unknown } | null)?.properties;
        if (!properties || typeof properties !== 'object' || typeof (properties as { id?: unknown }).id !== 'string' || !(properties as { id: string }).id.trim()) {
          throw new Error('NWS alerts response is invalid');
        }
        return properties as NwsProperties & { id: string };
      });
      for (const properties of entries) {
        if (properties.status === 'Test' || properties.messageType === 'Test') continue;
        const existing = seen.get(properties.id) ?? { properties, locationIds: [] };
        if (!existing.locationIds.includes(location.id)) existing.locationIds.push(location.id);
        seen.set(properties.id, existing);
      }
    } catch (failure) {
      failed += 1;
      error = (failure as Error).message || 'Alerts are unavailable right now';
    }
  }

  const stamp = new Date(now).toISOString();
  const fresh: { id: string; properties: NwsProperties }[] = [];
  let changed = 0;
  tx(() => {
    for (const [id, entry] of seen) {
      const properties = entry.properties;
      const previous = get<{ state: string }>('SELECT state FROM alerts WHERE id = ?', id);
      run(
        `INSERT INTO alerts (id, household_id, event, headline, description, instruction, severity, certainty, urgency,
           category, area, sender_name, effective, expires, ends, location_ids, state, first_seen, last_seen)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           event = excluded.event, headline = excluded.headline, description = excluded.description,
           instruction = excluded.instruction, severity = excluded.severity, certainty = excluded.certainty,
           urgency = excluded.urgency, category = excluded.category, area = excluded.area,
           sender_name = excluded.sender_name, effective = excluded.effective, expires = excluded.expires,
           ends = excluded.ends, location_ids = excluded.location_ids, state = 'active',
           last_seen = excluded.last_seen`,
        id,
        householdId,
        properties.event ?? 'Weather alert',
        properties.headline ?? properties.event ?? 'Weather alert',
        properties.description ?? '',
        properties.instruction ?? '',
        normalizeSeverity(properties.severity),
        properties.certainty ?? '',
        properties.urgency ?? '',
        properties.category ?? '',
        properties.areaDesc ?? '',
        properties.senderName ?? '',
        isoOrNull(properties.onset ?? properties.effective),
        isoOrNull(properties.expires),
        isoOrNull(properties.ends),
        JSON.stringify(entry.locationIds),
        stamp,
        stamp,
      );
      if (!previous || previous.state !== 'active') fresh.push({ id, properties });
    }
    // Expiry is only safe when every watched place answered: a failed fetch is
    // an outage, not an all-clear.
    if (failed === 0 && attempted > 0) {
      changed += run(
        "UPDATE alerts SET state = 'expired' WHERE household_id = ? AND state = 'active' AND last_seen < ?",
        householdId,
        stamp,
      ).changes;
    }
  });

  let notified = 0;
  for (const alert of fresh) {
    if (severityRank(normalizeSeverity(alert.properties.severity)) > 1) continue;
    if (get('SELECT id FROM notifications WHERE dedupe_key = ?', `alert:${alert.id}`)) continue;
    createNotification({
      householdId,
      profileId: null,
      kind: 'weather_alert',
      title: `${alert.properties.event ?? 'Weather alert'}${alert.properties.areaDesc ? ` · ${alert.properties.areaDesc.split(';')[0]}` : ''}`,
      body: (alert.properties.headline ?? '').slice(0, 300),
      link: '/alerts',
      dedupeKey: `alert:${alert.id}`,
    });
    notified += 1;
  }

  writeSync(householdId, { at: now, error: failed > 0 ? error : null });
  if (changed > 0 || notified > 0) {
    broadcast({ scopes: ['alerts', 'notifications', 'dashboard'], rev: bumpRev() });
  }
}

/** Refresh the household's alerts; concurrent callers share one fetch. */
export function refreshAlerts(
  householdId: string,
  options: { fetcher?: typeof fetch; now?: number } = {},
): Promise<void> {
  const running = inflight.get(householdId);
  if (running) return running;
  const work = runRefresh(householdId, options)
    .catch((failure: unknown) => {
      writeSync(householdId, { at: Date.now(), error: (failure as Error).message ?? 'Alerts are unavailable' });
    })
    .finally(() => inflight.delete(householdId));
  inflight.set(householdId, work);
  return work;
}

export function getAlertsSnapshot(householdId: string, now = Date.now()): AlertsSnapshot {
  const locations = listAlertLocations(householdId);
  const severityOf = (row: AlertRow): AlertSeverity => normalizeSeverity(row.severity);
  const alerts = all<AlertRow>("SELECT * FROM alerts WHERE household_id = ? AND state = 'active'", householdId)
    .filter((row) => !row.expires || Date.parse(row.expires) > now)
    .map((row): HouseholdAlert => ({
      id: row.id,
      event: row.event,
      headline: row.headline,
      description: row.description,
      instruction: row.instruction,
      severity: severityOf(row),
      certainty: row.certainty,
      urgency: row.urgency,
      category: row.category,
      area: summarizeAlertArea(row.area),
      areaFull: row.area,
      senderName: row.sender_name,
      effective: row.effective,
      expires: row.expires,
      ends: row.ends,
      locations: JSON.parse(row.location_ids || '[]') as string[],
      firstSeen: row.first_seen,
      lastSeen: row.last_seen,
    }))
    .sort((a, b) => severityRank(a.severity) - severityRank(b.severity) || (b.effective ?? '').localeCompare(a.effective ?? ''));
  const sync = readSync(householdId);
  return {
    configured: locations.length > 0,
    locations,
    alerts,
    updatedAt: sync ? new Date(sync.at).toISOString() : null,
    // A failed attempt is stale even though it just ran: the last good copy is
    // all the household has, and it must say so.
    stale: !sync || Boolean(sync.error) || now - sync.at > STALE_MS,
    error: sync?.error ?? null,
    source: 'NWS',
  };
}

/** True when the snapshot is old enough that a background refresh is due. */
export function alertsNeedRefresh(householdId: string, now = Date.now()): boolean {
  const sync = readSync(householdId);
  return !sync || now - sync.at > REFRESH_MS;
}
