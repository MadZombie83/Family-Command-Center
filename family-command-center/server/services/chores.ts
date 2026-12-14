import { all, bool, get, jsonArray, parseJson, run, tx } from '../db.js';
import type { AssignmentStatus, Chore, ChoreAssignment, ChoreRecurrence } from '../../shared/types.js';
import { newId } from '../lib/ids.js';
import { addDays, compareDate, localDate, nowIso } from '../lib/time.js';
import { choreDatesInRange, choreDueInstant } from './recurrence.js';
import { ApiError } from '../lib/http.js';

export interface ChoreRow {
  id: string;
  household_id: string;
  title: string;
  description: string | null;
  category: string;
  points: number;
  require_approval: number;
  recurrence: string;
  rotation_enabled: number;
  rotation_member_ids: string;
  rotation_index: number;
  active: number;
  created_by: string;
  created_at: string;
  updated_at: string;
  version: number;
}

export interface AssignmentRow {
  id: string;
  chore_id: string;
  profile_id: string;
  due_at: string;
  occurrence_key: string;
  status: AssignmentStatus;
  completed_at: string | null;
  completed_by: string | null;
  approved_at: string | null;
  approved_by: string | null;
  rejection_reason: string | null;
  note: string | null;
  points: number;
  trip_task_id: string | null;
  created_at: string;
  version: number;
  // joined
  chore_title?: string;
  chore_category?: string;
  require_approval?: number;
  rotation_enabled?: number;
}

export function toChore(row: ChoreRow): Chore {
  const subtasks = all<{ id: string; title: string }>(
    'SELECT id, title FROM chore_subtasks WHERE chore_id = ? ORDER BY position',
    row.id,
  );
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    category: row.category,
    points: row.points,
    requireApproval: bool(row.require_approval),
    recurrence: parseJson<ChoreRecurrence>(row.recurrence, {
      freq: 'WEEKLY',
      interval: 1,
      dueTime: '18:00',
    }),
    rotationEnabled: bool(row.rotation_enabled),
    rotationMemberIds: jsonArray(row.rotation_member_ids),
    rotationIndex: row.rotation_index,
    active: bool(row.active),
    subtasks,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
  };
}

export function listChores(includeInactive = false): Chore[] {
  const rows = all<ChoreRow>(
    `SELECT * FROM chores ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY title`,
  );
  return rows.map(toChore);
}

export function getChoreRow(id: string): ChoreRow | undefined {
  return get<ChoreRow>('SELECT * FROM chores WHERE id = ?', id);
}

export function getChore(id: string): Chore | undefined {
  const row = getChoreRow(id);
  return row ? toChore(row) : undefined;
}

export function toAssignment(row: AssignmentRow): ChoreAssignment {
  return {
    id: row.id,
    choreId: row.chore_id,
    profileId: row.profile_id,
    dueAt: row.due_at,
    occurrenceKey: row.occurrence_key,
    status: row.status,
    completedAt: row.completed_at,
    completedBy: row.completed_by,
    approvedAt: row.approved_at,
    approvedBy: row.approved_by,
    rejectionReason: row.rejection_reason,
    note: row.note,
    points: row.points,
    tripTaskId: row.trip_task_id,
    createdAt: row.created_at,
    version: row.version,
  };
}

/**
 * Materialize chore assignments for a date window. Safe to call on every read:
 * (chore_id, occurrence_key) is unique, so a crash or two concurrent clients can
 * never create duplicate chores, and rotations advance exactly once per slot.
 */
