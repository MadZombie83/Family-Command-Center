import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { all, get, run } from '../db.js';
import { ApiError } from '../lib/http.js';
import { newId } from '../lib/ids.js';
import { addDays, dateTimeToUtc, isDateString, isTimeString, localDate, nowIso } from '../lib/time.js';
import { assertSameOrigin, requireAuth, requirePermission } from '../auth/guards.js';
import { commit } from '../http/helpers.js';
import {
  assignmentsBetween,
  awaitingApproval,
  changeAssignmentStatus,
  ensureAssignments,
  getAssignment,
  getChore,
  getChoreRow,
  listChores,
  reassignAssignment,
  setSubtasks,
  toChore,
  type ChoreRow,
} from '../services/chores.js';
import { choreDueInstant } from '../services/recurrence.js';

const recurrenceSchema = z.object({
  freq: z.enum(['DAILY', 'WEEKLY', 'MONTHLY', 'ONCE']),
  interval: z.number().int().min(1).max(52).default(1),
  byweekday: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  dueTime: z.string().refine(isTimeString, 'Use HH:mm').default('18:00'),
  date: z.string().refine(isDateString).optional(),
});

const choreSchema = z.object({
  title: z.string().trim().min(1).max(140),
  description: z.string().max(2000).nullable().optional(),
  category: z.string().max(60).default('General'),
  points: z.number().int().min(0).max(1000).default(1),
  requireApproval: z.boolean().default(true),
  recurrence: recurrenceSchema,
  rotationEnabled: z.boolean().default(false),
  memberIds: z.array(z.string()).min(1).max(20),
  subtasks: z.array(z.string().max(140)).max(20).optional(),
  active: z.boolean().optional(),
});

