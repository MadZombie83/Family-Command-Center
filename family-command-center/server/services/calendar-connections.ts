import { randomBytes } from 'node:crypto';
import { all, bool, get, run, tx } from '../db.js';
import { ApiError } from '../lib/http.js';
import { newId } from '../lib/ids.js';
import { decryptCredentials, encryptCredentials } from '../lib/credentials.js';
import { safeFetch } from '../lib/outbound.js';
import { addDays, dateTimeToUtc, localDate, nowIso } from '../lib/time.js';
import { commit } from '../http/helpers.js';
import type {
  CalendarConnection,
  CalendarOption,
  CalendarProvider,
  FamilyEvent,
  ImportedOccurrence,
  RecurrenceRule,
} from '../../shared/types.js';
import { expandFeed, parseIcs } from './ics-import.js';
import type { AppConfig } from '../config.js';

/**
 * Write-capable calendar connections.
 *
 * ICS subscriptions stay read-only. A connection is different: it holds a
 * Google/Microsoft OAuth refresh token or a CalDAV app password and can create,
 * update and delete events in a calendar the account is allowed to edit.
 *
 * Nothing here trusts the browser for permissions. The server checks the role
 * before calling a provider, and only stores write-capable calendars.
 */

const COLORS = ['#38bdf8', '#a78bfa', '#f472b6', '#34d399', '#fbbf24', '#fb7185'];
const WINDOW_PAST_DAYS = 90;
const WINDOW_FUTURE_DAYS = 420;
const MAX_PAGES = 5;
const HTTP_TIMEOUT_MS = 20_000;
const OAUTH_STATE_MINUTES = 10;

export interface ConnectionRow {
  id: string;
  household_id: string;
  provider: CalendarProvider;
  name: string;
  account_label: string | null;
  calendar_id: string;
  calendar_name: string | null;
  credentials: string;
  color: string;
  access_role: string | null;
  writable: number;
  enabled: number;
  last_sync_at: string | null;
  last_status: string | null;
  last_error: string | null;
  event_count: number;
  first_event_at?: string | null;
  last_event_at?: string | null;
  created_at: string;
  updated_at: string;
}

interface OAuthStateRow {
  state: string;
  provider: 'google' | 'microsoft';
  household_id: string;
  profile_id: string;
  calendar_id: string;
  name: string;
  color: string;
  all_calendars: number;
  created_at: string;
  expires_at: string;
}

interface OAuthCredentials {
  accessToken: string;
  refreshToken?: string;
  expiresAt: string;
  tokenType?: string;
}

interface CalDavCredentials {
  username: string;
  password: string;
}

interface EventLinkRow {
  event_id: string;
  connection_id: string;
  external_id: string;
  etag: string | null;
  created_at: string;
}

interface RemoteEvent {
  externalId: string;
  uid: string;
  title: string;
  description: string | null;
  location: string | null;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  /** CalDAV item URL; Google and Microsoft use externalId directly. */
  href?: string | null;
}

/** One calendar in a Google/Microsoft account. Read-only calendars are valid imports. */
interface ProviderCalendar {
  id: string;
  name: string;
  color: string | null;
  accessRole: string | null;
  writable: boolean;
  primary: boolean;
  accountLabel: string | null;
}

interface MicrosoftEventPage {
  value?: {
    id?: string;
    iCalUId?: string;
    seriesMasterId?: string;
    subject?: string;
    bodyPreview?: string;
    location?: { displayName?: string };
    start?: { dateTime?: string; timeZone?: string };
    end?: { dateTime?: string; timeZone?: string };
    isAllDay?: boolean;
  }[];
  '@odata.nextLink'?: string;
}

export interface ConnectionSyncOutcome {
  ok: boolean;
  changed: boolean;
  count: number;
  message: string;
  connection: CalendarConnection | null;
}

