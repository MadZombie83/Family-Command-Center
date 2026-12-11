import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isPublicAddress } from '../lib/public-fetch.js';
import { all, get, run, tx } from '../db.js';
import { ApiError } from '../lib/http.js';
import { newId } from '../lib/ids.js';
import { diffDays, localDate, nowIso } from '../lib/time.js';
import { decryptCredentials, encryptCredentials } from '../lib/credentials.js';
import { createNotification } from './notifications.js';
import type { AppConfig } from '../config.js';

/**
 * A Carribrary link is one reader's private page-progress bridge.
 *
 * Carribrary keeps notes and full history encrypted in the reader's browser.
 * The link itself carries reading progress only: titles, pages and finished
 * state. Everything else needs its own grant from the reader inside
 * Carribrary, and FCC never asks for the private-list passphrase or the
 * recovery code. A link without the progress grant is refused, so a pairing
 * code on its own moves no reading data. Every query is scoped to one FCC
 * profile.
 */

const CACHE_POLICY_MS = 15 * 60_000;
const REMOTE_TIMEOUT_MS = 6000;

/** The grants a reader made in Carribrary's Connected reading card. */
export interface ReaderGrants {
  progress: boolean;
  ratings: boolean;
  goal: boolean;
  loans: boolean;
  holds: boolean;
}

const ALL_GRANTS: ReaderGrants = { progress: true, ratings: true, goal: true, loans: true, holds: true };
const NO_GRANTS: ReaderGrants = { progress: false, ratings: false, goal: false, loans: false, holds: false };

/**
 * Progress is the one grant that must be explicit. Carribrary 2.0.63 issues
 * the `reading:read` + `reading:write` pair for it; `reading:progress` is the
 * single-scope form. The other grants are separate and never implied.
 */
export function readerGrants(scopes: readonly string[]): ReaderGrants {
  const has = (scope: string) => scopes.includes(scope);
  return {
    progress: has('reading:progress') || (has('reading:read') && has('reading:write')),
    ratings: has('reading:ratings'),
    goal: has('reading:goal'),
    loans: has('circulation:read'),
    holds: has('circulation:holds'),
  };
}

function parseScopes(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((scope): scope is string => typeof scope === 'string' && /^[a-z]{3,20}:[a-z]{3,24}$/.test(scope))
    .slice(0, 20);
}

/**
 * A link saved before consent scopes existed has no scope list. It keeps the
 * access it was created with, so an upgrade never hides a reader's own data.
 * Every link created now stores an explicit list and can only be activated
 * with the progress grant.
 */
export function linkGrants(link: { scopes?: string | null }): ReaderGrants {
  const raw = typeof link.scopes === 'string' ? link.scopes.trim() : '';
  if (!raw) return { ...ALL_GRANTS };
  try {
    const parsed = JSON.parse(raw) as unknown;
    return readerGrants(parseScopes(parsed));
  } catch {
    return { ...ALL_GRANTS };
  }
}

export function grantedScopes(grants: ReaderGrants): string[] {
  const scopes: string[] = [];
  if (grants.progress) scopes.push('reading:progress');
  if (grants.ratings) scopes.push('reading:ratings');
  if (grants.goal) scopes.push('reading:goal');
  if (grants.loans) scopes.push('circulation:read');
  if (grants.holds) scopes.push('circulation:holds');
  return scopes;
}

export const NO_READER_GRANTS = NO_GRANTS;

export interface ReaderLinkRow {
  id: string;
  household_id: string;
  profile_id: string;
  server_url: string;
  library_name: string;
  remote_reader_id: string;
  remote_reader_name: string;
  credential: string;
  status: 'active' | 'authorization_lost' | 'disconnected';
  created_at: string;
  updated_at: string;
  last_verified_at: string | null;
  last_sync_at: string | null;
  last_error: string | null;
  revoked_at: string | null;
  goal_year: number | null;
  annual_goal: number;
  completed_this_year: number;
  scopes: string;
}

export interface ReadingSession {
  id: string;
  startedDate: string;
  finishedDate: string;
  currentPage: number;
  totalPages: number;
  rating: number;
}

export interface ReadingEntry {
  entryId: string;
  copyId: string;
  title: string;
  author: string;
  coverUrl: string;
  status: 'want' | 'reading' | 'finished';
  currentPage: number;
  totalPages: number;
  unit: string;
  revision: number;
  updatedAt: string;
  dueDate: string | null;
  rating: number;
  startedDate: string;
  sessions: ReadingSession[];
  annotationCount: number;
}

export interface ReadingLoan {
  loanId: string;
  copyId: string;
  title: string;
  author: string;
  coverUrl: string;
  checkoutDate: string;
  dueDate: string | null;
  returnedDate: string | null;
  overdue: boolean;
  renewalCount: number;
}

export interface ReadingHold {
  holdId: string;
  requestId: string;
  copyId: string;
  title: string;
  author: string;
  stage: string;
  status: string;
  createdAt: string;
}

interface ReadingSnapshot {
  entries: ReadingEntry[];
  loans: ReadingLoan[];
  holds: ReadingHold[];
  year: number;
  annualGoal: number;
  completedThisYear: number;
}

interface ClaimedLink {
  linkId: string;
  token: string;
  serverUrl: string;
  libraryName: string;
  readerId: string;
  readerName: string;
  scopes: string[];
}

interface RemoteResult {
  status: number;
  body: unknown;
}

interface EntryRow {
  entry_id: string;
  copy_id: string;
  title: string;
  author: string;
  cover_url: string;
  status: 'want' | 'reading' | 'finished';
  current_page: number;
  total_pages: number;
  unit: string;
  revision: number;
  remote_updated_at: string;
  due_date: string | null;
  rating: number;
  started_date: string;
  sessions_json: string;
  annotation_count: number;
}

const privateSuffixes = ['.local', '.lan', '.internal', '.home'];

