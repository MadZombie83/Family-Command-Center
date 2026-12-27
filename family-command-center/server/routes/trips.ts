import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { all, get, run, tx } from '../db.js';
import { ApiError } from '../lib/http.js';
import { newId } from '../lib/ids.js';
import { addDays, dateTimeToUtc, isDateString, isTimeString, localDate, nowIso } from '../lib/time.js';
import { assertSameOrigin, financesLockedForDevice, requireAuth, requirePermission, type AuthContext } from '../auth/guards.js';
import { commit } from '../http/helpers.js';
import {
  applyTemplate,
  ensureTemplates,
  getTrip,
  listTrips,
  syncTripEvent,
  toTrip,
  tripDetail,
  type TripDetail,
  type TripRow,
} from '../services/trips.js';
import { addItem, defaultList } from '../services/groceries.js';

const tripSchema = z.object({
  title: z.string().trim().min(1).max(120),
  destination: z.string().trim().min(1).max(160),
  startDate: z.string().refine(isDateString),
  endDate: z.string().refine(isDateString),
  notes: z.string().max(4000).nullable().optional(),
  budgetCents: z.number().int().min(0).max(100_000_000).default(0),
  participantIds: z.array(z.string()).max(40).optional(),
  status: z.enum(['planning', 'confirmed', 'completed', 'cancelled']).optional(),
});