function toConnection(row: ConnectionRow): CalendarConnection {
  return {
    id: row.id,
    provider: row.provider,
    name: row.name,
    accountLabel: row.account_label,
    calendarId: row.calendar_id,
    calendarName: row.calendar_name,
    color: row.color,
    enabled: bool(row.enabled),
    accessRole: row.access_role,
    writable: bool(row.writable),
    lastSyncAt: row.last_sync_at,
    lastStatus: row.last_status === 'ok' || row.last_status === 'error' ? row.last_status : null,
    lastError: row.last_error,
    eventCount: row.event_count,
    firstEventAt: row.first_event_at ?? null,
    lastEventAt: row.last_event_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const CONNECTION_SELECT = `
  SELECT c.*,
         (SELECT MIN(e.starts_at) FROM calendar_connection_events e WHERE e.connection_id = c.id) AS first_event_at,
         (SELECT MAX(e.starts_at) FROM calendar_connection_events e WHERE e.connection_id = c.id) AS last_event_at
    FROM calendar_connections c
`;

export function listConnections(): CalendarConnection[] {
  return all<ConnectionRow>(`${CONNECTION_SELECT} ORDER BY c.created_at`).map(toConnection);
}

export function listWritableConnections(): CalendarConnection[] {
  return listConnections().filter((connection) => connection.enabled && connection.writable);
}

export function getConnectionRow(id: string): ConnectionRow | undefined {
  return get<ConnectionRow>(`${CONNECTION_SELECT} WHERE c.id = ?`, id);
}

export function getConnection(id: string): CalendarConnection | undefined {
  const row = getConnectionRow(id);
  return row ? toConnection(row) : undefined;
}

export function getEventLink(eventId: string): EventLinkRow | undefined {
  return get<EventLinkRow>('SELECT * FROM event_external_links WHERE event_id = ?', eventId);
}

export function linkEvent(eventId: string, connectionId: string, externalId: string, etag?: string | null): void {
  run(
    `INSERT OR REPLACE INTO event_external_links (event_id, connection_id, external_id, etag, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    eventId,
    connectionId,
    externalId,
    etag ?? null,
    nowIso(),
  );
}

export function removeConnection(id: string): void {
  const row = getConnectionRow(id);
  if (!row) throw ApiError.notFound('That calendar connection no longer exists');
  run('DELETE FROM calendar_connections WHERE id = ?', id);
  commit(['calendar', 'dashboard']);
}

/* -------------------------------------------------------------------------- */
/* Credentials and provider HTTP                                              */
/* -------------------------------------------------------------------------- */

function googleRedirect(config: AppConfig): string {
  return `${config.publicUrl}/api/calendar/connections/oauth/google/callback`;
}

function microsoftRedirect(config: AppConfig): string {
  return `${config.publicUrl}/api/calendar/connections/oauth/microsoft/callback`;
}

export function oauthConfigured(config: AppConfig): { google: boolean; microsoft: boolean } {
  return {
    google: Boolean(config.googleClientId && config.googleClientSecret),
    microsoft: Boolean(config.microsoftClientId && config.microsoftClientSecret),
  };
}

function requireGoogleConfig(config: AppConfig): { id: string; secret: string } {
  if (!config.googleClientId || !config.googleClientSecret) {
    throw ApiError.badRequest(
      'Google Calendar is not configured on this server. Set FCC_GOOGLE_CLIENT_ID and FCC_GOOGLE_CLIENT_SECRET, then restart.',
    );
  }
  return { id: config.googleClientId, secret: config.googleClientSecret };
}

function requireMicrosoftConfig(config: AppConfig): { id: string; secret: string } {
  if (!config.microsoftClientId || !config.microsoftClientSecret) {
    throw ApiError.badRequest(
      'Microsoft 365 is not configured on this server. Set FCC_MICROSOFT_CLIENT_ID and FCC_MICROSOFT_CLIENT_SECRET, then restart.',
    );
  }
  return { id: config.microsoftClientId, secret: config.microsoftClientSecret };
}

async function httpJson<T = Record<string, unknown>>(url: string, init: RequestInit = {}, timeout = HTTP_TIMEOUT_MS): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
  } catch (err) {
    const name = (err as Error).name;
    throw new Error(name === 'TimeoutError' ? 'The calendar provider took too long to answer' : 'The calendar provider could not be reached');
  }
  const text = await response.text();
  if (!response.ok) {
    let detail = text.slice(0, 300);
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
      detail =
        typeof parsed.error === 'string'
          ? parsed.error
          : parsed.error?.message ?? parsed.message ?? detail;
    } catch {
      /* plain text */
    }
    throw new Error(`Calendar provider error ${response.status}: ${detail || response.statusText}`);
  }
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error('The calendar provider returned an unexpected response');
  }
}

function oauthCredentials(row: ConnectionRow, config: AppConfig): OAuthCredentials {
  return decryptCredentials<OAuthCredentials>(row.credentials, config);
}

function caldavCredentials(row: ConnectionRow, config: AppConfig): CalDavCredentials {
  return decryptCredentials<CalDavCredentials>(row.credentials, config);
}

async function accessToken(row: ConnectionRow, config: AppConfig): Promise<string> {
  const credentials = oauthCredentials(row, config);
  if (credentials.accessToken && Date.parse(credentials.expiresAt) > Date.now() + 60_000) {
    return credentials.accessToken;
  }
  if (!credentials.refreshToken) throw new Error('This calendar needs to be connected again');
  let tokenUrl: string;
  let body: URLSearchParams;
  if (row.provider === 'google') {
    const google = requireGoogleConfig(config);
    tokenUrl = 'https://oauth2.googleapis.com/token';
    body = new URLSearchParams({
      client_id: google.id,
      client_secret: google.secret,
      refresh_token: credentials.refreshToken,
      grant_type: 'refresh_token',
    });
  } else if (row.provider === 'microsoft') {
    const microsoft = requireMicrosoftConfig(config);
    tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(config.microsoftTenant)}/oauth2/v2.0/token`;
    body = new URLSearchParams({
      client_id: microsoft.id,
      client_secret: microsoft.secret,
      refresh_token: credentials.refreshToken,
      grant_type: 'refresh_token',
      scope: 'offline_access Calendars.ReadWrite',
    });
  } else {
    throw new Error('CalDAV does not use OAuth');
  }
  const data = await httpJson<{ access_token?: string; refresh_token?: string; expires_in?: number; token_type?: string }>(tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!data.access_token) throw new Error('The provider did not return an access token');
  const refreshed: OAuthCredentials = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? credentials.refreshToken,
    expiresAt: new Date(Date.now() + (data.expires_in ?? 3600) * 1000).toISOString(),
    tokenType: data.token_type ?? credentials.tokenType,
  };
  run('UPDATE calendar_connections SET credentials = ?, updated_at = ? WHERE id = ?', encryptCredentials(refreshed, config), nowIso(), row.id);
  row.credentials = encryptCredentials(refreshed, config);
  return refreshed.accessToken;
}

async function caldavRequest(
  row: ConnectionRow,
  config: AppConfig,
  init: RequestInit = {},
  timeout = HTTP_TIMEOUT_MS,
): Promise<Response> {
  return caldavFetch(row, config, row.calendar_id, init, timeout);
}

async function caldavFetch(
  row: ConnectionRow,
  config: AppConfig,
  url: string,
  init: RequestInit = {},
  timeout = HTTP_TIMEOUT_MS,
): Promise<Response> {
  const credentials = caldavCredentials(row, config);
  const auth = Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64');
  const headers = new Headers(init.headers);
  headers.set('authorization', `Basic ${auth}`);
  let response: Response;
  try {
    response = await safeFetch(url, {
      ...init,
      signal: AbortSignal.timeout(timeout),
      headers,
    });
  } catch (err) {
    const name = (err as Error).name;
    throw new Error(name === 'TimeoutError' ? 'The CalDAV server took too long to answer' : 'The CalDAV server could not be reached');
  }
  return response;
}

function normalizeCaldavUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw ApiError.badRequest('Use the full CalDAV calendar URL, including https://');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw ApiError.badRequest('CalDAV URLs must start with https:// (or http:// on a trusted local network)');
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url.toString();
}

async function testCaldav(url: string, username: string, password: string): Promise<void> {
  const auth = Buffer.from(`${username}:${password}`).toString('base64');
  let response: Response;
  try {
    response = await safeFetch(url, {
      method: 'PROPFIND',
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      headers: {
        authorization: `Basic ${auth}`,
        depth: '0',
        'content-type': 'application/xml; charset=utf-8',
      },
      body:
        '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:displayname/></d:prop></d:propfind>',
    });
  } catch (err) {
    const name = (err as Error).name;
    throw ApiError.badRequest(name === 'TimeoutError' ? 'The CalDAV server took too long to answer' : 'The CalDAV server could not be reached');
  }
  if (response.status === 401 || response.status === 403) {
    throw ApiError.badRequest('The CalDAV server rejected that username or app password');
  }
  if (!response.ok) throw ApiError.badRequest(`The CalDAV server answered ${response.status} ${response.statusText}`.trim());
}

/* -------------------------------------------------------------------------- */
/* Connections                                                               */
/* -------------------------------------------------------------------------- */