/** Exact IP checks only. A name such as 10.example.org is not a private IP. */
export function privateReaderHost(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, '');
  if (isIP(bare)) {
    if (bare.includes(':')) {
      return bare === '::1' || /^fe80:/i.test(bare) || /^f[cd][0-9a-f]{2}:/i.test(bare);
    }
    const [a, b] = bare.split('.').map(Number);
    return a === 127 || a === 10 || (a === 192 && b === 168) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
  }
  return host === 'localhost' || privateSuffixes.some((suffix) => host.endsWith(suffix));
}

/** A remote link must use HTTPS. Loopback and home-LAN HTTP is allowed. */
export function normalizeReaderOrigin(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw ApiError.badRequest('Enter the Carribrary address as a complete URL, such as https://books.example.org');
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw ApiError.badRequest('Use the Carribrary server address without a path, sign-in name, query or fragment.');
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && privateReaderHost(host))) {
    throw ApiError.badRequest('Remote Carribrary links need HTTPS. HTTP is accepted only on this machine or the home network.');
  }
  return url.origin;
}

async function assertRemoteDestination(url: string): Promise<void> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') return;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  // An explicit loopback or LAN address is the deliberate local-network policy.
  if (privateReaderHost(host)) return;
  let addresses;
  try {
    addresses = await dnsLookup(host, { all: true, verbatim: true });
  } catch {
    throw new ApiError(502, 'carribrary_unreachable', 'The Carribrary address could not be resolved.');
  }
  if (!addresses.length || addresses.some((entry) => !isPublicAddress(entry.address))) {
    throw ApiError.badRequest('A remote Carribrary address must resolve to a public internet address.');
  }
}

async function callJson(url: string, init: RequestInit): Promise<RemoteResult> {
  await assertRemoteDestination(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REMOTE_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      ...init,
      redirect: 'error',
      signal: controller.signal,
      headers: {
        accept: 'application/json',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
    });
    const text = await response.text();
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    return { status: response.status, body };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(502, 'carribrary_unreachable', 'Carribrary could not be reached. Check its address and that it is running.');
  } finally {
    clearTimeout(timer);
  }
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function integer(value: unknown, fallback = -1): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : fallback;
}

function dateText(value: unknown): string | null {
  const raw = text(value, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
}

function asSession(value: unknown): ReadingSession | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  const id = text(item.id, 80);
  const startedDate = dateText(item.startedDate);
  const finishedDate = dateText(item.finishedDate);
  const currentPage = integer(item.currentPage);
  const totalPages = integer(item.totalPages);
  if (!id || !startedDate || !finishedDate || currentPage < 0 || totalPages < 0 || currentPage > 100000 || totalPages > 100000) return null;
  return {
    id, startedDate, finishedDate, currentPage, totalPages,
    rating: Math.min(5, integer(item.rating, 0)),
  };
}

function asEntry(value: unknown): ReadingEntry | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  const status = item.status;
  if (status !== 'want' && status !== 'reading' && status !== 'finished') return null;
  const entryId = text(item.entryId, 80);
  const copyId = text(item.copyId, 80);
  const revision = integer(item.revision);
  const currentPage = integer(item.currentPage);
  const totalPages = integer(item.totalPages);
  if (!entryId || !copyId || revision < 0 || currentPage < 0 || totalPages < 0) return null;
  const sessionsRaw = Array.isArray(item.sessions) && item.sessions.length <= 1000 ? item.sessions : [];
  const sessions = sessionsRaw.map(asSession).filter((session): session is ReadingSession => session !== null);
  return {
    entryId,
    copyId,
    title: text(item.title, 300),
    author: text(item.author, 200),
    coverUrl: text(item.coverUrl, 1200),
    status,
    currentPage,
    totalPages,
    unit: text(item.unit, 20) || 'page',
    revision,
    updatedAt: text(item.updatedAt, 40) || new Date(0).toISOString(),
    dueDate: dateText(item.dueDate),
    rating: Math.min(5, integer(item.rating, 0)),
    startedDate: dateText(item.startedDate) ?? '',
    sessions,
    annotationCount: Math.min(1000, integer(item.annotationCount, 0)),
  };
}

function asLoan(value: unknown): ReadingLoan | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  const loanId = text(item.loanId, 80);
  const copyId = text(item.copyId, 80);
  if (!loanId || !copyId) return null;
  const checkoutDate = dateText(item.checkoutDate);
  if (!checkoutDate) return null;
  return {
    loanId,
    copyId,
    title: text(item.title, 300),
    author: text(item.author, 200),
    coverUrl: text(item.coverUrl, 1200),
    checkoutDate,
    dueDate: dateText(item.dueDate),
    returnedDate: dateText(item.returnedDate),
    overdue: item.overdue === true,
    renewalCount: Math.min(100, integer(item.renewalCount, 0)),
  };
}

function asHold(value: unknown): ReadingHold | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  const holdId = text(item.holdId, 80);
  const copyId = text(item.copyId, 80);
  if (!holdId || !copyId) return null;
  return {
    holdId,
    requestId: text(item.requestId, 80),
    copyId,
    title: text(item.title, 300),
    author: text(item.author, 200),
    stage: text(item.stage, 20),
    status: text(item.status, 20),
    createdAt: text(item.createdAt, 40),
  };
}

function asSnapshot(body: Record<string, unknown>): ReadingSnapshot | null {
  if (!Array.isArray(body.entries) || body.entries.length > 5000) return null;
  if (body.loans !== undefined && (!Array.isArray(body.loans) || body.loans.length > 500)) return null;
  if (body.holds !== undefined && (!Array.isArray(body.holds) || body.holds.length > 500)) return null;
  const entries = body.entries.map(asEntry);
  if (entries.some((entry) => entry === null)) return null;
  const loans = (Array.isArray(body.loans) ? body.loans : []).map(asLoan).filter((loan): loan is ReadingLoan => loan !== null);
  const holds = (Array.isArray(body.holds) ? body.holds : []).map(asHold).filter((hold): hold is ReadingHold => hold !== null);
  const year = integer(body.year, new Date().getUTCFullYear());
  return {
    entries: entries as ReadingEntry[],
    loans,
    holds,
    year: year >= 1900 && year <= 2200 ? year : new Date().getUTCFullYear(),
    annualGoal: Math.min(10000, integer(body.annualGoal, 0)),
    completedThisYear: Math.min(100000, integer(body.completedThisYear, 0)),
  };
}