export function ensureAssignments(tz: string, fromDate: string, toDate: string): void {
  const chores = all<ChoreRow>('SELECT * FROM chores WHERE active = 1');
  if (chores.length === 0) return;
  tx(() => {
    for (const chore of chores) {
      const members = jsonArray(chore.rotation_member_ids);
      if (members.length === 0) continue;
      const created = localDate(chore.created_at, tz);
      const start = compareDate(created, fromDate) > 0 ? created : fromDate;
      if (compareDate(start, toDate) > 0) continue;
      const dates = choreDatesInRange(
        { recurrence: parseJson<ChoreRecurrence>(chore.recurrence, { freq: 'ONCE', interval: 1, dueTime: '18:00' }), createdAt: chore.created_at },
        tz,
        start,
        toDate,
      );
      const rotation = bool(chore.rotation_enabled);
      let rotationIndex = chore.rotation_index;
      for (const date of dates) {
        const prefix = `${date}|`;
        const existing = get<{ id: string }>(
          'SELECT id FROM chore_assignments WHERE chore_id = ? AND occurrence_key LIKE ? LIMIT 1',
          chore.id,
          `${prefix}%`,
        );
        if (existing) continue;
        const targets = rotation
          ? [members[rotationIndex % members.length]]
          : members;
        for (const profileId of targets) {
          const occurrenceKey = `${date}|${profileId}`;
          const dueAt = choreDueInstant(date, (parseJson<ChoreRecurrence>(chore.recurrence, { freq: 'WEEKLY', interval: 1, dueTime: '18:00' })).dueTime ?? '18:00', tz);
          run(
            `INSERT OR IGNORE INTO chore_assignments
              (id, chore_id, profile_id, due_at, occurrence_key, status, points, created_at, version)
             VALUES (?, ?, ?, ?, ?, 'todo', ?, ?, 1)`,
            newId('asg'),
            chore.id,
            profileId,
            dueAt,
            occurrenceKey,
            chore.points,
            nowIso(),
          );
        }
        if (rotation) rotationIndex += 1;
      }
      if (rotation && rotationIndex !== chore.rotation_index) {
        run('UPDATE chores SET rotation_index = ? WHERE id = ?', rotationIndex, chore.id);
      }
    }
  });
}

export function assignmentsBetween(fromIso: string, toIso: string, profileId?: string): ChoreAssignment[] {
  const rows = profileId
    ? all<AssignmentRow>(
        `SELECT a.*, c.title AS chore_title, c.category AS chore_category, c.require_approval
           FROM chore_assignments a JOIN chores c ON c.id = a.chore_id
          WHERE a.profile_id = ? AND a.due_at >= ? AND a.due_at <= ?
          ORDER BY a.due_at`,
        profileId,
        fromIso,
        toIso,
      )
    : all<AssignmentRow>(
        `SELECT a.*, c.title AS chore_title, c.category AS chore_category, c.require_approval
           FROM chore_assignments a JOIN chores c ON c.id = a.chore_id
          WHERE a.due_at >= ? AND a.due_at <= ?
          ORDER BY a.due_at`,
        fromIso,
        toIso,
      );
  return rows.map(toAssignment);
}

export function getAssignment(id: string): (ChoreAssignment & { choreTitle: string; requireApproval: boolean }) | undefined {
  const row = get<AssignmentRow>(
    `SELECT a.*, c.title AS chore_title, c.require_approval
       FROM chore_assignments a JOIN chores c ON c.id = a.chore_id WHERE a.id = ?`,
    id,
  );
  if (!row) return undefined;
  return {
    ...toAssignment(row),
    choreTitle: row.chore_title ?? '',
    requireApproval: bool(row.require_approval),
  };
}

export interface StatusChangeOptions {
  actorId: string;
  canApprove: boolean;
  note?: string | null;
  reason?: string | null;
}