export async function createCaldavConnection(
  input: { name?: string; url: string; username: string; password: string; color?: string },
  config: AppConfig,
): Promise<CalendarConnection> {
  const url = normalizeCaldavUrl(input.url);
  const username = input.username.trim();
  if (!username) throw ApiError.badRequest('A CalDAV username is required');
  if (!input.password) throw ApiError.badRequest('A CalDAV app password is required');
  await testCaldav(url, username, input.password);
  let host = 'CalDAV calendar';
  try {
    host = new URL(url).hostname;
  } catch {
    /* validated above */
  }
  const now = nowIso();
  const id = newId('cal');
  const color = input.color ?? COLORS[listConnections().length % COLORS.length]!;
  const name = input.name?.trim() || host;
  run(
    `INSERT INTO calendar_connections
       (id, household_id, provider, name, account_label, calendar_id, calendar_name, credentials, color,
        access_role, writable, enabled, created_at, updated_at)
     VALUES (?, (SELECT id FROM household LIMIT 1), 'caldav', ?, ?, ?, ?, ?, ?, 'caldav', 1, 1, ?, ?)`,
    id,
    name.slice(0, 80),
    username.slice(0, 120),
    url,
    name.slice(0, 120),
    encryptCredentials({ username, password: input.password }, config),
    color,
    now,
    now,
  );
  const created = getConnection(id)!;
  commit(['calendar', 'dashboard']);
  return created;
}

