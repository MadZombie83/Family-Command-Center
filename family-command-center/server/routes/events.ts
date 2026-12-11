import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { all, get, run } from '../db.js';
import { ApiError } from '../lib/http.js';
import { newId } from '../lib/ids.js';
import {
  addDays,
  dateTimeToUtc,
  isDateString,
  isTimeString,
  localDate,
  nowIso,
} from '../lib/time.js';
import { assertSameOrigin, requireAuth, requirePermission } from '../auth/guards.js';
import { commit } from '../http/helpers.js';
import {
  getEvent,
  loadEvents,
  occurrencesBetween,
  setParticipants,
  upsertException,
} from '../services/events.js';
import { expandEvent } from '../services/recurrence.js';
import { importedOccurrences, listFeeds } from '../services/calendar-feeds.js';
import {
  createEventOnCalendar,
  deleteLinkedEvent,
  importedConnectionOccurrences,
  listConnections,
  updateEventOnCalendar,
} from '../services/calendar-connections.js';
import type { EventOccurrence, FamilyEvent, RecurrenceRule } from '../../shared/types.js';

const recurrenceSchema = z.object({
  freq: z.enum(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']),
  interval: z.number().int().min(1).max(52).default(1),
  byweekday: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  until: z.string().nullable().optional(),
  count: z.number().int().min(1).max(500).nullable().optional(),
});

const inviteeSchema = z.object({
  email: z.string().email(),
  name: z.string().max(80).optional(),
  rsvp: z.enum(['pending', 'accepted', 'declined', 'tentative']).default('pending'),
});

const eventInputSchema = z.object({
  title: z.string().trim().min(1).max(140),
  description: z.string().max(4000).nullable().optional(),
  location: z.string().max(200).nullable().optional(),
  date: z.string().refine(isDateString, 'Use YYYY-MM-DD'),
  startTime: z.string().refine(isTimeString, 'Use HH:mm').optional(),
  endTime: z.string().refine(isTimeString, 'Use HH:mm').optional(),
  endDate: z.string().refine(isDateString).optional(),
  allDay: z.boolean().optional(),
  category: z.string().min(1).max(40).default('family'),
  participantIds: z.array(z.string()).max(40).optional(),
  recurrence: recurrenceSchema.nullable().optional(),
  invitees: z.array(inviteeSchema).max(40).optional(),
  reminders: z.array(z.number().int().min(0).max(20160)).max(4).optional(),
  /** Optional write-capable calendar destination. */
  connectionId: z.string().optional(),
});

function conflictsFor(occurrence: EventOccurrence, tz: string, ignoreId?: string): EventOccurrence[] {
  if (occurrence.allDay) return [];
  const date = occurrence.occurrenceDate;
  const pool = occurrencesBetween(addDays(date, -1), addDays(date, 1), tz, {
    profileId: undefined,
  }).filter((o) => o.id !== ignoreId && o.occurrenceId !== occurrence.occurrenceId && !o.allDay);
  return pool.filter((other) => {
    const aStart = Date.parse(occurrence.startsAt);
    const aEnd = Date.parse(occurrence.endsAt);
    const bStart = Date.parse(other.startsAt);
    const bEnd = Date.parse(other.endsAt);
    return aStart < bEnd && bStart < aEnd;
  });
}

export default async function eventRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  app.get('/api/events', async (request) => {
    const ctx = requireAuth(request);
    const query = z
      .object({
        from: z.string().optional(),
        to: z.string().optional(),
        profileId: z.string().optional(),
        category: z.string().optional(),
      })
      .parse(request.query);
    const tz = ctx.household.timezone;
    const today = localDate(nowIso(), tz);
    const from = query.from ?? addDays(today, -7);
    const to = query.to ?? addDays(today, 30);
    if (!isDateString(from) || !isDateString(to)) throw ApiError.badRequest('Invalid date range');
    const occurrences = occurrencesBetween(from, to, tz, {
      profileId: query.profileId,
      category: query.category,
    });
    return {
      from,
      to,
      timezone: tz,
      occurrences,
      categories: ctx.household.settings.eventCategories,
      // Read-only calendars the household subscribes to, cached on this server.
      imported: [...importedOccurrences(from, to, tz), ...importedConnectionOccurrences(from, to, tz)],
      feeds: listFeeds()
        .filter((feed) => feed.enabled)
        .map((feed) => ({ id: feed.id, name: feed.name, color: feed.color }))
        .concat(
          listConnections()
            .filter((connection) => connection.enabled)
            .map((connection) => ({
              id: connection.id,
              name: connection.name,
              color: connection.color,
            })),
        ),
      connections: listConnections().filter((connection) => connection.enabled),
    };
  });

  app.get('/api/events/:id', async (request) => {
    requireAuth(request);
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const event = getEvent(id);
    if (!event) throw ApiError.notFound('That event no longer exists');
    return { event };
  });

  app.post('/api/events', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'create_events');
    const input = eventInputSchema.parse(request.body);
    if (input.invitees?.length) requirePermission(ctx, 'invite_guests');
    const tz = ctx.household.timezone;
    const allDay = input.allDay ?? false;
    const startTime = input.startTime ?? '09:00';
    const endTime = input.endTime ?? (allDay ? '23:59' : '10:00');
    const startsAt = dateTimeToUtc(input.date, allDay ? '00:00' : startTime, tz);
    const endsAt = dateTimeToUtc(input.endDate ?? input.date, allDay ? '23:59' : endTime, tz);
    if (Date.parse(endsAt) < Date.parse(startsAt)) throw ApiError.badRequest('The event ends before it starts');

    const validProfiles = new Set(all<{ id: string }>('SELECT id FROM profiles WHERE active = 1').map((r) => r.id));
    const participants = (input.participantIds ?? []).filter((id) => validProfiles.has(id));

    const id = newId('evt');
    const now = nowIso();
    run(
      `INSERT INTO events (id, household_id, title, description, location, starts_at, ends_at, all_day, category,
         created_by, recurrence, series_id, status, invitees, reminders, trip_id, created_at, updated_at, version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, NULL, ?, ?, 1)`,
      id,
      ctx.household.id,
      input.title,
      input.description ?? null,
      input.location ?? null,
      startsAt,
      endsAt,
      allDay ? 1 : 0,
      input.category,
      ctx.profile.id,
      input.recurrence ? JSON.stringify(input.recurrence) : null,
      id,
      JSON.stringify(input.invitees ?? []),
      JSON.stringify(input.reminders ?? [60]),
      now,
      now,
    );
    setParticipants(id, participants.length ? participants : [ctx.profile.id]);
    const event = getEvent(id)!;
    if (input.connectionId) {
      try {
        await createEventOnCalendar(input.connectionId, event, tz, config);
      } catch (err) {
        // A write-capable calendar is the destination; do not leave behind a
        // local event that the family thinks exists upstream.
        run('DELETE FROM events WHERE id = ?', id);
        throw ApiError.badRequest((err as Error).message || 'The event could not be added to that calendar');
      }
    }
    commit(['calendar', 'dashboard'], ctx.profile.id);
    reply.code(201);
    return {
      event,
      conflicts: conflictsFor({ ...event, occurrenceId: `${id}@x`, occurrenceDate: input.date, isRecurring: false }, tz),
    };
  });

  app.patch('/api/events/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const scope = z
      .object({ scope: z.enum(['series', 'occurrence']).default('series'), occurrenceDate: z.string().optional() })
      .parse(request.query);
    const body = eventInputSchema.partial().extend({ version: z.number().int().optional() }).parse(request.body);
    const existing = getEvent(id);
    if (!existing) throw ApiError.notFound('That event no longer exists');
    // Children may add events but not change or delete existing ones, even ones
    // they created. Parents and administrators retain full control.
    if (ctx.profile.role === 'child' || existing.createdBy !== ctx.profile.id) {
      requirePermission(ctx, 'edit_other_events');
    }
    if (body.invitees?.length) requirePermission(ctx, 'invite_guests');

    const tz = ctx.household.timezone;
    if (scope.scope === 'occurrence') {
      if (!existing.recurrence) throw ApiError.badRequest('This event does not repeat');
      const occurrenceDate = scope.occurrenceDate;
      if (!occurrenceDate || !isDateString(occurrenceDate)) {
        throw ApiError.badRequest('occurrenceDate is required when editing a single occurrence');
      }
      if (body.version != null && body.version !== existing.version) {
        throw ApiError.conflict('This event changed on another device', existing);
      }
      const baseDate = occurrenceDate;
      const allDay = body.allDay ?? existing.allDay;
      const startTime =
        body.startTime ?? localTimeOf(existing.startsAt, tz);
      const endTime = body.endTime ?? localTimeOf(existing.endsAt, tz);
      const payload: Partial<FamilyEvent> = {
        title: body.title ?? existing.title,
        description: body.description ?? existing.description,
        location: body.location ?? existing.location,
        category: body.category ?? existing.category,
        startsAt: dateTimeToUtc(baseDate, allDay ? '00:00' : startTime, tz),
        endsAt: dateTimeToUtc(body.endDate ?? baseDate, allDay ? '23:59' : endTime, tz),
        participantIds: body.participantIds ?? existing.participantIds,
      };
      upsertException(id, occurrenceDate, 'modified', payload);
      commit(['calendar', 'dashboard'], ctx.profile.id);
      return { ok: true, scope: 'occurrence', occurrenceDate };
    }

    if (body.version != null && body.version !== existing.version) {
      throw ApiError.conflict('This event changed on another device', existing);
    }
    const date = body.date ?? localDate(existing.startsAt, tz);
    const allDay = body.allDay ?? existing.allDay;
    const startTime = body.startTime ?? localTimeOf(existing.startsAt, tz);
    const endTime = body.endTime ?? localTimeOf(existing.endsAt, tz);
    const startsAt = dateTimeToUtc(date, allDay ? '00:00' : startTime, tz);
    const endsAt = dateTimeToUtc(body.endDate ?? date, allDay ? '23:59' : endTime, tz);
    if (Date.parse(endsAt) < Date.parse(startsAt)) throw ApiError.badRequest('The event ends before it starts');
    run(
      `UPDATE events SET title = ?, description = ?, location = ?, starts_at = ?, ends_at = ?, all_day = ?, category = ?,
         recurrence = ?, invitees = ?, reminders = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
      body.title ?? existing.title,
      body.description === undefined ? existing.description : body.description,
      body.location === undefined ? existing.location : body.location,
      startsAt,
      endsAt,
      allDay ? 1 : 0,
      body.category ?? existing.category,
      body.recurrence === undefined ? (existing.recurrence ? JSON.stringify(existing.recurrence) : null) : body.recurrence ? JSON.stringify(body.recurrence) : null,
      body.invitees ? JSON.stringify(body.invitees) : JSON.stringify(existing.invitees),
      body.reminders ? JSON.stringify(body.reminders) : JSON.stringify(existing.reminders),
      nowIso(),
      id,
    );
    if (body.participantIds) setParticipants(id, body.participantIds);
    try {
      await updateEventOnCalendar(getEvent(id)!, tz, config);
    } catch (err) {
      throw ApiError.badRequest((err as Error).message || 'The external calendar could not be updated');
    }
    commit(['calendar', 'dashboard'], ctx.profile.id);
    return { event: getEvent(id) };
  });

  app.delete('/api/events/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const scope = z
      .object({ scope: z.enum(['series', 'occurrence']).default('series'), occurrenceDate: z.string().optional() })
      .parse(request.query);
    const existing = getEvent(id);
    if (!existing) throw ApiError.notFound('That event no longer exists');
    if (ctx.profile.role === 'child' || existing.createdBy !== ctx.profile.id) {
      requirePermission(ctx, 'edit_other_events');
    }
    // Remove the upstream copy first: if the provider refuses, the household
    // event stays visible instead of disappearing locally without explanation.
    // A single-occurrence cancellation is local only; deleting the whole
    // provider series here would remove every other occurrence too.
    if (scope.scope === 'series') {
      try {
        await deleteLinkedEvent(id, config);
      } catch (err) {
        throw ApiError.badRequest((err as Error).message || 'The external calendar could not be updated');
      }
    }
    if (scope.scope === 'occurrence') {
      if (!scope.occurrenceDate) throw ApiError.badRequest('occurrenceDate is required');
      upsertException(id, scope.occurrenceDate, 'cancelled');
    } else {
      run('DELETE FROM events WHERE id = ?', id);
    }
    commit(['calendar', 'dashboard'], ctx.profile.id);
    return { ok: true };
  });

  /** Day buckets for agenda views, and today's agenda for the TV. */
  app.get('/api/events/agenda', async (request) => {
    const ctx = requireAuth(request);
    const q = z.object({ date: z.string().optional() }).parse(request.query);
    const tz = ctx.household.timezone;
    const date = q.date ?? localDate(nowIso(), tz);
    const occurrences = occurrencesBetween(date, date, tz);
    return { date, occurrences };
  });
}

function localTimeOf(iso: string, tz: string): string {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  });
  return fmt.format(new Date(iso)).replace('24:', '00:');
}

export function expandForPreview(event: FamilyEvent, tz: string, from: string, to: string) {
  return expandEvent(event, { tz, windowStart: from, windowEnd: to });
}

export function upcomingCount(tz: string, from: string, to: string): number {
  return loadEvents().length + occurrencesBetween(from, to, tz).length * 0;
}
