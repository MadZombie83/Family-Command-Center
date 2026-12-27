import { all, bool, get, jsonArray, parseJson, run } from '../db.js';
import type { EventOccurrence, FamilyEvent, RecurrenceRule, RsvpStatus } from '../../shared/types.js';
import { expandEvent, type EventExceptionRow } from './recurrence.js';
import { newId } from '../lib/ids.js';
import { nowIso } from '../lib/time.js';

export interface EventRow {
  id: string;
  household_id: string;
  title: string;
  description: string | null;
  location: string | null;
  starts_at: string;
  ends_at: string;
  all_day: number;
  category: string;
  created_by: string;
  recurrence: string | null;
  series_id: string;
  status: string;
  invitees: string;
  reminders: string;
  trip_id: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

export function toEvent(row: EventRow, participantIds: string[]): FamilyEvent {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    location: row.location,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    allDay: bool(row.all_day),
    category: row.category,
    createdBy: row.created_by,
    participantIds,
    recurrence: parseJson<RecurrenceRule | null>(row.recurrence, null),
    seriesId: row.series_id,
    status: row.status as FamilyEvent['status'],
    invitees: parseJson<{ email: string; name?: string; rsvp: RsvpStatus }[]>(row.invitees, []),
    reminders: parseJson<number[]>(row.reminders, []),
    tripId: row.trip_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
  };
}

export function participantsFor(eventIds: string[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  if (eventIds.length === 0) return map;
  const placeholders = eventIds.map(() => '?').join(',');
  const rows = all<{ event_id: string; profile_id: string }>(
    `SELECT event_id, profile_id FROM event_participants WHERE event_id IN (${placeholders})`,
    ...eventIds,
  );
  for (const row of rows) {
    const list = map.get(row.event_id) ?? [];
    list.push(row.profile_id);
    map.set(row.event_id, list);
  }
  return map;
}

export function loadEvents(): FamilyEvent[] {
  const rows = all<EventRow>('SELECT * FROM events ORDER BY starts_at');
  const participants = participantsFor(rows.map((r) => r.id));
  return rows.map((row) => toEvent(row, participants.get(row.id) ?? []));
}

function eventFromRow(row: EventRow): FamilyEvent {
  const participants = participantsFor([row.id]);
  return toEvent(row, participants.get(row.id) ?? []);
}

export function getEvent(id: string): FamilyEvent | undefined {
  const row = get<EventRow>('SELECT * FROM events WHERE id = ?', id);
  return row ? eventFromRow(row) : undefined;
}

/** An event the household owns, or undefined when it belongs to another household. */
export function getEventForHousehold(id: string, householdId: string): FamilyEvent | undefined {
  const row = get<EventRow>('SELECT * FROM events WHERE id = ? AND household_id = ?', id, householdId);
  return row ? eventFromRow(row) : undefined;
}

export function occurrencesBetween(
  windowStartDate: string,
  windowEndDate: string,
  tz: string,
  filters: { profileId?: string; category?: string } = {},
): EventOccurrence[] {
  const events = loadEvents();
  const exceptions = all<EventExceptionRow & { event_id: string }>(
    'SELECT event_id, occurrence_date, action, payload FROM event_exceptions',
  );
  const byEvent = new Map<string, EventExceptionRow[]>();
  for (const ex of exceptions) {
    const list = byEvent.get(ex.event_id) ?? [];
    list.push(ex);
    byEvent.set(ex.event_id, list);
  }
  const out: EventOccurrence[] = [];
  for (const event of events) {
    if (filters.category && event.category !== filters.category) continue;
    if (filters.profileId && filters.profileId !== 'all' && !event.participantIds.includes(filters.profileId)) {
      continue;
    }
    out.push(
      ...expandEvent(event, {
        tz,
        windowStart: windowStartDate,
        windowEnd: windowEndDate,
        exceptions: byEvent.get(event.id) ?? [],
      }),
    );
  }
  out.sort((a, b) => (a.startsAt < b.startsAt ? -1 : a.startsAt > b.startsAt ? 1 : 0));
  return out;
}

export function setParticipants(eventId: string, profileIds: string[]): void {
  run('DELETE FROM event_participants WHERE event_id = ?', eventId);
  for (const profileId of new Set(profileIds)) {
    run('INSERT OR IGNORE INTO event_participants (event_id, profile_id) VALUES (?, ?)', eventId, profileId);
  }
}

export function upsertException(
  eventId: string,
  occurrenceDate: string,
  action: 'cancelled' | 'modified',
  payload?: Partial<FamilyEvent>,
): void {
  const existing = get<{ id: string }>(
    'SELECT id FROM event_exceptions WHERE event_id = ? AND occurrence_date = ?',
    eventId,
    occurrenceDate,
  );
  if (existing) {
    run(
      'UPDATE event_exceptions SET action = ?, payload = ? WHERE id = ?',
      action,
      payload ? JSON.stringify(payload) : null,
      existing.id,
    );
    return;
  }
  run(
    'INSERT INTO event_exceptions (id, event_id, occurrence_date, action, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    newId('exc'),
    eventId,
    occurrenceDate,
    action,
    payload ? JSON.stringify(payload) : null,
    nowIso(),
  );
}

export function eventParticipantIdsForProfile(profileId: string): string[] {
  return all<{ event_id: string }>(
    'SELECT event_id FROM event_participants WHERE profile_id = ?',
    profileId,
  ).map((r) => r.event_id);
}

export function countEvents(): number {
  return get<{ c: number }>('SELECT COUNT(*) AS c FROM events')?.c ?? 0;
}

export function remindersOf(event: FamilyEvent): number[] {
  return Array.isArray(event.reminders) ? event.reminders : [];
}