export async function claimReaderLink(origin: string, code: string, clientName: string): Promise<ClaimedLink> {
  const result = await callJson(`${origin}/reader-link/claim`, {
    method: 'POST',
    body: JSON.stringify({ code: code.trim(), clientName }),
  });
  if (result.status === 404) {
    throw new ApiError(502, 'carribrary_link_unsupported', 'This Carribrary server does not offer Family Command Center links, or its public HTTPS address is not enabled.');
  }
  if (result.status === 401) {
    throw ApiError.badRequest('That Carribrary code is invalid, expired, or already used. Make a new code in Carribrary and try again.');
  }
  if (result.status === 403) {
    throw ApiError.badRequest('Carribrary did not approve this reader. Sign in to the approved borrower account and make a new code.');
  }
  if (result.status !== 200 || !result.body || typeof result.body !== 'object') {
    throw new ApiError(502, 'carribrary_unreachable', 'Carribrary could not approve this link. Check its address and try again.');
  }
  const body = result.body as Record<string, unknown>;
  const token = text(body.token, 200);
  const returnedOrigin = normalizeReaderOrigin(text(body.serverUrl, 300));
  const readerId = text(body.readerId, 80);
  if (returnedOrigin !== origin || !/^[A-Za-z0-9_-]{43}$/.test(token) || !readerId) {
    throw new ApiError(502, 'carribrary_bad_response', 'Carribrary returned an unexpected link. Nothing was saved.');
  }
  return {
    linkId: text(body.linkId, 80),
    token,
    serverUrl: returnedOrigin,
    libraryName: text(body.libraryName, 120) || 'Carribrary',
    readerId,
    readerName: text(body.readerName, 80) || 'Reader',
    scopes: parseScopes(body.scopes),
  };
}

function linkCredential(link: ReaderLinkRow, config: AppConfig): string {
  try {
    const value = decryptCredentials<{ token?: string }>(link.credential, config);
    if (value.token && /^[A-Za-z0-9_-]{43}$/.test(value.token)) return value.token;
  } catch {
    /* an unreadable credential is treated as lost authorization */
  }
  throw new ApiError(409, 'reading_authorization_lost', 'Carribrary authorization can no longer be read. Reconnect the link.');
}

function parseSessions(raw: string): ReadingSession[] {
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return [];
    return value.map(asSession).filter((session): session is ReadingSession => session !== null).slice(0, 1000);
  } catch {
    return [];
  }
}

function entryRows(linkId: string): ReadingEntry[] {
  return all<EntryRow>(
    `SELECT entry_id, copy_id, title, author, cover_url, status, current_page, total_pages,
            unit, revision, remote_updated_at, due_date, rating, started_date, sessions_json,
            annotation_count
       FROM reading_cache WHERE link_id = ?
      ORDER BY CASE status WHEN 'reading' THEN 0 WHEN 'want' THEN 1 ELSE 2 END,
               remote_updated_at DESC, title COLLATE NOCASE`,
    linkId,
  ).slice(0, 2000).map((row) => ({
    entryId: row.entry_id,
    copyId: row.copy_id,
    title: row.title,
    author: row.author,
    coverUrl: row.cover_url,
    status: row.status,
    currentPage: row.current_page,
    totalPages: row.total_pages,
    unit: row.unit,
    revision: row.revision,
    updatedAt: row.remote_updated_at,
    dueDate: row.due_date,
    rating: row.rating,
    startedDate: row.started_date,
    sessions: parseSessions(row.sessions_json),
    annotationCount: row.annotation_count,
  }));
}

function loanRows(linkId: string): ReadingLoan[] {
  return all<{
    loan_id: string; copy_id: string; title: string; author: string; cover_url: string;
    checkout_date: string; due_date: string | null; returned_date: string | null;
    overdue: number; renewal_count: number;
  }>(
    `SELECT loan_id, copy_id, title, author, cover_url, checkout_date, due_date,
            returned_date, overdue, renewal_count
       FROM reading_loans WHERE link_id = ?
      ORDER BY CASE WHEN returned_date IS NULL THEN 0 ELSE 1 END, due_date, title COLLATE NOCASE`,
    linkId,
  ).slice(0, 500).map((row) => ({
    loanId: row.loan_id,
    copyId: row.copy_id,
    title: row.title,
    author: row.author,
    coverUrl: row.cover_url,
    checkoutDate: row.checkout_date,
    dueDate: row.due_date,
    returnedDate: row.returned_date,
    overdue: row.overdue === 1,
    renewalCount: row.renewal_count,
  }));
}

function holdRows(linkId: string): ReadingHold[] {
  return all<{
    hold_id: string; request_id: string; copy_id: string; title: string; author: string;
    stage: string; status: string; created_at: string;
  }>(
    `SELECT hold_id, request_id, copy_id, title, author, stage, status, created_at
       FROM reading_holds WHERE link_id = ? ORDER BY created_at, title COLLATE NOCASE`,
    linkId,
  ).slice(0, 500).map((row) => ({
    holdId: row.hold_id,
    requestId: row.request_id,
    copyId: row.copy_id,
    title: row.title,
    author: row.author,
    stage: row.stage,
    status: row.status,
    createdAt: row.created_at,
  }));
}