export function createOAuthState(
  provider: 'google' | 'microsoft',
  input: {
    calendarId: string;
    allCalendars?: boolean;
    name?: string;
    color?: string;
    householdId: string;
    profileId: string;
  },
): string {
  const state = randomBytes(32).toString('base64url');
  const created = new Date();
  const expires = new Date(created.getTime() + OAUTH_STATE_MINUTES * 60_000);
  run('DELETE FROM calendar_oauth_states WHERE expires_at < ?', created.toISOString());
  run(
    `INSERT INTO calendar_oauth_states
       (state, provider, household_id, profile_id, calendar_id, all_calendars, name, color, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    state,
    provider,
    input.householdId,
    input.profileId,
    input.calendarId.trim() || 'primary',
    input.allCalendars ? 1 : 0,
    input.name?.trim() || 'Connected calendar',
    input.color ?? COLORS[listConnections().length % COLORS.length]!,
    created.toISOString(),
    expires.toISOString(),
  );
  return state;
}

export function oauthAuthorizeUrl(provider: 'google' | 'microsoft', state: string, config: AppConfig): string {
  if (provider === 'google') {
    const google = requireGoogleConfig(config);
    const params = new URLSearchParams({
      client_id: google.id,
      redirect_uri: googleRedirect(config),
      response_type: 'code',
      scope:
        'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly',
      access_type: 'offline',
      prompt: 'consent',
      state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }
  const microsoft = requireMicrosoftConfig(config);
  const params = new URLSearchParams({
    client_id: microsoft.id,
    redirect_uri: microsoftRedirect(config),
    response_type: 'code',
    response_mode: 'query',
    scope: 'offline_access Calendars.ReadWrite',
    prompt: 'consent',
    state,
  });
  return `https://login.microsoftonline.com/${encodeURIComponent(config.microsoftTenant)}/oauth2/v2.0/authorize?${params.toString()}`;
}

async function exchangeCode(provider: 'google' | 'microsoft', code: string, config: AppConfig): Promise<OAuthCredentials> {
  let tokenUrl: string;
  let body: URLSearchParams;
  if (provider === 'google') {
    const google = requireGoogleConfig(config);
    tokenUrl = 'https://oauth2.googleapis.com/token';
    body = new URLSearchParams({
      client_id: google.id,
      client_secret: google.secret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: googleRedirect(config),
    });
  } else {
    const microsoft = requireMicrosoftConfig(config);
    tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(config.microsoftTenant)}/oauth2/v2.0/token`;
    body = new URLSearchParams({
      client_id: microsoft.id,
      client_secret: microsoft.secret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: microsoftRedirect(config),
      scope: 'offline_access Calendars.ReadWrite',
    });
  }
  const data = await httpJson<{ access_token?: string; refresh_token?: string; expires_in?: number; token_type?: string }>(tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!data.access_token) throw ApiError.badRequest('The provider did not return an access token');
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: new Date(Date.now() + (data.expires_in ?? 3600) * 1000).toISOString(),
    tokenType: data.token_type,
  };
}

function microsoftCalendarUrl(calendarId: string): string {
  const path = calendarId === 'primary' ? '/me/calendar' : `/me/calendars/${encodeURIComponent(calendarId)}`;
  return `https://graph.microsoft.com/v1.0${path}`;
}

/**
 * Every calendar visible to the account, including read-only ones. Importing
 * Holidays/Birthdays is useful even though they cannot be written back to.
 */
async function listProviderCalendars(provider: 'google' | 'microsoft', token: string): Promise<ProviderCalendar[]> {
  if (provider === 'google') {
    const data = await httpJson<{
      items?: {
        id?: string;
        summary?: string;
        backgroundColor?: string;
        accessRole?: string;
        primary?: boolean;
      }[];
    }>(
      'https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=250&showHidden=true',
      { headers: { authorization: `Bearer ${token}` } },
    );
    const items = (data.items ?? []).filter((item) => Boolean(item.id));
    const accountLabel = items.find((item) => item.primary)?.id ?? null;
    return items.map((item) => ({
      id: item.id!,
      name: item.summary ?? item.id!,
      color: item.backgroundColor ?? null,
      accessRole: item.accessRole ?? null,
      writable: item.accessRole === 'writer' || item.accessRole === 'owner',
      primary: Boolean(item.primary),
      accountLabel,
    }));
  }
  const data = await httpJson<{
    value?: {
      id?: string;
      name?: string;
      color?: string;
      canEdit?: boolean;
      isDefaultCalendar?: boolean;
      owner?: { name?: string; address?: string };
    }[];
  }>(
    'https://graph.microsoft.com/v1.0/me/calendars?$top=100&$select=id,name,color,canEdit,isDefaultCalendar,owner',
    { headers: { authorization: `Bearer ${token}` } },
  );
  return (data.value ?? [])
    .filter((item) => Boolean(item.id))
    .map((item) => ({
      id: item.id!,
      name: item.name ?? item.id!,
      color: item.color ?? null,
      accessRole: item.canEdit === false ? 'read' : 'write',
      writable: item.canEdit !== false,
      primary: Boolean(item.isDefaultCalendar),
      accountLabel: item.owner?.address ?? item.owner?.name ?? null,
    }));
}

async function calendarMetadata(
  provider: 'google' | 'microsoft',
  calendarId: string,
  token: string,
): Promise<{ name: string; color?: string; accessRole: string; writable: boolean; accountLabel: string | null }> {
  if (provider === 'google') {
    const data = await httpJson<{
      summary?: string;
      backgroundColor?: string;
      accessRole?: string;
    }>(`https://www.googleapis.com/calendar/v3/users/me/calendarList/${encodeURIComponent(calendarId)}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const role = data.accessRole ?? 'reader';
    // The primary calendar's id is the account's email address. It makes a
    // wrong-account connection obvious without asking for an extra OAuth scope.
    let accountLabel: string | null = null;
    try {
      const primary = await httpJson<{ id?: string }>(
        'https://www.googleapis.com/calendar/v3/users/me/calendarList/primary',
        { headers: { authorization: `Bearer ${token}` } },
      );
      accountLabel = primary.id ?? null;
    } catch {
      /* account identity is helpful, not required to sync */
    }
    return {
      name: data.summary ?? calendarId,
      color: data.backgroundColor,
      accessRole: role,
      writable: role === 'writer' || role === 'owner',
      accountLabel,
    };
  }
  const data = await httpJson<{
    name?: string;
    canEdit?: boolean;
    owner?: { name?: string; address?: string };
    color?: string;
  }>(microsoftCalendarUrl(calendarId), {
    headers: { authorization: `Bearer ${token}` },
  });
  return {
    name: data.name ?? calendarId,
    color: data.color,
    accessRole: data.canEdit === false ? 'read' : 'write',
    writable: data.canEdit !== false,
    accountLabel: data.owner?.address ?? data.owner?.name ?? null,
  };
}

/**
 * Calendars the connected account can write to. This is deliberately limited
 * to writer/owner access: a read-only calendar belongs in the ICS section.
 */
export async function listAvailableCalendars(id: string, config: AppConfig): Promise<CalendarOption[]> {
  const row = getConnectionRow(id);
  if (!row) throw ApiError.notFound('That calendar connection no longer exists');
  if (row.provider === 'caldav') {
    return [
      {
        id: row.calendar_id,
        name: row.calendar_name ?? row.name,
        primary: true,
        color: row.color,
        accessRole: row.access_role,
        writable: bool(row.writable),
      },
    ];
  }
  const token = await accessToken(row, config);
  return (await listProviderCalendars(row.provider, token)).map((calendar) => ({
    id: calendar.id,
    name: calendar.name,
    primary: calendar.primary,
    color: calendar.color,
    accessRole: calendar.accessRole,
    writable: calendar.writable,
  }));
}

/** Point an existing connection at another calendar in the same account. */
export async function changeConnectionCalendar(
  id: string,
  calendarId: string,
  config: AppConfig,
): Promise<CalendarConnection> {
  const row = getConnectionRow(id);
  if (!row) throw ApiError.notFound('That calendar connection no longer exists');
  if (row.provider === 'caldav') {
    throw ApiError.badRequest('CalDAV connections are tied to one calendar URL. Add the other calendar separately.');
  }
  const nextId = calendarId.trim();
  if (!nextId) throw ApiError.badRequest('Choose a calendar first');
  const token = await accessToken(row, config);
  const meta = await calendarMetadata(row.provider, nextId, token);
  if (!meta.writable) {
    throw ApiError.badRequest('That calendar is read-only for this account. Use a read-only ICS subscription instead.');
  }
  run(
    `UPDATE calendar_connections
        SET calendar_id = ?, calendar_name = ?, account_label = COALESCE(?, account_label),
            access_role = ?, writable = 1,
            name = CASE WHEN name = 'Connected calendar' THEN ? ELSE name END,
            updated_at = ?
      WHERE id = ?`,
    nextId,
    meta.name.slice(0, 120),
    meta.accountLabel,
    meta.accessRole,
    meta.name.slice(0, 80),
    nowIso(),
    id,
  );
  commit(['calendar', 'dashboard']);
  return getConnection(id)!;
}

async function upsertProviderConnections(
  provider: 'google' | 'microsoft',
  householdId: string,
  calendars: ProviderCalendar[],
  credentials: OAuthCredentials,
  config: AppConfig,
  savedName?: string,
  savedColor?: string,
): Promise<CalendarConnection[]> {
  const encrypted = encryptCredentials(credentials, config);
  const now = nowIso();
  const ids: string[] = [];
  for (const calendar of calendars) {
    const existing = get<{ id: string; name: string }>(
      `SELECT id, name FROM calendar_connections
        WHERE provider = ? AND (calendar_id = ? OR (calendar_id = 'primary' AND ? = 1))
        ORDER BY created_at LIMIT 1`,
      provider,
      calendar.id,
      calendar.primary ? 1 : 0,
    );
    const customName = calendars.length === 1 && savedName && savedName !== 'Connected calendar' ? savedName : null;
    const displayName = (customName ?? calendar.name).slice(0, 80);
    // A single-color connection made sense when one grant meant one calendar.
    // With an account-wide import, give each new calendar its own legend color.
    const newColor = calendars.length > 1 ? COLORS[ids.length % COLORS.length]! : (savedColor ?? COLORS[ids.length % COLORS.length]!);
    if (existing) {
      run(
        `UPDATE calendar_connections
            SET calendar_id = ?, calendar_name = ?, account_label = COALESCE(?, account_label),
                credentials = ?, color = COALESCE(?, color), access_role = ?, writable = ?, enabled = 1,
                name = CASE WHEN name = 'Connected calendar' THEN ? ELSE name END,
                updated_at = ?
          WHERE id = ?`,
        calendar.id,
        calendar.name.slice(0, 120),
        calendar.accountLabel,
        encrypted,
        calendar.color ?? null,
        calendar.accessRole,
        calendar.writable ? 1 : 0,
        displayName,
        now,
        existing.id,
      );
      ids.push(existing.id);
      continue;
    }
    const id = newId('cal');
    run(
      `INSERT INTO calendar_connections
         (id, household_id, provider, name, account_label, calendar_id, calendar_name, credentials, color,
          access_role, writable, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      id,
      householdId,
      provider,
      displayName,
      calendar.accountLabel,
      calendar.id,
      calendar.name.slice(0, 120),
      encrypted,
      calendar.color ?? newColor,
      calendar.accessRole,
      calendar.writable ? 1 : 0,
      now,
      now,
    );
    ids.push(id);
  }
  commit(['calendar', 'dashboard']);
  return ids.map((id) => getConnection(id)).filter((connection): connection is CalendarConnection => Boolean(connection));
}

/** Add every calendar in an existing provider account, without another OAuth trip. */
export async function importAllProviderCalendars(id: string, config: AppConfig): Promise<CalendarConnection[]> {
  const row = getConnectionRow(id);
  if (!row) throw ApiError.notFound('That calendar connection no longer exists');
  if (row.provider === 'caldav') {
    throw ApiError.badRequest('CalDAV calendars are added individually.');
  }
  const token = await accessToken(row, config);
  const calendars = await listProviderCalendars(row.provider, token);
  const current = getConnectionRow(id)!;
  return upsertProviderConnections(
    row.provider,
    row.household_id,
    calendars,
    oauthCredentials(current, config),
    config,
    undefined,
    current.color,
  );
}

export async function completeOAuth(
  provider: 'google' | 'microsoft',
  code: string,
  state: string,
  config: AppConfig,
): Promise<CalendarConnection[]> {
  const saved = get<OAuthStateRow>('SELECT * FROM calendar_oauth_states WHERE state = ?', state);
  if (!saved || saved.provider !== provider) throw ApiError.badRequest('This sign-in link is no longer valid');
  if (Date.parse(saved.expires_at) < Date.now()) {
    run('DELETE FROM calendar_oauth_states WHERE state = ?', state);
    throw ApiError.badRequest('This sign-in link has expired. Start again from Settings.');
  }
  run('DELETE FROM calendar_oauth_states WHERE state = ?', state);
  const credentials = await exchangeCode(provider, code, config);
  let calendars: ProviderCalendar[] = [];
  try {
    calendars = await listProviderCalendars(provider, credentials.accessToken);
  } catch (err) {
    if (saved.all_calendars) {
      throw ApiError.badRequest(
        `${provider === 'google' ? 'Google' : 'Microsoft'} calendars could not be listed: ${(err as Error).message}`,
      );
    }
  }
  let selected: ProviderCalendar[];
  if (saved.all_calendars) {
    selected = calendars;
  } else {
    const wanted =
      calendars.find((calendar) => calendar.id === saved.calendar_id) ??
      (saved.calendar_id === 'primary' ? calendars.find((calendar) => calendar.primary) : undefined);
    if (wanted) {
      selected = [wanted];
    } else {
      const meta = await calendarMetadata(provider, saved.calendar_id, credentials.accessToken);
      selected = [
        {
          id: saved.calendar_id,
          name: meta.name,
          color: meta.color ?? null,
          accessRole: meta.accessRole,
          writable: meta.writable,
          primary: saved.calendar_id === 'primary',
          accountLabel: meta.accountLabel,
        },
      ];
    }
  }
  if (!selected.length) throw ApiError.badRequest('No calendars were returned by the provider');
  return upsertProviderConnections(provider, saved.household_id, selected, credentials, config, saved.name, saved.color);
}

/* -------------------------------------------------------------------------- */
/* Sync                                                                      */
/* -------------------------------------------------------------------------- */

function importWindow(tz: string): { from: string; to: string; startIso: string; endIso: string } {
  const today = localDate(nowIso(), tz);
  const from = addDays(today, -WINDOW_PAST_DAYS);
  const to = addDays(today, WINDOW_FUTURE_DAYS);
  return { from, to, startIso: dateTimeToUtc(from, '00:00', tz), endIso: dateTimeToUtc(addDays(to, 1), '00:00', tz) };
}

function linkedExternalIds(connectionId: string): Set<string> {
  return new Set(
    all<{ external_id: string }>('SELECT external_id FROM event_external_links WHERE connection_id = ?', connectionId).map(
      (row) => row.external_id,
    ),
  );
}

function saveRemoteEvents(connectionId: string, events: RemoteEvent[], syncedAt: string): void {
  tx(() => {
    run('DELETE FROM calendar_connection_events WHERE connection_id = ?', connectionId);
    for (const event of events) {
      run(
        `INSERT OR REPLACE INTO calendar_connection_events
           (connection_id, external_id, uid, title, description, location, starts_at, ends_at, all_day, href, imported_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        connectionId,
        event.externalId.slice(0, 800),
        event.uid.slice(0, 800),
        event.title.slice(0, 160),
        event.description,
        event.location,
        event.startsAt,
        event.endsAt,
        event.allDay ? 1 : 0,
        event.href ?? null,
        syncedAt,
      );
    }
    run(
      `UPDATE calendar_connections SET last_sync_at = ?, last_status = 'ok', last_error = NULL,
         event_count = ?, updated_at = ? WHERE id = ?`,
      syncedAt,
      events.length,
      syncedAt,
      connectionId,
    );
  });
}

async function syncGoogle(row: ConnectionRow, tz: string, token: string): Promise<RemoteEvent[]> {
  const window = importWindow(tz);
  const linked = linkedExternalIds(row.id);
  const events: RemoteEvent[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const params = new URLSearchParams({
      timeMin: window.startIso,
      timeMax: window.endIso,
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '2500',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const data = await httpJson<{
      items?: {
        id?: string;
        iCalUID?: string;
        recurringEventId?: string;
        status?: string;
        summary?: string;
        description?: string;
        location?: string;
        start?: { date?: string; dateTime?: string };
        end?: { date?: string; dateTime?: string };
      }[];
      nextPageToken?: string;
    }>(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(row.calendar_id)}/events?${params.toString()}`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    for (const item of data.items ?? []) {
      if (!item.id || item.status === 'cancelled' || !item.start) continue;
      if (linked.has(item.id) || (item.recurringEventId && linked.has(item.recurringEventId))) continue;
      const allDay = Boolean(item.start.date);
      const startsAt = allDay
        ? dateTimeToUtc(item.start.date!, '00:00', tz)
        : new Date(item.start.dateTime!).toISOString();
      const endsAt = allDay
        ? new Date(
            Date.parse(dateTimeToUtc(item.end?.date ?? addDays(item.start.date!, 1), '00:00', tz)) - 60_000,
          ).toISOString()
        : new Date(item.end?.dateTime ?? item.start.dateTime!).toISOString();
      events.push({
        externalId: item.id,
        uid: item.iCalUID ?? item.id,
        title: item.summary ?? 'Busy',
        description: item.description ?? null,
        location: item.location ?? null,
        startsAt,
        endsAt,
        allDay,
      });
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  return events;
}

async function syncMicrosoft(row: ConnectionRow, tz: string, token: string): Promise<RemoteEvent[]> {
  const window = importWindow(tz);
  const linked = linkedExternalIds(row.id);
  const events: RemoteEvent[] = [];
  let next: string | undefined =
    `${microsoftCalendarUrl(row.calendar_id)}/calendarView` +
    `?startDateTime=${encodeURIComponent(window.startIso)}&endDateTime=${encodeURIComponent(window.endIso)}` +
    `&$top=250&$select=id,iCalUId,seriesMasterId,subject,bodyPreview,location,start,end,isAllDay`;
  for (let page = 0; page < MAX_PAGES && next; page += 1) {
    if (!next.startsWith('https://graph.microsoft.com/')) throw new Error('Microsoft returned an unexpected next-page address');
    const data: MicrosoftEventPage = await httpJson<MicrosoftEventPage>(next, {
      headers: { authorization: `Bearer ${token}`, prefer: 'outlook.timezone="UTC"' },
    });
    for (const item of data.value ?? []) {
      if (!item.id || !item.start?.dateTime) continue;
      if (linked.has(item.id) || (item.seriesMasterId && linked.has(item.seriesMasterId))) continue;
      const startRaw = item.start.dateTime.endsWith('Z') ? item.start.dateTime : `${item.start.dateTime}Z`;
      const endRaw = item.end?.dateTime
        ? item.end.dateTime.endsWith('Z')
          ? item.end.dateTime
          : `${item.end.dateTime}Z`
        : startRaw;
      events.push({
        externalId: item.id,
        uid: item.iCalUId ?? item.id,
        title: item.subject ?? 'Busy',
        description: item.bodyPreview ?? null,
        location: item.location?.displayName ?? null,
        startsAt: new Date(startRaw).toISOString(),
        endsAt: new Date(endRaw).toISOString(),
        allDay: Boolean(item.isAllDay),
      });
    }
    next = data['@odata.nextLink'];
  }
  return events;
}

function xmlUnescape(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

async function syncCaldav(row: ConnectionRow, tz: string, config: AppConfig): Promise<RemoteEvent[]> {
  const window = importWindow(tz);
  const format = (iso: string) => iso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const body =
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">' +
    '<d:prop><d:getetag/><c:calendar-data/></d:prop>' +
    '<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">' +
    `<c:time-range start="${format(window.startIso)}" end="${format(window.endIso)}"/>` +
    '</c:comp-filter></c:comp-filter></c:filter></c:calendar-query>';
  const response = await caldavRequest(row, config, {
    method: 'REPORT',
    headers: { depth: '1', 'content-type': 'application/xml; charset=utf-8' },
    body,
  });
  if (!response.ok && response.status !== 207) {
    throw new Error(`CalDAV server answered ${response.status} ${response.statusText}`.trim());
  }
  const xml = await response.text();
  const linked = linkedExternalIds(row.id);
  const results: RemoteEvent[] = [];
  const responseRe = /<(?:[A-Za-z0-9_-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?response>/gi;
  const responses = [...xml.matchAll(responseRe)];
  // Some servers return the calendar-data blocks without a surrounding
  // response element; fall back to treating the whole body as one item.
  const blocks = responses.length
    ? responses.map((match) => ({ body: match[1] ?? '', href: null as string | null }))
    : [{ body: xml, href: null as string | null }];
  for (const block of blocks) {
    const hrefMatch = /<(?:[A-Za-z0-9_-]+:)?href[^>]*>([^<]+)<\/(?:[A-Za-z0-9_-]+:)?href>/i.exec(block.body);
    const href = hrefMatch ? xmlUnescape(hrefMatch[1]!.trim()) : null;
    const dataMatch = /<(?:[A-Za-z0-9_-]+:)?calendar-data[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?calendar-data>/i.exec(block.body);
    if (!dataMatch) continue;
    const parsed = parseIcs(xmlUnescape(dataMatch[1] ?? ''), tz);
    const occurrences = expandFeed(parsed, tz, window.from, window.to);
    for (const event of occurrences) {
      const base = event.uid.replace(/#\d{4}-\d{2}-\d{2}$/, '');
      if (linked.has(event.uid) || linked.has(base)) continue;
      results.push({
        externalId: event.uid,
        uid: event.uid,
        title: event.title,
        description: event.description,
        location: event.location,
        startsAt: event.startsAt,
        endsAt: event.endsAt,
        allDay: event.allDay,
        href: href ? new URL(href, row.calendar_id).toString() : null,
      });
    }
  }
  return results;
}

function calendarSyncError(provider: CalendarProvider, raw: string): string {
  const message = raw.slice(0, 400);
  if (
    provider === 'google' &&
    /invalid_grant|token has been expired or revoked|expired or revoked/i.test(message)
  ) {
    return 'Google authorization expired. Publish the Google OAuth app to “In production”, then use Reconnect. Testing-mode authorizations expire every 7 days.';
  }
  return message;
}

export async function syncConnection(id: string, tz: string, config: AppConfig): Promise<ConnectionSyncOutcome> {
  const row = getConnectionRow(id);
  if (!row) throw ApiError.notFound('That calendar connection no longer exists');
  if (!row.enabled) {
    return { ok: false, changed: false, count: row.event_count, message: 'That calendar is disabled', connection: getConnection(id) ?? null };
  }
  const syncedAt = nowIso();
  try {
    let events: RemoteEvent[];
    if (row.provider === 'caldav') {
      events = await syncCaldav(row, tz, config);
    } else {
      const token = await accessToken(row, config);
      events = row.provider === 'google' ? await syncGoogle(row, tz, token) : await syncMicrosoft(row, tz, token);
    }
    saveRemoteEvents(id, events, syncedAt);
    commit(['calendar', 'dashboard']);
    return {
      ok: true,
      changed: true,
      count: events.length,
      message: events.length === 1 ? '1 event synced' : `${events.length} events synced`,
      connection: getConnection(id) ?? null,
    };
  } catch (err) {
    const message = calendarSyncError(row.provider, (err as Error).message);
    run(
      `UPDATE calendar_connections SET last_sync_at = ?, last_status = 'error', last_error = ?, updated_at = ? WHERE id = ?`,
      syncedAt,
      message,
      syncedAt,
      id,
    );
    return { ok: false, changed: false, count: row.event_count, message, connection: getConnection(id) ?? null };
  }
}

export interface ImportedConnectionRow {
  connection_id: string;
  connection_name: string;
  connection_color: string;
  external_id: string;
  uid: string;
  title: string;
  description: string | null;
  location: string | null;
  starts_at: string;
  ends_at: string;
  all_day: number;
  href: string | null;
  writable: number;
}

/** Events from connected calendars, including read-only subscriptions. */
export function importedConnectionOccurrences(from: string, to: string, tz: string): ImportedOccurrence[] {
  const start = dateTimeToUtc(from, '00:00', tz);
  const end = dateTimeToUtc(addDays(to, 1), '00:00', tz);
  const rows = all<ImportedConnectionRow>(
    `SELECT e.connection_id, c.name AS connection_name, c.color AS connection_color,
            e.external_id, e.uid, e.title, e.description, e.location, e.starts_at, e.ends_at,
            e.all_day, e.href, c.writable
       FROM calendar_connection_events e
       JOIN calendar_connections c ON c.id = e.connection_id
      WHERE c.enabled = 1 AND e.starts_at < ? AND e.ends_at > ?
      ORDER BY e.starts_at`,
    end,
    start,
  );
  return rows.map((row) => ({
    uid: row.external_id,
    feedId: row.connection_id,
    feedName: row.connection_name,
    feedColor: row.connection_color,
    title: row.title,
    description: row.description,
    location: row.location,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    allDay: bool(row.all_day),
    occurrenceDate: localDate(row.starts_at, tz),
    externalId: row.external_id,
    writable: bool(row.writable),
  }));
}

/* -------------------------------------------------------------------------- */
/* Write-through                                                             */
/* -------------------------------------------------------------------------- */

function recurrenceRule(event: FamilyEvent): string | null {
  if (!event.recurrence) return null;
  const rule = event.recurrence;
  const parts = [`FREQ=${rule.freq}`, `INTERVAL=${Math.max(1, rule.interval)}`];
  if (rule.byweekday?.length) {
    const days = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
    parts.push(`BYDAY=${rule.byweekday.map((day) => days[day]).filter(Boolean).join(',')}`);
  }
  if (rule.count) parts.push(`COUNT=${rule.count}`);
  else if (rule.until) parts.push(`UNTIL=${rule.until.replace(/-/g, '')}T235959Z`);
  return parts.join(';');
}

function googleEventBody(event: FamilyEvent, tz: string) {
  const allDay = event.allDay;
  const start = allDay
    ? { date: localDate(event.startsAt, tz) }
    : { dateTime: event.startsAt, timeZone: tz };
  const end = allDay
    ? { date: addDays(localDate(event.endsAt, tz), 1) }
    : { dateTime: event.endsAt, timeZone: tz };
  return {
    summary: event.title,
    description: event.description ?? undefined,
    location: event.location ?? undefined,
    start,
    end,
    ...(event.recurrence ? { recurrence: [`RRULE:${recurrenceRule(event)}`] } : {}),
  };
}

function microsoftEventBody(event: FamilyEvent, tz: string) {
  const start = { dateTime: event.startsAt, timeZone: tz };
  const end = { dateTime: event.endsAt, timeZone: tz };
  let recurrence: Record<string, unknown> | undefined;
  if (event.recurrence) {
    const rule = event.recurrence;
    const patternType =
      rule.freq === 'DAILY' ? 'daily' : rule.freq === 'WEEKLY' ? 'weekly' : rule.freq === 'MONTHLY' ? 'absoluteMonthly' : 'absoluteYearly';
    const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    const pattern: Record<string, unknown> = { type: patternType, interval: Math.max(1, rule.interval) };
    if (rule.freq === 'WEEKLY' && rule.byweekday?.length) {
      pattern.daysOfWeek = rule.byweekday.map((day) => days[day]).filter(Boolean);
    }
    recurrence = {
      pattern,
      range: rule.count
        ? { type: 'numbered', numberOfOccurrences: rule.count, startDate: localDate(event.startsAt, tz) }
        : rule.until
          ? { type: 'endDate', endDate: rule.until, startDate: localDate(event.startsAt, tz) }
          : { type: 'noEnd', startDate: localDate(event.startsAt, tz) },
    };
  }
  return {
    subject: event.title,
    body: event.description ? { contentType: 'text', content: event.description } : undefined,
    location: event.location ? { displayName: event.location } : undefined,
    start,
    end,
    isAllDay: event.allDay,
    ...(recurrence ? { recurrence } : {}),
  };
}

function icsEscape(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
}

function icsStamp(iso: string): string {
  return iso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function icsDate(date: string): string {
  return date.replace(/-/g, '');
}

function eventIcs(event: FamilyEvent, tz: string, uid: string): string {
  const allDay = event.allDay;
  const start = allDay ? `DTSTART;VALUE=DATE:${icsDate(localDate(event.startsAt, tz))}` : `DTSTART:${icsStamp(event.startsAt)}`;
  const end = allDay
    ? `DTEND;VALUE=DATE:${icsDate(addDays(localDate(event.endsAt, tz), 1))}`
    : `DTEND:${icsStamp(event.endsAt)}`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Family Command Center//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${icsEscape(uid)}`,
    `DTSTAMP:${icsStamp(nowIso())}`,
    start,
    end,
    `SUMMARY:${icsEscape(event.title)}`,
    event.description ? `DESCRIPTION:${icsEscape(event.description)}` : '',
    event.location ? `LOCATION:${icsEscape(event.location)}` : '',
    recurrenceRule(event) ? `RRULE:${recurrenceRule(event)}` : '',
    'END:VEVENT',
    'END:VCALENDAR',
  ].filter(Boolean);
  return `${lines.join('\r\n')}\r\n`;
}

function requireConnectionForWrite(id: string): ConnectionRow {
  const row = getConnectionRow(id);
  if (!row) throw ApiError.notFound('That calendar connection no longer exists');
  if (!row.enabled) throw ApiError.badRequest('That calendar connection is disabled');
  if (!row.writable) throw ApiError.badRequest('That calendar is read-only for this account');
  return row;
}

async function createRemoteEvent(
  row: ConnectionRow,
  event: FamilyEvent,
  tz: string,
  config: AppConfig,
): Promise<{ externalId: string; etag: string | null }> {
  if (row.provider === 'google') {
    const token = await accessToken(row, config);
    const data = await httpJson<{ id?: string; etag?: string }>(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(row.calendar_id)}/events`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(googleEventBody(event, tz)),
      },
    );
    if (!data.id) throw new Error('Google did not return the new event id');
    return { externalId: data.id, etag: data.etag ?? null };
  }
  if (row.provider === 'microsoft') {
    const token = await accessToken(row, config);
    const data = await httpJson<{ id?: string; '@odata.etag'?: string }>(
      `${microsoftCalendarUrl(row.calendar_id)}/events`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(microsoftEventBody(event, tz)),
      },
    );
    if (!data.id) throw new Error('Microsoft did not return the new event id');
    return { externalId: data.id, etag: data['@odata.etag'] ?? null };
  }
  const uid = `${event.id}@family-command-center`;
  const href = new URL(`${uid.replace(/[^A-Za-z0-9._-]/g, '_')}.ics`, row.calendar_id).toString();
  const response = await caldavFetch(row, config, href, {
    method: 'PUT',
    headers: { 'content-type': 'text/calendar; charset=utf-8', 'if-none-match': '*' },
    body: eventIcs(event, tz, uid),
  });
  if (!response.ok) throw new Error(`CalDAV server rejected the event (${response.status})`);
  return { externalId: uid, etag: href };
}

export async function createEventOnCalendar(
  connectionId: string,
  event: FamilyEvent,
  tz: string,
  config: AppConfig,
): Promise<void> {
  const row = requireConnectionForWrite(connectionId);
  const remote = await createRemoteEvent(row, event, tz, config);
  linkEvent(event.id, connectionId, remote.externalId, remote.etag);
}

export async function updateEventOnCalendar(
  event: FamilyEvent,
  tz: string,
  config: AppConfig,
): Promise<void> {
  const link = getEventLink(event.id);
  if (!link) return;
  const row = requireConnectionForWrite(link.connection_id);
  if (row.provider === 'google') {
    const token = await accessToken(row, config);
    await httpJson(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(row.calendar_id)}/events/${encodeURIComponent(link.external_id)}`,
      {
        method: 'PUT',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(googleEventBody(event, tz)),
      },
    );
    return;
  }
  if (row.provider === 'microsoft') {
    const token = await accessToken(row, config);
    await httpJson(
      `${microsoftCalendarUrl(row.calendar_id)}/events/${encodeURIComponent(link.external_id)}`,
      {
        method: 'PATCH',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(microsoftEventBody(event, tz)),
      },
    );
    return;
  }
  if (!link.etag) throw new Error('This CalDAV event is missing its server address');
  const response = await caldavFetch(row, config, link.etag, {
    method: 'PUT',
    headers: { 'content-type': 'text/calendar; charset=utf-8' },
    body: eventIcs(event, tz, link.external_id),
  });
  if (!response.ok) throw new Error(`CalDAV server rejected the update (${response.status})`);
}

/* A CalDAV item has its own URL, separate from the calendar collection. */
async function deleteCaldavItem(href: string, row: ConnectionRow, config: AppConfig): Promise<void> {
  const credentials = caldavCredentials(row, config);
  const auth = Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64');
  const response = await fetch(href, {
    method: 'DELETE',
    headers: { authorization: `Basic ${auth}`, 'if-match': '*' },
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  if (response.status !== 404 && response.status !== 410 && !response.ok) {
    throw new Error(`CalDAV server rejected the delete (${response.status})`);
  }
}

/* Keep the provider-specific delete in one exported call used by the event route. */
export async function deleteLinkedEvent(eventId: string, config: AppConfig): Promise<void> {
  const link = getEventLink(eventId);
  if (!link) return;
  const row = getConnectionRow(link.connection_id);
  if (!row) return;
  if (row.provider === 'caldav') {
    if (!link.etag) throw new Error('This CalDAV event is missing its server address');
    await deleteCaldavItem(link.etag, row, config);
    return;
  }
  if (row.provider === 'google') {
    const token = await accessToken(row, config);
    const response = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(row.calendar_id)}/events/${encodeURIComponent(link.external_id)}`,
      { method: 'DELETE', headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) },
    );
    if (response.status !== 404 && response.status !== 410 && !response.ok) {
      throw new Error(`Google could not delete the event (${response.status})`);
    }
    return;
  }
  const token = await accessToken(row, config);
  const response = await fetch(
    `${microsoftCalendarUrl(row.calendar_id)}/events/${encodeURIComponent(link.external_id)}`,
    { method: 'DELETE', headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) },
  );
  if (response.status !== 404 && response.status !== 410 && !response.ok) {
    throw new Error(`Microsoft could not delete the event (${response.status})`);
  }
}

/** Delete an event that was pulled into the connection cache, not created here. */
export async function deleteImportedExternalEvent(connectionId: string, externalId: string, config: AppConfig): Promise<void> {
  const row = getConnectionRow(connectionId);
  if (!row) throw ApiError.notFound('That calendar connection no longer exists');
  if (!row.writable) throw ApiError.badRequest('That calendar is read-only for this account');
  const cached = get<{ href: string | null }>(
    'SELECT href FROM calendar_connection_events WHERE connection_id = ? AND external_id = ?',
    connectionId,
    externalId,
  );
  if (!cached) throw ApiError.notFound('That event is no longer in the synced calendar');
  if (row.provider === 'caldav') {
    if (!cached.href) throw new Error('This CalDAV event is missing its server address');
    await deleteCaldavItem(cached.href, row, config);
  } else {
    const token = await accessToken(row, config);
    const endpoint =
      row.provider === 'google'
        ? `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(row.calendar_id)}/events/${encodeURIComponent(externalId)}`
        : `${microsoftCalendarUrl(row.calendar_id)}/events/${encodeURIComponent(externalId)}`;
    const response = await fetch(endpoint, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    if (response.status !== 404 && response.status !== 410 && !response.ok) {
      throw new Error(`${row.provider === 'google' ? 'Google' : 'Microsoft'} could not delete the event (${response.status})`);
    }
  }
  run('DELETE FROM calendar_connection_events WHERE connection_id = ? AND external_id = ?', connectionId, externalId);
  commit(['calendar', 'dashboard']);
}

/** Refresh every enabled connection that has not synced recently, including read-only calendars. */
export async function syncDueConnections(
  tz: string,
  config: AppConfig,
  log?: { warn: (obj: unknown, msg?: string) => void },
): Promise<number> {
  const cutoff = new Date(Date.now() - 60 * 60_000).toISOString();
  const due = all<{ id: string }>(
    'SELECT id FROM calendar_connections WHERE enabled = 1 AND (last_sync_at IS NULL OR last_sync_at < ?)',
    cutoff,
  );
  let synced = 0;
  for (const connection of due) {
    try {
      const result = await syncConnection(connection.id, tz, config);
      if (result.ok) synced += 1;
    } catch (err) {
      log?.warn({ err, connectionId: connection.id }, 'calendar connection refresh failed');
    }
  }
  return synced;
}
