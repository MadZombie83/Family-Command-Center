import { createHash } from 'node:crypto';
import { all, get, run } from '../db.js';
import { ApiError } from '../lib/http.js';
import { newId, newToken } from '../lib/ids.js';
import { localDate, nowIso } from '../lib/time.js';
import type { EventInvite, InviteView, RsvpStatus } from '../../shared/types.js';
import { getEvent } from './events.js';
import { expandEvent } from './recurrence.js';
import { requireHouseholdRow, getHouseholdRow } from './household.js';
import { getProfileRow } from './profiles.js';

/**
 * Invitations for people outside the household.
 *
 * A link carries a random token and grants sight of one event — no account, no
 * session and no other permission. The token is stored hashed, expires after 30
 * days, and can be revoked by anyone who may invite guests.
 */

const INVITE_DAYS = 30;

interface InviteRow {
  id: string;
  event_id: string;
  occurrence_date: string | null;
  token_hash: string;
  guest_name: string | null;
  rsvp: RsvpStatus;
  note: string | null;
  created_by: string;
  created_at: string;
  responded_at: string | null;
  expires_at: string;
  last_viewed_at: string | null;
  revoked: number;
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

function toInvite(row: InviteRow): EventInvite {
  return {
    id: row.id,
    eventId: row.event_id,
    occurrenceDate: row.occurrence_date,
    guestName: row.guest_name,
    rsvp: row.rsvp,
    note: row.note,
    createdAt: row.created_at,
    respondedAt: row.responded_at,
    expiresAt: row.expires_at,
    lastViewedAt: row.last_viewed_at,
  };
}

export function createInvite(input: {
  eventId: string;
  occurrenceDate?: string | null;
  guestName?: string | null;
  createdBy: string;
}): { invite: EventInvite; token: string; path: string } {
  const token = newToken();
  const now = nowIso();
  const expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000).toISOString();
  const id = newId('inv');
  run(
    `INSERT INTO event_invites (id, event_id, occurrence_date, token_hash, guest_name, rsvp, created_by, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    id,
    input.eventId,
    input.occurrenceDate ?? null,
    hashToken(token),
    input.guestName?.trim() ? input.guestName.trim().slice(0, 80) : null,
    input.createdBy,
    now,
    expiresAt,
  );
  const row = get<InviteRow>('SELECT * FROM event_invites WHERE id = ?', id)!;
  return { invite: toInvite(row), token, path: `/invite/${token}` };
}

export function listInvites(eventId: string): EventInvite[] {
  return all<InviteRow>('SELECT * FROM event_invites WHERE event_id = ? AND revoked = 0 ORDER BY created_at DESC', eventId).map(
    toInvite,
  );
}

export function inviteCountsByEvent(eventIds: string[]): Map<string, { total: number; accepted: number }> {
  const map = new Map<string, { total: number; accepted: number }>();
  if (eventIds.length === 0) return map;
  const placeholders = eventIds.map(() => '?').join(',');
  const rows = all<{ event_id: string; total: number; accepted: number }>(
    `SELECT event_id, COUNT(*) AS total, SUM(CASE WHEN rsvp = 'accepted' THEN 1 ELSE 0 END) AS accepted
       FROM event_invites
      WHERE revoked = 0 AND event_id IN (${placeholders})
      GROUP BY event_id`,
    ...eventIds,
  );
  for (const row of rows) map.set(row.event_id, { total: row.total, accepted: Number(row.accepted) });
  return map;
}

export function revokeInvite(id: string, householdId: string): void {
  const row = get<{ id: string }>(
    `SELECT i.id FROM event_invites i
       JOIN events e ON e.id = i.event_id
      WHERE i.id = ? AND e.household_id = ?`,
    id,
    householdId,
  );
  if (!row) throw ApiError.notFound('That invitation no longer exists');
  run('UPDATE event_invites SET revoked = 1 WHERE id = ?', id);
}

function requireInvite(token: string): InviteRow {
  if (!token || token.length < 16 || token.length > 120) throw ApiError.notFound('This invitation link is not valid');
  const row = get<InviteRow>('SELECT * FROM event_invites WHERE token_hash = ?', hashToken(token));
  if (!row || row.revoked === 1) throw ApiError.notFound('This invitation is no longer available');
  if (row.expires_at < nowIso()) throw new ApiError(410, 'invite_expired', 'This invitation has expired');
  return row;
}

/** Everything the guest page may know, and nothing else. */
export function guestView(token: string, tz: string): InviteView {
  if (!getHouseholdRow()) throw new ApiError(409, 'setup_required', 'This household is not set up yet');
  const row = requireInvite(token);
  const event = getEvent(row.event_id);
  if (!event) throw ApiError.notFound('This invitation is no longer available');

  const date = row.occurrence_date ?? localDate(event.startsAt, tz);
  const occurrence = event.recurrence
    ? expandEvent(event, { tz, windowStart: date, windowEnd: date })[0] ?? null
    : null;
  const host = getProfileRow(row.created_by);
  const household = requireHouseholdRow();

  run('UPDATE event_invites SET last_viewed_at = ? WHERE id = ?', nowIso(), row.id);

  return {
    invite: {
      guestName: row.guest_name,
      rsvp: row.rsvp,
      note: row.note,
      respondedAt: row.responded_at,
    },
    event: {
      title: event.title,
      startsAt: occurrence?.startsAt ?? event.startsAt,
      endsAt: occurrence?.endsAt ?? event.endsAt,
      allDay: occurrence?.allDay ?? event.allDay,
      location: event.location,
      description: event.description,
      category: event.category,
      recurring: Boolean(event.recurrence),
      hostName: host?.display_name ?? household.name,
    },
    household: { name: household.name },
    timezone: tz,
    expiresAt: row.expires_at,
  };
}

export function respondToInvite(
  token: string,
  tz: string,
  response: { rsvp: Exclude<RsvpStatus, 'pending'>; note?: string },
): InviteView {
  const row = requireInvite(token);
  run(
    'UPDATE event_invites SET rsvp = ?, note = ?, responded_at = ? WHERE id = ?',
    response.rsvp,
    response.note?.trim() ? response.note.trim().slice(0, 300) : null,
    nowIso(),
    row.id,
  );
  return guestView(token, tz);
}

/** Housekeeping: drop dead links so the table cannot grow without bound. */
export function pruneInvites(): void {
  run('DELETE FROM event_invites WHERE expires_at < ?', new Date(Date.now() - 30 * 86_400_000).toISOString());
}