function pendingRows(linkId: string) {
  return all<{
    entry_id: string; copy_id: string; current_page: number; total_pages: number;
    expected_revision: number; request_id: string; state: 'pending' | 'failed'; error: string | null; updated_at: string;
  }>(
    `SELECT entry_id, copy_id, current_page, total_pages, expected_revision, request_id, state, error, updated_at
       FROM reading_outbox WHERE link_id = ? ORDER BY updated_at`,
    linkId,
  ).map((row) => ({
    entryId: row.entry_id,
    copyId: row.copy_id,
    currentPage: row.current_page,
    totalPages: row.total_pages,
    expectedRevision: row.expected_revision,
    state: row.state,
    error: row.error,
    updatedAt: row.updated_at,
  }));
}

function profileName(profileId: string): string {
  const row = get<{ display_name: string }>('SELECT display_name FROM profiles WHERE id = ?', profileId);
  return row?.display_name ?? '';
}

function minimal(link: ReaderLinkRow | undefined, status: string, message: string) {
  return {
    linked: false,
    status,
    serverUrl: link?.server_url ?? null,
    libraryName: link?.library_name ?? null,
    readerName: link?.remote_reader_name ?? null,
    lastSyncAt: link?.last_sync_at ?? null,
    lastVerifiedAt: link?.last_verified_at ?? null,
    message,
  };
}

function localStatus(link: ReaderLinkRow, extra: { stale?: boolean; message?: string; cacheExpired?: boolean } = {}) {
  const grants = linkGrants(link);
  const hideCache = extra.cacheExpired === true;
  const entries = hideCache
    ? []
    : entryRows(link.id).map((entry) => (grants.ratings ? entry : { ...entry, rating: 0, sessions: [] }));
  const pending = pendingRows(link.id);
  return {
    linked: true,
    status: 'active',
    serverUrl: link.server_url,
    libraryName: link.library_name,
    reader: { id: link.remote_reader_id, name: link.remote_reader_name },
    profile: { id: link.profile_id, name: profileName(link.profile_id) },
    lastSyncAt: link.last_sync_at,
    lastVerifiedAt: link.last_verified_at,
    cachePolicyMinutes: CACHE_POLICY_MS / 60_000,
    stale: extra.stale ?? false,
    cacheExpired: extra.cacheExpired ?? false,
    message: extra.message,
    grants,
    year: grants.goal ? link.goal_year : null,
    annualGoal: grants.goal ? link.annual_goal : 0,
    completedThisYear: grants.goal ? link.completed_this_year : 0,
    entries,
    loans: grants.loans && !hideCache ? loanRows(link.id) : [],
    holds: grants.holds && !hideCache ? holdRows(link.id) : [],
    pending,
  };
}

function readLink(profileId: string): ReaderLinkRow | undefined {
  return get<ReaderLinkRow>('SELECT * FROM reader_links WHERE profile_id = ?', profileId);
}

function markUnreachable(link: ReaderLinkRow, message: string): ReaderLinkRow {
  run('UPDATE reader_links SET last_error = ?, updated_at = ? WHERE id = ?', message, nowIso(), link.id);
  return { ...link, last_error: message, updated_at: nowIso() };
}

function loseAuthorization(link: ReaderLinkRow): void {
  tx(() => {
    run(
      `UPDATE reader_links SET status = 'authorization_lost', credential = '', last_error = ?, revoked_at = ?, updated_at = ?
        WHERE id = ?`,
      'Carribrary no longer accepts this link. Reconnect it from the reader account.',
      nowIso(),
      nowIso(),
      link.id,
    );
    run('DELETE FROM reading_cache WHERE link_id = ?', link.id);
    run('DELETE FROM reading_loans WHERE link_id = ?', link.id);
    run('DELETE FROM reading_holds WHERE link_id = ?', link.id);
    run('DELETE FROM reading_outbox WHERE link_id = ?', link.id);
    run('DELETE FROM reading_receipts WHERE link_id = ?', link.id);
  });
  clearReadingReminders(link.id);
}

function applyEntry(linkId: string, entry: ReadingEntry): void {
  // A loan-only title starts with a temporary ID. Carribrary returns the real
  // ReadingEntries ID after the first page save; keep one cached row per copy.
  run('DELETE FROM reading_cache WHERE link_id = ? AND copy_id = ? AND entry_id <> ?', linkId, entry.copyId, entry.entryId);
  run(
    `INSERT INTO reading_cache
       (link_id, entry_id, copy_id, title, author, cover_url, status, current_page, total_pages,
        unit, revision, remote_updated_at, due_date, rating, started_date, sessions_json,
        annotation_count, synced_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(link_id, entry_id) DO UPDATE SET
       copy_id = excluded.copy_id, title = excluded.title, author = excluded.author,
       cover_url = excluded.cover_url, status = excluded.status,
       current_page = excluded.current_page, total_pages = excluded.total_pages,
       unit = excluded.unit, revision = excluded.revision,
       remote_updated_at = excluded.remote_updated_at, due_date = excluded.due_date,
       rating = excluded.rating, started_date = excluded.started_date,
       sessions_json = excluded.sessions_json, annotation_count = excluded.annotation_count,
       synced_at = excluded.synced_at`,
    linkId, entry.entryId, entry.copyId, entry.title, entry.author, entry.coverUrl,
    entry.status, entry.currentPage, entry.totalPages, entry.unit, entry.revision,
    entry.updatedAt, entry.dueDate, entry.rating, entry.startedDate,
    JSON.stringify(entry.sessions), entry.annotationCount, nowIso(),
  );
}

/** Rating and earlier-session fields are dropped without the ratings grant. */
function applyRemoteEntry(link: ReaderLinkRow, entry: ReadingEntry): void {
  applyEntry(link.id, linkGrants(link).ratings ? entry : { ...entry, rating: 0, sessions: [] });
}

function clearReadingReminders(linkId: string): void {
  run('DELETE FROM notifications WHERE dedupe_key LIKE ?', `reading:${linkId}:%`);
}