export function changeAssignmentStatus(
  id: string,
  status: AssignmentStatus,
  options: StatusChangeOptions,
): void {
  const assignment = getAssignment(id);
  if (!assignment) throw ApiError.notFound('That chore assignment no longer exists');
  const now = nowIso();
  const isOwner = assignment.profileId === options.actorId;
  if (!isOwner && !options.canApprove) {
    throw ApiError.forbidden('You can only update your own chores');
  }

  switch (status) {
    case 'awaiting_approval': {
      if (!isOwner && !options.canApprove) throw ApiError.forbidden();
      // A chore that never needed approval is simply done when its owner ticks it
      // off, so children are not left waiting on a parent for a trivial task.
      const finalStatus = assignment.requireApproval ? 'awaiting_approval' : 'done';
      run(
        `UPDATE chore_assignments
            SET status = ?, completed_at = ?, completed_by = ?, note = COALESCE(?, note),
                approved_at = ?, approved_by = ?, rejection_reason = NULL, version = version + 1
          WHERE id = ?`,
        finalStatus,
        now,
        options.actorId,
        options.note ?? null,
        finalStatus === 'done' ? now : null,
        finalStatus === 'done' ? options.actorId : null,
        id,
      );
      break;
    }
    case 'done': {
      // Marking done directly is only allowed when the chore needs no approval,
      // or when the actor is allowed to approve chores.
      if (assignment.requireApproval && !options.canApprove) {
        throw new ApiError(403, 'approval_required', 'This chore needs a parent to approve it');
      }
      run(
        `UPDATE chore_assignments
            SET status = 'done', completed_at = COALESCE(completed_at, ?), completed_by = COALESCE(completed_by, ?),
                approved_at = ?, approved_by = ?, rejection_reason = NULL, version = version + 1
          WHERE id = ?`,
        now,
        options.actorId,
        now,
        options.actorId,
        id,
      );
      break;
    }
    case 'rejected': {
      if (!options.canApprove) throw ApiError.forbidden('Only a parent can send a chore back');
      run(
        `UPDATE chore_assignments
            SET status = 'rejected', rejection_reason = ?, approved_at = ?, approved_by = ?, version = version + 1
          WHERE id = ?`,
        options.reason ?? null,
        now,
        options.actorId,
        id,
      );
      break;
    }
    case 'in_progress':
    case 'skipped':
    case 'todo': {
      run(
        `UPDATE chore_assignments
            SET status = ?, completed_at = NULL, completed_by = NULL, approved_at = NULL, approved_by = NULL,
                rejection_reason = NULL, version = version + 1
          WHERE id = ?`,
        status,
        id,
      );
      break;
    }
    default:
      throw ApiError.badRequest(`Unknown status: ${status}`);
  }
}

export function reassignAssignment(id: string, profileId: string): void {
  const exists = get<{ id: string }>('SELECT id FROM profiles WHERE id = ? AND active = 1', profileId);
  if (!exists) throw ApiError.badRequest('Choose an active family member');
  const assignment = getAssignment(id);
  if (!assignment) throw ApiError.notFound('That chore assignment no longer exists');
  const key = `${assignment.occurrenceKey.split('|')[0]}|${profileId}`;
  run(
    'UPDATE chore_assignments SET profile_id = ?, occurrence_key = ?, version = version + 1 WHERE id = ?',
    profileId,
    key,
    id,
  );
}

export function awaitingApproval(): ChoreAssignment[] {
  return all<AssignmentRow>(
    `SELECT a.*, c.title AS chore_title
       FROM chore_assignments a JOIN chores c ON c.id = a.chore_id
      WHERE a.status = 'awaiting_approval' ORDER BY a.completed_at`,
  ).map((row) => ({ ...toAssignment(row), choreTitle: row.chore_title ?? '' }));
}

/** Consecutive days (ending today or yesterday) with at least one approved chore. */
export function streakFor(profileId: string, tz: string): { days: number; points: number } {
  const rows = all<{ d: string }>(
    `SELECT DISTINCT substr(COALESCE(approved_at, completed_at), 1, 10) AS d
       FROM chore_assignments WHERE profile_id = ? AND status = 'done' ORDER BY d DESC LIMIT 120`,
    profileId,
  );
  const points = get<{ p: number | null }>(
    `SELECT SUM(points) AS p FROM chore_assignments WHERE profile_id = ? AND status = 'done'`,
    profileId,
  );
  if (rows.length === 0) return { days: 0, points: points?.p ?? 0 };
  const today = localDate(nowIso(), tz);
  const days = new Set(rows.map((r) => r.d));
  let streak = 0;
  let cursor = today;
  if (!days.has(cursor)) {
    cursor = addDays(today, -1);
    if (!days.has(cursor)) return { days: 0, points: points?.p ?? 0 };
  }
  while (days.has(cursor) && streak < 120) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return { days: streak, points: points?.p ?? 0 };
}

export function setSubtasks(choreId: string, titles: string[]): void {
  run('DELETE FROM chore_subtasks WHERE chore_id = ?', choreId);
  titles.forEach((title, index) => {
    if (!title.trim()) return;
    run(
      'INSERT INTO chore_subtasks (id, chore_id, title, position) VALUES (?, ?, ?, ?)',
      newId('sub'),
      choreId,
      title.trim(),
      index,
    );
  });
}