export default async function tripRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  app.get('/api/trips', async (request) => {
    const ctx = requireAuth(request);
    const canSeeMoney = tripMoneyVisible(ctx);
    const trips = listTrips().map((trip) => {
      const detail = tripDetail(trip.id);
      return {
        trip: canSeeMoney ? trip : { ...trip, budgetCents: 0 },
        days: detail?.days ?? 0,
        packed: detail?.packingStats.packed ?? 0,
        total: detail?.packingStats.total ?? 0,
        percent: detail?.packingStats.percent ?? 0,
        reservations: canSeeMoney
          ? (detail?.reservations ?? { total: 0, confirmed: 0 })
          : { total: 0, confirmed: 0 },
        plannedCents: canSeeMoney ? (detail?.budget.plannedCents ?? 0) : 0,
      };
    });
    return { trips, today: localDate(nowIso(), ctx.household.timezone) };
  });

  app.get('/api/trips/:id', async (request) => {
    const ctx = requireAuth(request);
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const detail = tripDetail(id);
    if (!detail) throw ApiError.notFound('That trip no longer exists');
    return redactTripDetail(detail, tripMoneyVisible(ctx));
  });

  app.post('/api/trips', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'create_events');
    ensureTemplates(ctx.household.id);
    const body = tripSchema.extend({ templateId: z.string().optional() }).parse(request.body);
    if (body.endDate < body.startDate) throw ApiError.badRequest('The trip ends before it starts');
    const id = newId('trp');
    const now = nowIso();
    run(
      `INSERT INTO trips (id, household_id, title, destination, start_date, end_date, notes, budget_cents,
         participant_ids, status, created_at, updated_at, version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      id,
      ctx.household.id,
      body.title,
      body.destination,
      body.startDate,
      body.endDate,
      body.notes ?? null,
      body.budgetCents,
      JSON.stringify(body.participantIds ?? [ctx.profile.id]),
      body.status ?? 'planning',
      now,
      now,
    );
    const trip = getTrip(id)!;
    syncTripEvent(trip, ctx.household.timezone);
    if (body.templateId) applyTemplate(id, body.templateId);
    commit(['trips', 'calendar', 'chores', 'dashboard'], ctx.profile.id);
    reply.code(201);
    return { trip };
  });

  app.patch('/api/trips/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'create_events');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const body = tripSchema.partial().extend({ version: z.number().int().optional() }).parse(request.body);
    const row = get<TripRow>('SELECT * FROM trips WHERE id = ?', id);
    if (!row) throw ApiError.notFound('That trip no longer exists');
    if (body.version != null && body.version !== row.version) {
      throw ApiError.conflict('This trip changed on another device', toTrip(row));
    }
    run(
      `UPDATE trips SET title = ?, destination = ?, start_date = ?, end_date = ?, notes = ?, budget_cents = ?,
         participant_ids = ?, status = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
      body.title ?? row.title,
      body.destination ?? row.destination,
      body.startDate ?? row.start_date,
      body.endDate ?? row.end_date,
      body.notes === undefined ? row.notes : body.notes,
      body.budgetCents ?? row.budget_cents,
      body.participantIds ? JSON.stringify(body.participantIds) : row.participant_ids,
      body.status ?? row.status,
      nowIso(),
      id,
    );
    syncTripEvent(getTrip(id)!, ctx.household.timezone);
    commit(['trips', 'calendar', 'dashboard'], ctx.profile.id);
    return { trip: getTrip(id) };
  });

  app.delete('/api/trips/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'create_events');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const packing = all<{ id: string; chore_assignment_id: string | null }>(
      'SELECT id, chore_assignment_id FROM trip_packing WHERE trip_id = ?', id,
    );
    tx(() => {
      for (const item of packing) removePackingChore(item.id, item.chore_assignment_id);
      run('DELETE FROM events WHERE trip_id = ?', id);
      run('DELETE FROM trips WHERE id = ?', id);
    });
    commit(['trips', 'calendar', 'chores', 'dashboard'], ctx.profile.id);
    return { ok: true };
  });

  /* ------------------------------- itinerary ------------------------------- */

  app.post('/api/trips/:id/itinerary', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'create_events');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const body = z
      .object({
        date: z.string().refine(isDateString),
        time: z.string().refine(isTimeString).nullable().optional(),
        title: z.string().trim().min(1).max(160),
        notes: z.string().max(2000).nullable().optional(),
        isReservation: z.boolean().default(false),
        confirmation: z.string().max(80).nullable().optional(),
        costCents: z.number().int().min(0).default(0),
        budgetCategory: z.string().max(40).default('Other'),
      })
      .parse(request.body);
    const itemId = newId('iti');
    run(
      `INSERT INTO trip_itinerary (id, trip_id, date, time, title, notes, is_reservation, confirmation, cost_cents, budget_category, version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      itemId,
      id,
      body.date,
      body.time ?? null,
      body.title,
      body.notes ?? null,
      body.isReservation ? 1 : 0,
      body.confirmation ?? null,
      body.costCents,
      body.budgetCategory,
    );
    commit(['trips'], ctx.profile.id);
    reply.code(201);
    return { id: itemId };
  });

  app.patch('/api/trips/itinerary/:itemId', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'create_events');
    const { itemId } = z.object({ itemId: z.string() }).parse(request.params);
    const body = z
      .object({
        date: z.string().refine(isDateString).optional(),
        time: z.string().refine(isTimeString).nullable().optional(),
        title: z.string().trim().min(1).max(160).optional(),
        notes: z.string().max(2000).nullable().optional(),
        isReservation: z.boolean().optional(),
        confirmation: z.string().max(80).nullable().optional(),
        costCents: z.number().int().min(0).optional(),
        budgetCategory: z.string().max(40).optional(),
      })
      .parse(request.body);
    const row = get<{
      id: string;
      date: string;
      time: string | null;
      title: string;
      notes: string | null;
      is_reservation: number;
      confirmation: string | null;
      cost_cents: number;
      budget_category: string;
    }>('SELECT * FROM trip_itinerary WHERE id = ?', itemId);
    if (!row) throw ApiError.notFound('That itinerary item no longer exists');
    run(
      `UPDATE trip_itinerary SET date = ?, time = ?, title = ?, notes = ?, is_reservation = ?, confirmation = ?,
         cost_cents = ?, budget_category = ?, version = version + 1 WHERE id = ?`,
      body.date ?? row.date,
      body.time === undefined ? row.time : body.time,
      body.title ?? row.title,
      body.notes === undefined ? row.notes : body.notes,
      body.isReservation === undefined ? row.is_reservation : body.isReservation ? 1 : 0,
      body.confirmation === undefined ? row.confirmation : body.confirmation,
      body.costCents ?? row.cost_cents,
      body.budgetCategory ?? row.budget_category,
      itemId,
    );
    commit(['trips'], ctx.profile.id);
    return { ok: true };
  });

  app.delete('/api/trips/itinerary/:itemId', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'create_events');
    const { itemId } = z.object({ itemId: z.string() }).parse(request.params);
    run('DELETE FROM trip_itinerary WHERE id = ?', itemId);
    commit(['trips'], ctx.profile.id);
    return { ok: true };
  });

  /* -------------------------------- packing -------------------------------- */

  app.get('/api/packing-templates', async (request) => {
    const ctx = requireAuth(request);
    ensureTemplates(ctx.household.id);
    return {
      templates: all<{ id: string; name: string; items: string }>(
        'SELECT id, name, items FROM packing_templates ORDER BY name',
      ).map((row) => ({ id: row.id, name: row.name, items: JSON.parse(row.items) as unknown[] })),
    };
  });

  app.post('/api/trips/:id/packing', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'create_events');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const body = z
      .object({
        name: z.string().trim().min(1).max(120),
        category: z.string().max(60).default('Miscellaneous'),
        quantity: z.string().max(40).nullable().optional(),
        needToBuy: z.boolean().default(false),
        assignedTo: z.string().nullable().optional(),
        notes: z.string().max(500).nullable().optional(),
      })
      .parse(request.body);
    const itemId = newId('pk');
    run(
      `INSERT INTO trip_packing (id, trip_id, name, category, quantity, need_to_buy, assigned_to, packed, notes, version)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 1)`,
      itemId,
      id,
      body.name,
      body.category,
      body.quantity ?? null,
      body.needToBuy ? 1 : 0,
      body.assignedTo ?? null,
      body.notes ?? null,
    );
    commit(['trips'], ctx.profile.id);
    reply.code(201);
    return { id: itemId };
  });

  app.post('/api/trips/:id/template', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'create_events');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const body = z.object({ templateId: z.string() }).parse(request.body);
    const added = applyTemplate(id, body.templateId);
    commit(['trips'], ctx.profile.id);
    return { added };
  });

  app.patch('/api/trips/packing/:itemId', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'create_events');
    const { itemId } = z.object({ itemId: z.string() }).parse(request.params);
    const body = z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        category: z.string().max(60).optional(),
        quantity: z.string().max(40).nullable().optional(),
        needToBuy: z.boolean().optional(),
        assignedTo: z.string().nullable().optional(),
        packed: z.boolean().optional(),
        notes: z.string().max(500).nullable().optional(),
        version: z.number().int().optional(),
      })
      .parse(request.body);
    const row = get<{
      id: string;
      trip_id: string;
      name: string;
      category: string;
      quantity: string | null;
      need_to_buy: number;
      assigned_to: string | null;
      packed: number;
      notes: string | null;
      version: number;
    }>('SELECT * FROM trip_packing WHERE id = ?', itemId);
    if (!row) throw ApiError.notFound('That packing item no longer exists');
    if (body.version != null && body.version !== row.version) {
      throw ApiError.conflict('This packing item changed on another device');
    }
    run(
      `UPDATE trip_packing SET name = ?, category = ?, quantity = ?, need_to_buy = ?, assigned_to = ?, packed = ?,
         notes = ?, version = version + 1 WHERE id = ?`,
      body.name ?? row.name,
      body.category ?? row.category,
      body.quantity === undefined ? row.quantity : body.quantity,
      body.needToBuy === undefined ? row.need_to_buy : body.needToBuy ? 1 : 0,
      body.assignedTo === undefined ? row.assigned_to : body.assignedTo,
      body.packed === undefined ? row.packed : body.packed ? 1 : 0,
      body.notes === undefined ? row.notes : body.notes,
      itemId,
    );
    // Assigning an item to a person puts the responsibility on their task list.
    if (body.assignedTo && body.assignedTo !== row.assigned_to) {
      createPackingChore(ctx.household.id, row.trip_id, itemId, body.assignedTo, ctx.profile.id, ctx.household.timezone);
    }
    commit(['trips', 'chores', 'dashboard'], ctx.profile.id);
    return { ok: true };
  });

  app.delete('/api/trips/packing/:itemId', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'create_events');
    const { itemId } = z.object({ itemId: z.string() }).parse(request.params);
    tx(() => {
      const row = get<{ chore_assignment_id: string | null }>(
        'SELECT chore_assignment_id FROM trip_packing WHERE id = ?', itemId,
      );
      if (row) removePackingChore(itemId, row.chore_assignment_id);
      run('DELETE FROM trip_packing WHERE id = ?', itemId);
    });
    commit(['trips', 'chores', 'dashboard'], ctx.profile.id);
    return { ok: true };
  });

  /** Trip need → shopping list, with a back-reference so it isn't added twice. */
  app.post('/api/trips/packing/:itemId/to-shopping', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'create_events');
    const { itemId } = z.object({ itemId: z.string() }).parse(request.params);
    const row = get<{
      id: string;
      trip_id: string;
      name: string;
      category: string;
      quantity: string | null;
      grocery_item_id: string | null;
    }>('SELECT * FROM trip_packing WHERE id = ?', itemId);
    if (!row) throw ApiError.notFound('That packing item no longer exists');
    const listId = defaultList()?.id;
    if (!listId) throw ApiError.badRequest('Create a shopping list first');
    if (row.grocery_item_id) {
      const existing = get<{ id: string }>('SELECT id FROM grocery_items WHERE id = ?', row.grocery_item_id);
      if (existing) {
        return { ok: true, alreadyAdded: true, groceryItemId: row.grocery_item_id };
      }
    }
    const { item } = addItem({
      listId,
      householdId: ctx.household.id,
      name: row.name,
      category: 'Household',
      quantity: row.quantity,
      addedBy: ctx.profile.id,
      note: 'For a trip',
    });
    run(
      'UPDATE trip_packing SET grocery_item_id = ?, need_to_buy = 1, version = version + 1 WHERE id = ?',
      item.id,
      itemId,
    );
    commit(['trips', 'groceries', 'dashboard'], ctx.profile.id);
    return { ok: true, groceryItemId: item.id, alreadyAdded: false };
  });

  /* ---------------------------------- tasks -------------------------------- */

  app.post('/api/trips/:id/tasks', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'create_events');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const body = z
      .object({ title: z.string().trim().min(1).max(160), assignedTo: z.string().nullable().optional() })
      .parse(request.body);
    const taskId = newId('tt');
    run(
      'INSERT INTO trip_tasks (id, trip_id, title, assigned_to, done, version) VALUES (?, ?, ?, ?, 0, 1)',
      taskId,
      id,
      body.title,
      body.assignedTo ?? null,
    );
    commit(['trips'], ctx.profile.id);
    reply.code(201);
    return { id: taskId };
  });

  app.patch('/api/trips/tasks/:taskId', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'create_events');
    const { taskId } = z.object({ taskId: z.string() }).parse(request.params);
    const body = z
      .object({ title: z.string().trim().min(1).max(160).optional(), assignedTo: z.string().nullable().optional(), done: z.boolean().optional() })
      .parse(request.body);
    const row = get<{ id: string; title: string; assigned_to: string | null; done: number }>(
      'SELECT * FROM trip_tasks WHERE id = ?',
      taskId,
    );
    if (!row) throw ApiError.notFound('That task no longer exists');
    run(
      'UPDATE trip_tasks SET title = ?, assigned_to = ?, done = ?, version = version + 1 WHERE id = ?',
      body.title ?? row.title,
      body.assignedTo === undefined ? row.assigned_to : body.assignedTo,
      body.done === undefined ? row.done : body.done ? 1 : 0,
      taskId,
    );
    commit(['trips'], ctx.profile.id);
    return { ok: true };
  });

  app.delete('/api/trips/tasks/:taskId', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'create_events');
    const { taskId } = z.object({ taskId: z.string() }).parse(request.params);
    run('DELETE FROM trip_tasks WHERE id = ?', taskId);
    commit(['trips'], ctx.profile.id);
    return { ok: true };
  });

  /* ---------------------------------- meals -------------------------------- */

  app.post('/api/trips/:id/meals', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'create_events');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const body = z
      .object({
        date: z.string().refine(isDateString),
        mealType: z.enum(['breakfast', 'lunch', 'dinner', 'snack']).default('dinner'),
        title: z.string().trim().min(1).max(160),
        assignedTo: z.string().nullable().optional(),
      })
      .parse(request.body);
    const mealId = newId('tm');
    run(
      'INSERT INTO trip_meals (id, trip_id, date, meal_type, title, assigned_to, version) VALUES (?, ?, ?, ?, ?, ?, 1)',
      mealId,
      id,
      body.date,
      body.mealType,
      body.title,
      body.assignedTo ?? null,
    );
    commit(['trips'], ctx.profile.id);
    reply.code(201);
    return { id: mealId };
  });

  app.delete('/api/trips/meals/:mealId', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'create_events');
    const { mealId } = z.object({ mealId: z.string() }).parse(request.params);
    run('DELETE FROM trip_meals WHERE id = ?', mealId);
    commit(['trips'], ctx.profile.id);
    return { ok: true };
  });
}

/** Trip money, budget lines and reservation confirmations follow finance access. */
function tripMoneyVisible(ctx: AuthContext): boolean {
  return ctx.permissions.view_finances && !financesLockedForDevice(ctx);
}

function redactTripDetail(detail: TripDetail, canSeeMoney: boolean): TripDetail {
  if (canSeeMoney) return detail;
  return {
    ...detail,
    trip: { ...detail.trip, budgetCents: 0 },
    itinerary: detail.itinerary.map((item) => ({ ...item, confirmation: null, costCents: 0 })),
    budget: { plannedCents: 0, limitCents: 0, lines: [] },
    reservations: { total: 0, confirmed: 0 },
  };
}

/** Remove the one-off chore generated by assigning a packing item. */
function removePackingChore(packingId: string, assignmentId: string | null): void {
  const assignment = (assignmentId
    ? get<{ id: string; chore_id: string }>('SELECT id, chore_id FROM chore_assignments WHERE id = ?', assignmentId)
    : undefined) ?? get<{ id: string; chore_id: string }>(
    'SELECT id, chore_id FROM chore_assignments WHERE trip_task_id = ? LIMIT 1', packingId,
  );
  if (!assignment) return;
  run('DELETE FROM chore_assignments WHERE id = ?', assignment.id);
  const remaining = get<{ count: number }>(
    'SELECT COUNT(*) AS count FROM chore_assignments WHERE chore_id = ?', assignment.chore_id,
  )!.count;
  if (remaining === 0) run('DELETE FROM chores WHERE id = ?', assignment.chore_id);
}

/**
 * Packing responsibilities become real one-off chores so they show up in the
 * assignee's task list. Idempotent per packing item.
 */
function createPackingChore(
  householdId: string,
  tripId: string,
  packingId: string,
  profileId: string,
  actorId: string,
  tz: string,
): void {
  const trip = get<{ title: string; start_date: string }>(
    'SELECT title, start_date FROM trips WHERE id = ?',
    tripId,
  );
  const packing = get<{ name: string; chore_assignment_id: string | null }>(
    'SELECT name, chore_assignment_id FROM trip_packing WHERE id = ?',
    packingId,
  );
  if (!trip || !packing) return;
  if (packing.chore_assignment_id) {
    const existing = get<{ id: string }>('SELECT id FROM chore_assignments WHERE id = ?', packing.chore_assignment_id);
    if (existing) {
      run('UPDATE chore_assignments SET profile_id = ? WHERE id = ?', profileId, existing.id);
      return;
    }
  }
  const choreId = newId('chr');
  const dueDate = addDays(trip.start_date, -1);
  const now = nowIso();
  tx(() => {
    run(
      `INSERT INTO chores (id, household_id, title, description, category, points, require_approval, recurrence,
         rotation_enabled, rotation_member_ids, rotation_index, active, created_by, created_at, updated_at, version)
       VALUES (?, ?, ?, ?, 'Trip', 1, 0, ?, 0, ?, 0, 1, ?, ?, ?, 1)`,
      choreId,
      householdId,
      `Pack: ${packing.name}`,
      `For ${trip.title}`,
      JSON.stringify({ freq: 'ONCE', interval: 1, dueTime: '09:00', date: dueDate }),
      JSON.stringify([profileId]),
      actorId,
      now,
      now,
    );
    const assignmentId = newId('asg');
    run(
      `INSERT INTO chore_assignments (id, chore_id, profile_id, due_at, occurrence_key, status, points, trip_task_id, created_at, version)
       VALUES (?, ?, ?, ?, ?, 'todo', 1, ?, ?, 1)`,
      assignmentId,
      choreId,
      profileId,
      dateTimeToUtc(dueDate, '09:00', tz),
      `${dueDate}|${profileId}`,
      packingId,
      now,
    );
    run('UPDATE trip_packing SET chore_assignment_id = ? WHERE id = ?', assignmentId, packingId);
  });
}