/** Due notices belong to the linked reader only and update with the loan. */
function syncReadingReminders(link: ReaderLinkRow, loans: ReadingLoan[]): void {
  const tz = get<{ timezone: string }>('SELECT timezone FROM household WHERE id = ?', link.household_id)?.timezone ?? 'UTC';
  const today = localDate(nowIso(), tz);
  const active = new Set<string>();
  for (const loan of loans) {
    if (loan.returnedDate || !loan.dueDate) continue;
    const days = diffDays(today, loan.dueDate);
    if (days > 3) continue;
    const bucket = days < 0 ? 'overdue' : days === 0 ? 'today' : String(days);
    const dedupeKey = `reading:${link.id}:${loan.loanId}:${loan.dueDate}:${bucket}`;
    active.add(dedupeKey);
    createNotification({
      householdId: link.household_id,
      profileId: link.profile_id,
      kind: 'reading_due',
      title: `${loan.title || 'Library book'} is ${days < 0 ? 'overdue' : days === 0 ? 'due today' : days === 1 ? 'due tomorrow' : `due in ${days} days`}`,
      body: `Carribrary loan · due ${loan.dueDate}${loan.renewalCount ? ` · renewed ${loan.renewalCount} time${loan.renewalCount === 1 ? '' : 's'}` : ''}`,
      link: '/reading',
      dedupeKey,
    });
  }
  const existing = all<{ id: string; dedupe_key: string }>(
    "SELECT id, dedupe_key FROM notifications WHERE kind = 'reading_due' AND dedupe_key LIKE ?",
    `reading:${link.id}:%`,
  );
  for (const row of existing) {
    if (!active.has(row.dedupe_key)) run('DELETE FROM notifications WHERE id = ?', row.id);
  }
}

/**
 * Copies only the data the reader granted. A progress-only link stores titles
 * and pages; ratings, the yearly goal, loans and holds stay in Carribrary and
 * are never copied into FCC, so a loan permission can never ride on the
 * progress grant.
 */