export default async function choreRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  app.get('/api/chores', async (request) => {
    const ctx = requireAuth(request);
    const q = z
      .object({ from: z.string().optional(), to: z.string().optional(), profileId: z.string().optional() })
      .parse(request.query);
    const tz = ctx.household.timezone;
    const today = localDate(nowIso(), tz);
    const from = q.from ?? addDays(today, -7);
    const to = q.to ?? addDays(today, 14);
    if (!isDateString(from) || !isDateString(to)) throw ApiError.badRequest('Invalid date range');
    ensureAssignments(tz, from, to);
    const assignments = assignmentsBetween(
      dateTimeToUtc(from, '00:00', tz),
      dateTimeToUtc(to, '23:59', tz),
      q.profileId && q.profileId !== 'all' ? q.profileId : undefined,
    );
    const awaiting = awaitCanApprove(ctx.permissions.approve_chores) ? awaitingApproval() : [];
    const chores = listChores();
    return {
      from,
      to,
      timezone: tz,
      chores,
      assignments,
      awaiting,
      canApprove: ctx.permissions.approve_chores,
    };
  });

  app.post('/api/chores', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'assign_chores');
    const input = choreSchema.parse(request.body);
    const id = newId('chr');
    const now = nowIso();
    run(
      `INSERT INTO chores (id, household_id, title, description, category, points, require_approval, recurrence,
         rotation_enabled, rotation_member_ids, rotation_index, active, created_by, created_at, updated_at, version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?, 1)`,
      id,
      ctx.household.id,
      input.title,
      input.description ?? null,
      input.category,
      input.points,
      input.requireApproval ? 1 : 0,
      JSON.stringify(input.recurrence),
      input.rotationEnabled ? 1 : 0,
      JSON.stringify(input.memberIds),
      ctx.profile.id,
      now,
      now,
    );
    if (input.subtasks) setSubtasks(id, input.subtasks);
    ensureAssignments(ctx.household.timezone, localDate(now, ctx.household.timezone), addDays(localDate(now, ctx.household.timezone), 14));
    commit(['chores', 'dashboard'], ctx.profile.id);
    reply.code(201);
    return { chore: getChore(id) };
  });

  app.patch('/api/chores/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_chores');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const body = choreSchema.partial().extend({ version: z.number().int().optional() }).parse(request.body);
    const row = getChoreRow(id);
    if (!row) throw ApiError.notFound('That chore no longer exists');
    if (body.version != null && body.version !== row.version) {
      throw ApiError.conflict('This chore changed on another device', toChore(row));
    }
    run(
      `UPDATE chores SET title = ?, description = ?, category = ?, points = ?, require_approval = ?, recurrence = ?,
         rotation_enabled = ?, rotation_member_ids = ?, active = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
      body.title ?? row.title,
      body.description === undefined ? row.description : body.description,
      body.category ?? row.category,
      body.points ?? row.points,
      body.requireApproval === undefined ? row.require_approval : body.requireApproval ? 1 : 0,
      body.recurrence ? JSON.stringify(body.recurrence) : row.recurrence,
      body.rotationEnabled === undefined ? row.rotation_enabled : body.rotationEnabled ? 1 : 0,
      body.memberIds ? JSON.stringify(body.memberIds) : row.rotation_member_ids,
      body.active === undefined ? row.active : body.active ? 1 : 0,
      nowIso(),
      id,
    );
    if (body.subtasks) setSubtasks(id, body.subtasks);
    commit(['chores', 'dashboard'], ctx.profile.id);
    return { chore: getChore(id) };
  });

  app.delete('/api/chores/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'edit_chores');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const row = getChoreRow(id);
    if (!row) throw ApiError.notFound('That chore no longer exists');
    // History is preserved: the chore is retired, not deleted.
    run('UPDATE chores SET active = 0, updated_at = ?, version = version + 1 WHERE id = ?', nowIso(), id);
    commit(['chores', 'dashboard'], ctx.profile.id);
    return { ok: true, retired: true };
  });

  /** Manually assign a chore to someone for a specific day. */
  app.post('/api/chores/:id/assign', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'assign_chores');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const body = z.object({ profileId: z.string(), date: z.string().refine(isDateString) }).parse(request.body);
    const row = getChoreRow(id);
    if (!row) throw ApiError.notFound('That chore no longer exists');
    const profile = get<{ id: string }>('SELECT id FROM profiles WHERE id = ? AND active = 1', body.profileId);
    if (!profile) throw ApiError.badRequest('Choose an active family member');
    const recurrence = JSON.parse(row.recurrence) as { dueTime?: string };
    const occurrenceKey = `${body.date}|${body.profileId}`;
    run(
      `INSERT OR IGNORE INTO chore_assignments (id, chore_id, profile_id, due_at, occurrence_key, status, points, created_at, version)
       VALUES (?, ?, ?, ?, ?, 'todo', ?, ?, 1)`,
      newId('asg'),
      id,
      body.profileId,
      choreDueInstant(body.date, recurrence.dueTime ?? '18:00', ctx.household.timezone),
      occurrenceKey,
      row.points,
      nowIso(),
    );
    commit(['chores', 'dashboard'], ctx.profile.id);
    reply.code(201);
    return { ok: true };
  });

  app.post('/api/assignments/:id/status', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const body = z
      .object({
        status: z.enum(['todo', 'in_progress', 'awaiting_approval', 'done', 'rejected', 'skipped']),
        note: z.string().max(500).optional(),
        reason: z.string().max(500).optional(),
        version: z.number().int().optional(),
      })
      .parse(request.body);
    const current = getAssignment(id);
    if (!current) throw ApiError.notFound('That chore assignment no longer exists');
    if (body.version != null && body.version !== current.version) {
      throw ApiError.conflict('Someone already updated this chore', current);
    }
    changeAssignmentStatus(id, body.status, {
      actorId: ctx.profile.id,
      canApprove: ctx.permissions.approve_chores,
      note: body.note ?? null,
      reason: body.reason ?? null,
    });
    commit(['chores', 'dashboard', 'notifications'], ctx.profile.id);
    return { assignment: getAssignment(id) };
  });

  app.post('/api/assignments/:id/reassign', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'assign_chores');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const body = z.object({ profileId: z.string() }).parse(request.body);
    reassignAssignment(id, body.profileId);
    commit(['chores', 'dashboard'], ctx.profile.id);
    return { assignment: getAssignment(id) };
  });

  app.get('/api/chores/stats', async (request) => {
    const ctx = requireAuth(request);
    const tz = ctx.household.timezone;
    const today = localDate(nowIso(), tz);
    ensureAssignments(tz, addDays(today, -30), addDays(today, 14));
    const rows = all<{ profile_id: string; status: string; points: number }>(
      'SELECT profile_id, status, points FROM chore_assignments WHERE due_at >= ? AND due_at <= ?',
      `${addDays(today, -30)}T00:00:00.000Z`,
      `${addDays(today, 14)}T00:00:00.000Z`,
    );
    const byProfile = new Map<string, { done: number; total: number; points: number }>();
    for (const row of rows) {
      const entry = byProfile.get(row.profile_id) ?? { done: 0, total: 0, points: 0 };
      entry.total += 1;
      if (row.status === 'done') {
        entry.done += 1;
        entry.points += row.points;
      }
      byProfile.set(row.profile_id, entry);
    }
    return {
      byProfile: Array.from(byProfile.entries()).map(([profileId, stats]) => ({ profileId, ...stats })),
      awaitCanApprove: ctx.permissions.approve_chores,
    };
  });
}

function awaitCanApprove(can: boolean): boolean {
  return can;
}

export function choreSummaryFor(tz: string) {
  const today = localDate(nowIso(), tz);
  return {
    today,
    chores: listChores().length,
    rows: all<ChoreRow>('SELECT * FROM chores'),
  };
}