function applySnapshot(link: ReaderLinkRow, snapshot: ReadingSnapshot): void {
  const grants = linkGrants(link);
  tx(() => {
    run('DELETE FROM reading_cache WHERE link_id = ?', link.id);
    for (const entry of snapshot.entries) {
      applyEntry(link.id, grants.ratings ? entry : { ...entry, rating: 0, sessions: [] });
    }
    run('DELETE FROM reading_loans WHERE link_id = ?', link.id);
    if (grants.loans) {
      for (const loan of snapshot.loans) {
        run(
          `INSERT OR REPLACE INTO reading_loans
             (link_id, loan_id, copy_id, title, author, cover_url, checkout_date, due_date,
              returned_date, overdue, renewal_count, synced_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          link.id, loan.loanId, loan.copyId, loan.title, loan.author, loan.coverUrl,
          loan.checkoutDate, loan.dueDate, loan.returnedDate, loan.overdue ? 1 : 0,
          loan.renewalCount, nowIso(),
        );
      }
    }
    run('DELETE FROM reading_holds WHERE link_id = ?', link.id);
    if (grants.holds) {
      for (const hold of snapshot.holds) {
        run(
          `INSERT OR REPLACE INTO reading_holds
             (link_id, hold_id, request_id, copy_id, title, author, stage, status, created_at, synced_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          link.id, hold.holdId, hold.requestId, hold.copyId, hold.title, hold.author,
          hold.stage, hold.status, hold.createdAt, nowIso(),
        );
      }
    }
    run(
      'UPDATE reader_links SET goal_year = ?, annual_goal = ?, completed_this_year = ? WHERE id = ?',
      grants.goal ? snapshot.year : null,
      grants.goal ? snapshot.annualGoal : 0,
      grants.goal ? snapshot.completedThisYear : 0,
      link.id,
    );
  });
}

function authorized(link: ReaderLinkRow, config: AppConfig) {
  return { authorization: `Bearer ${linkCredential(link, config)}` };
}

async function remoteState(link: ReaderLinkRow, config: AppConfig): Promise<
  { kind: 'ok'; snapshot: ReadingSnapshot } | { kind: 'unauthorized' } | { kind: 'credential_lost' } | { kind: 'unreachable'; message: string }
> {
  let headers: Record<string, string>;
  try {
    headers = authorized(link, config);
  } catch {
    return { kind: 'credential_lost' };
  }
  let result: RemoteResult;
  try {
    result = await callJson(`${link.server_url}/reader-link/state`, { headers });
  } catch {
    return { kind: 'unreachable', message: 'Carribrary is unreachable. This link keeps its last verified reading until the cache policy ends.' };
  }
  if (result.status === 401 || result.status === 403) return { kind: 'unauthorized' };
  if (result.status !== 200 || !result.body || typeof result.body !== 'object') {
    return { kind: 'unreachable', message: 'Carribrary did not return reading data. Cached reading is hidden when verification cannot finish.' };
  }
  const snapshot = asSnapshot(result.body as Record<string, unknown>);
  if (!snapshot) {
    return { kind: 'unreachable', message: 'Carribrary returned an unexpected reading list. Cached reading was not changed.' };
  }
  return { kind: 'ok', snapshot };
}

async function remoteProgress(
  link: ReaderLinkRow,
  config: AppConfig,
  write: { entryId: string; copyId: string; currentPage: number; totalPages: number; expectedRevision: number; requestId: string },
): Promise<
  | { kind: 'ok'; entry: ReadingEntry }
  | { kind: 'conflict'; entry: ReadingEntry | null; message: string }
  | { kind: 'unauthorized' }
  | { kind: 'credential_lost' }
  | { kind: 'unreachable'; message: string }
  | { kind: 'rejected'; message: string }
> {
  let headers: Record<string, string>;
  try {
    headers = authorized(link, config);
  } catch {
    return { kind: 'credential_lost' };
  }
  let result: RemoteResult;
  try {
    result = await callJson(`${link.server_url}/reader-link/progress`, {
      method: 'POST',
      headers,
      body: JSON.stringify(write),
    });
  } catch {
    return { kind: 'unreachable', message: 'Carribrary is offline. This change is waiting to send.' };
  }
  if (result.status === 401 || result.status === 403) return { kind: 'unauthorized' };
  if (result.status === 409) {
    const body = result.body as Record<string, unknown> | null;
    return {
      kind: 'conflict',
      entry: asEntry(body?.current),
      message: 'Carribrary has newer progress. Review the new page before saving.',
    };
  }
  if (result.status === 400 || result.status === 404) {
    return { kind: 'rejected', message: 'Carribrary rejected this page update. Refresh the book and try again.' };
  }
  if (result.status !== 200) {
    return { kind: 'unreachable', message: 'Carribrary did not confirm the change. It stays queued.' };
  }
  const entry = asEntry(result.body);
  if (!entry) return { kind: 'rejected', message: 'Carribrary did not return the saved book. Refresh before trying again.' };
  return { kind: 'ok', entry };
}

async function flushOutbox(link: ReaderLinkRow, config: AppConfig): Promise<ReaderLinkRow> {
  const rows = all<{
    entry_id: string; copy_id: string; current_page: number; total_pages: number;
    expected_revision: number; request_id: string;
  }>(
    `SELECT entry_id, copy_id, current_page, total_pages, expected_revision, request_id
       FROM reading_outbox WHERE link_id = ? AND state = 'pending' ORDER BY updated_at`,
    link.id,
  );
  let current = link;
  for (const row of rows) {
    const result = await remoteProgress(current, config, {
      entryId: row.entry_id,
      copyId: row.copy_id,
      currentPage: row.current_page,
      totalPages: row.total_pages,
      expectedRevision: row.expected_revision,
      requestId: row.request_id,
    });
    if (result.kind === 'unauthorized' || result.kind === 'credential_lost') {
      loseAuthorization(current);
      return { ...current, status: 'authorization_lost', credential: '' };
    }
    if (result.kind === 'ok') {
      applyRemoteEntry(current, result.entry);
      run(
        'INSERT OR REPLACE INTO reading_receipts (link_id, request_id, result, created_at) VALUES (?, ?, ?, ?)',
        current.id, row.request_id, JSON.stringify({ entry: result.entry }), nowIso(),
      );
      run('DELETE FROM reading_outbox WHERE link_id = ? AND entry_id = ?', current.id, row.entry_id);
      run('UPDATE reader_links SET last_verified_at = ?, last_sync_at = ?, last_error = NULL, updated_at = ? WHERE id = ?',
        nowIso(), nowIso(), nowIso(), current.id);
      current = { ...current, last_verified_at: nowIso(), last_sync_at: nowIso(), last_error: null };
      continue;
    }
    if (result.kind === 'conflict') {
      const fresh = await remoteState(current, config);
      if (fresh.kind === 'ok') applySnapshot(current, fresh.snapshot);
      else if (result.entry) applyRemoteEntry(current, result.entry);
      run(
        `UPDATE reading_outbox SET state = 'failed', error = ?, updated_at = ? WHERE link_id = ? AND entry_id = ?`,
        result.message, nowIso(), current.id, row.entry_id,
      );
      continue;
    }
    if (result.kind === 'rejected') {
      run(
        `UPDATE reading_outbox SET state = 'failed', error = ?, updated_at = ? WHERE link_id = ? AND entry_id = ?`,
        result.message, nowIso(), current.id, row.entry_id,
      );
      continue;
    }
    // Network or server failure: leave the row pending. The next explicit sync
    // retries it with the same request ID.
    break;
  }
  return current;
}

export async function syncReaderLink(profileId: string, config: AppConfig, flush = true) {
  let link = readLink(profileId);
  if (!link) return minimal(undefined, 'unlinked', 'No Carribrary account is linked to this profile.');
  if (link.status !== 'active') {
    return minimal(
      link,
      link.status,
      link.status === 'authorization_lost'
        ? 'Carribrary no longer accepts this link. Connect it again to see current reading.'
        : 'This profile is not linked to Carribrary. Its local reading copy was removed.',
    );
  }
  if (flush) link = await flushOutbox(link, config);
  if (link.status !== 'active') {
    return minimal(link, 'authorization_lost', 'Carribrary no longer accepts this link. Connect it again to see current reading.');
  }
  const remote = await remoteState(link, config);
  if (remote.kind === 'unauthorized' || remote.kind === 'credential_lost') {
    loseAuthorization(link);
    return minimal({ ...link, credential: '', status: 'authorization_lost' }, 'authorization_lost',
      'Carribrary authorization ended. Cached reading and pending edits were removed; connect again to continue.');
  }
  if (remote.kind === 'unreachable') {
    const verifiedAt = link.last_verified_at ? Date.parse(link.last_verified_at) : 0;
    const fresh = verifiedAt > 0 && Date.now() - verifiedAt <= CACHE_POLICY_MS;
    const current = markUnreachable(link, remote.message);
    if (fresh) return localStatus(current, { stale: true, message: remote.message });
    run('DELETE FROM reading_cache WHERE link_id = ?', current.id);
    // A due reminder names a book. Do not keep it after the title is hidden.
    clearReadingReminders(current.id);
    return localStatus(current, {
      stale: true,
      cacheExpired: true,
      message: 'Carribrary could not confirm this link within the 15-minute cache policy. Cached titles and due dates are hidden.',
    });
  }
  // A sync can overlap a disconnect. Do not write a late snapshot into a link
  // that is no longer active.
  if (readLink(link.profile_id)?.status !== 'active') {
    return minimal(link, 'disconnected', 'This profile is not linked to Carribrary. Its local reading copy was removed.');
  }
  applySnapshot(link, remote.snapshot);
  const grants = linkGrants(link);
  if (grants.loans) syncReadingReminders(link, remote.snapshot.loans);
  else clearReadingReminders(link.id);
  const updated = nowIso();
  run(
    `UPDATE reader_links SET last_verified_at = ?, last_sync_at = ?, last_error = NULL, updated_at = ? WHERE id = ?`,
    updated, updated, updated, link.id,
  );
  return localStatus(readLink(link.profile_id) ?? {
    ...link, last_verified_at: updated, last_sync_at: updated, last_error: null,
    goal_year: remote.snapshot.year,
    annual_goal: remote.snapshot.annualGoal,
    completed_this_year: remote.snapshot.completedThisYear,
  });
}

export async function previewReaderLink(
  ctx: { profileId: string; householdId: string; profileName: string },
  input: { serverUrl: string; code: string },
  config: AppConfig,
) {
  const origin = normalizeReaderOrigin(input.serverUrl);
  const code = input.code.trim();
  if (!/^[A-Za-z0-9 -]{6,20}$/.test(code)) throw ApiError.badRequest('Enter the 8-character code from Carribrary.');
  const claimed = await claimReaderLink(origin, code, 'Family Command Center');
  const id = newId('rlp');
  const now = nowIso();
  const expires = new Date(Date.now() + 10 * 60_000).toISOString();
  tx(() => {
    run('DELETE FROM reader_link_previews WHERE expires_at < ?', now);
    run(
      `INSERT INTO reader_link_previews
         (id, household_id, profile_id, server_url, library_name, remote_reader_id, remote_reader_name, credential, scopes, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, ctx.householdId, ctx.profileId, claimed.serverUrl, claimed.libraryName,
      claimed.readerId, claimed.readerName, encryptCredentials({ token: claimed.token }, config),
      JSON.stringify(claimed.scopes), now, expires,
    );
  });
  const grants = readerGrants(claimed.scopes);
  return {
    previewId: id,
    expiresAt: expires,
    serverUrl: claimed.serverUrl,
    libraryName: claimed.libraryName,
    reader: { id: claimed.readerId, name: claimed.readerName },
    profile: { id: ctx.profileId, name: ctx.profileName },
    grants,
    progressConsent: grants.progress,
    // The reader allows or withdraws progress in Carribrary's own account
    // page. FCC only opens it and never asks for the private-list passphrase.
    openInCarribrary: `${claimed.serverUrl}/account`,
  };
}

export async function confirmReaderLink(
  ctx: { profileId: string; householdId: string },
  previewId: string,
  config: AppConfig,
) {
  const preview = get<{
    id: string; household_id: string; profile_id: string; server_url: string; library_name: string;
    remote_reader_id: string; remote_reader_name: string; credential: string; expires_at: string;
    scopes: string;
  }>('SELECT * FROM reader_link_previews WHERE id = ?', previewId);
  if (!preview || preview.profile_id !== ctx.profileId || preview.household_id !== ctx.householdId) {
    throw ApiError.notFound('That connection preview is no longer available. Start again.');
  }
  if (preview.expires_at < nowIso()) {
    run('DELETE FROM reader_link_previews WHERE id = ?', preview.id);
    throw ApiError.badRequest('That connection preview expired. Make a new code in Carribrary and try again.');
  }
  const existing = readLink(ctx.profileId);
  if (existing?.status === 'active') {
    throw ApiError.conflict('This profile already has a Carribrary link. Disconnect it before connecting another.');
  }
  // A pairing code alone shares nothing. Carribrary must report the reader's
  // own progress grant, made in its Connected reading card, before FCC saves a
  // link or asks for a single reading record.
  let scopes: string[] = [];
  try {
    scopes = parseScopes(JSON.parse(preview.scopes || '[]'));
  } catch {
    scopes = [];
  }
  if (!readerGrants(scopes).progress) {
    run('DELETE FROM reader_link_previews WHERE id = ?', preview.id);
    throw new ApiError(
      409,
      'reading_consent_required',
      'Carribrary has not allowed reading progress for this reader, so nothing was linked or copied. In Carribrary open Account → Connected reading, allow progress sharing, then make a new code.',
    );
  }
  const id = newId('rdl');
  const now = nowIso();
  tx(() => {
    run('DELETE FROM reader_links WHERE profile_id = ?', ctx.profileId);
    run(
      `INSERT INTO reader_links
         (id, household_id, profile_id, server_url, library_name, remote_reader_id, remote_reader_name,
          credential, scopes, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      id, ctx.householdId, ctx.profileId, preview.server_url, preview.library_name,
      preview.remote_reader_id, preview.remote_reader_name, preview.credential,
      JSON.stringify(scopes), now, now,
    );
    run('DELETE FROM reader_link_previews WHERE profile_id = ?', ctx.profileId);
  });
  return syncReaderLink(ctx.profileId, config);
}

export async function disconnectReaderLink(profileId: string, config: AppConfig) {
  const link = readLink(profileId);
  if (!link) return { linked: false, status: 'unlinked', lastSyncAt: null, message: 'No Carribrary account is linked.' };
  let revokedRemotely = false;
  if (link.status === 'active') {
    try {
      const result = await callJson(`${link.server_url}/reader-link/revoke`, {
        method: 'POST',
        headers: authorized(link, config),
        body: '{}',
      });
      // 401 means Carribrary already no longer accepts it, which is still revoked.
      revokedRemotely = result.status === 200 || result.status === 401;
    } catch {
      // The local credential is removed either way. The UI does not claim a
      // remote revoke when Carribrary could not be reached.
    }
  }
  const now = nowIso();
  tx(() => {
    run(
      `UPDATE reader_links SET status = 'disconnected', credential = '', revoked_at = ?, updated_at = ?,
              last_error = NULL WHERE id = ?`,
      now, now, link.id,
    );
    run('DELETE FROM reading_cache WHERE link_id = ?', link.id);
    run('DELETE FROM reading_loans WHERE link_id = ?', link.id);
    run('DELETE FROM reading_holds WHERE link_id = ?', link.id);
    run('DELETE FROM reading_outbox WHERE link_id = ?', link.id);
    run('DELETE FROM reading_receipts WHERE link_id = ?', link.id);
    run('DELETE FROM reader_link_previews WHERE profile_id = ?', profileId);
  });
  clearReadingReminders(link.id);
  // Carribrary keeps its own records. Disconnecting FCC never deletes them.
  return {
    linked: false,
    status: 'disconnected',
    serverUrl: link.server_url,
    lastSyncAt: link.last_sync_at,
    revokedRemotely,
    message: revokedRemotely
      ? 'Disconnected here and revoked in Carribrary. Queued page edits were dropped. Reading records were not deleted.'
      : 'Disconnected here and local credentials were cleared. Queued page edits were dropped and Carribrary records were not changed. If Carribrary was offline, revoke the app there too.',
  };
}

export async function updateReadingProgress(
  profileId: string,
  input: { entryId: string; currentPage: number; totalPages?: number; requestId?: string },
  config: AppConfig,
) {
  const link = readLink(profileId);
  if (!link || link.status !== 'active') {
    throw new ApiError(409, 'reading_not_linked', 'Connect Carribrary before changing progress.');
  }
  const requestId = input.requestId?.trim() || randomUUID();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(requestId)) throw ApiError.badRequest('The change needs a valid request ID.');
  // Check the receipt before the cached entry. The first save for a loan-only
  // title replaces the temporary ID with the real Carribrary entry ID, so a
  // retry can still name the old ID.
  const replay = get<{ result: string }>(
    'SELECT result FROM reading_receipts WHERE link_id = ? AND request_id = ?', link.id, requestId,
  );
  if (replay) {
    try {
      const saved = JSON.parse(replay.result) as { entry?: unknown };
      const savedEntry = asEntry(saved.entry);
      if (savedEntry) return { committed: true, replayed: true, entry: savedEntry, status: localStatus(link) };
    } catch {
      /* a corrupt local receipt falls through to a new attempt */
    }
  }
  const entry = get<EntryRow>('SELECT * FROM reading_cache WHERE link_id = ? AND entry_id = ?', link.id, input.entryId);
  if (!entry) throw ApiError.notFound('That book is not in the current reading list. Refresh first.');
  const totalPages = input.totalPages ?? entry.total_pages;
  if (!Number.isInteger(input.currentPage) || input.currentPage < 0 ||
      !Number.isInteger(totalPages) || totalPages < 0 || totalPages > 100000 ||
      input.currentPage > 100000 || (totalPages > 0 && input.currentPage > totalPages)) {
    throw ApiError.badRequest('Enter a whole page from 0 to the total pages.');
  }
  const expectedRevision = entry.revision;
  const now = nowIso();
  run(
    `INSERT INTO reading_outbox
       (link_id, entry_id, copy_id, current_page, total_pages, expected_revision, request_id, state, error, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, ?)
     ON CONFLICT(link_id, entry_id) DO UPDATE SET
       copy_id = excluded.copy_id, current_page = excluded.current_page,
       total_pages = excluded.total_pages, expected_revision = excluded.expected_revision,
       request_id = excluded.request_id, state = 'pending', error = NULL, updated_at = excluded.updated_at`,
    link.id, entry.entry_id, entry.copy_id, input.currentPage, totalPages, expectedRevision, requestId, now, now,
  );
  const result = await remoteProgress(link, config, {
    entryId: entry.entry_id,
    copyId: entry.copy_id,
    currentPage: input.currentPage,
    totalPages,
    expectedRevision,
    requestId,
  });
  if (result.kind === 'ok') {
    tx(() => {
      applyRemoteEntry(link, result.entry);
      run('DELETE FROM reading_outbox WHERE link_id = ? AND entry_id = ?', link.id, entry.entry_id);
      run(
        'INSERT OR REPLACE INTO reading_receipts (link_id, request_id, result, created_at) VALUES (?, ?, ?, ?)',
        link.id, requestId, JSON.stringify({ entry: result.entry }), nowIso(),
      );
      run('UPDATE reader_links SET last_verified_at = ?, last_sync_at = ?, last_error = NULL, updated_at = ? WHERE id = ?',
        nowIso(), nowIso(), nowIso(), link.id);
    });
    return { committed: true, entry: result.entry, status: localStatus({ ...link, last_verified_at: nowIso(), last_sync_at: nowIso() }) };
  }
  if (result.kind === 'conflict') {
    const fresh = await remoteState(link, config);
    if (fresh.kind === 'ok') applySnapshot(link, fresh.snapshot);
    else if (result.entry) applyRemoteEntry(link, result.entry);
    run(
      `UPDATE reading_outbox SET state = 'failed', error = ?, updated_at = ? WHERE link_id = ? AND entry_id = ?`,
      result.message, nowIso(), link.id, entry.entry_id,
    );
    throw ApiError.conflict(result.message, localStatus(link));
  }
  if (result.kind === 'unauthorized' || result.kind === 'credential_lost') {
    loseAuthorization(link);
    throw new ApiError(409, 'reading_authorization_lost',
      'Carribrary authorization ended. Cached reading and pending edits were removed; connect again to continue.');
  }
  if (result.kind === 'rejected') {
    run(
      `UPDATE reading_outbox SET state = 'failed', error = ?, updated_at = ? WHERE link_id = ? AND entry_id = ?`,
      result.message, nowIso(), link.id, entry.entry_id,
    );
    throw ApiError.badRequest(result.message);
  }
  run('UPDATE reading_outbox SET error = ?, updated_at = ? WHERE link_id = ? AND entry_id = ?',
    'Waiting for Carribrary to return.', nowIso(), link.id, entry.entry_id);
  return { committed: false, pending: true, status: localStatus(markUnreachable(link, result.message)) };
}
