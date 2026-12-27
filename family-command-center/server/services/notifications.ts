import { all, get, run } from '../db.js';
import type { AppNotification, Profile } from '../../shared/types.js';
import { resolvePermissions } from '../../shared/permissions.js';
import { newId } from '../lib/ids.js';
import { addDays, localDate, nowIso } from '../lib/time.js';
import { occurrences } from './bills.js';
import { awaitingApproval, assignmentsBetween } from './chores.js';
import { occurrencesBetween } from './events.js';
import { listTrips } from './trips.js';
import { scheduleNotificationPush } from './push.js';

interface NotificationRow {
  id: string;
  profile_id: string | null;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  created_at: string;
  read_at: string | null;
}

/**
 * Producers outside this module (messages, official alerts) use the same table
 * and dedupe rules, so a phone that shows system notifications for chores also
 * shows them for messages without a second delivery path.
 */
export function createNotification(input: {
  householdId: string;
  profileId: string | null;
  kind: string;
  title: string;
  body?: string | null;
  link?: string | null;
  dedupeKey: string;
}): boolean {
  const id = newId('ntf');
  const result = run(
    `INSERT OR IGNORE INTO notifications
       (id, household_id, profile_id, kind, title, body, link, dedupe_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.householdId,
    input.profileId,
    input.kind,
    input.title,
    input.body ?? null,
    input.link ?? null,
    input.dedupeKey,
    nowIso(),
  );
  if (result.changes > 0) scheduleNotificationPush(id);
  return result.changes > 0;
}

const insert = createNotification;

/**
 * Derive notifications from current household state. Because each row has a
 * dedupe key, calling this repeatedly (on every poll) never repeats a reminder.
 */
export function generateNotifications(tz: string, householdId: string, profiles: Profile[]): void {
  const today = localDate(nowIso(), tz);
  const tomorrow = addDays(today, 1);
  const horizon = addDays(today, 3);

  // Bills: due soon or overdue and not confirmed.
  const bills = occurrences(today, horizon, today).filter(
    (occ) => occ.payment?.status !== 'confirmed',
  );
  for (const occ of bills) {
    const when = occ.daysUntilDue < 0 ? 'overdue' : occ.daysUntilDue === 0 ? 'due today' : `due in ${occ.daysUntilDue} days`;
    insert({
      householdId,
      profileId: null,
      kind: 'bill_due',
      title: `${occ.bill.name} is ${when}`,
      body: `$${(occ.bill.amountCents / 100).toFixed(2)} · due ${occ.dueDate}`,
      link: '/bills',
      dedupeKey: `bill:${occ.bill.id}:${occ.periodKey}:${occ.daysUntilDue === 0 ? 'today' : occ.overdue ? 'overdue' : 'soon'}`,
    });
  }

  // Chore approvals waiting on a parent.
  for (const assignment of awaitingApproval()) {
    const owner = profiles.find((p) => p.id === assignment.profileId);
    insert({
      householdId,
      profileId: null,
      kind: 'chore_approval',
      title: `${owner?.displayName ?? 'Someone'} finished a chore`,
      body: 'Waiting for your approval',
      link: '/chores',
      dedupeKey: `chore-approval:${assignment.id}`,
    });
  }

  // Overdue chores.
  for (const assignment of assignmentsBetween(
    addDays(today, -14) + 'T00:00:00.000Z',
    nowIso(),
  )) {
    if (assignment.status === 'done' || assignment.status === 'skipped') continue;
    const owner = profiles.find((p) => p.id === assignment.profileId);
    insert({
      householdId,
      profileId: assignment.profileId,
      kind: 'chore_overdue',
      title: `A chore is still waiting for ${owner?.displayName ?? 'you'}`,
      body: 'It was due earlier — mark it done or ask for help',
      link: '/chores',
      dedupeKey: `chore-overdue:${assignment.id}`,
    });
  }

  // Events starting today.
  for (const occ of occurrencesBetween(today, tomorrow, tz)) {
    insert({
      householdId,
      profileId: null,
      kind: 'event_soon',
      title: `Today: ${occ.title}`,
      body: occ.location ? `At ${occ.location}` : null,
      link: '/calendar',
      dedupeKey: `event:${occ.occurrenceId}`,
    });
  }

  // Trip departures inside a week.
  for (const trip of listTrips()) {
    const daysUntil = Math.round(
      (Date.parse(`${trip.startDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
    );
    if (daysUntil >= 0 && daysUntil <= 7) {
      insert({
        householdId,
        profileId: null,
        kind: 'trip_soon',
        title: `${trip.title} starts in ${daysUntil === 0 ? 'today' : `${daysUntil} day${daysUntil === 1 ? '' : 's'}`}`,
        body: `Packing for ${trip.destination}`,
        link: '/trips',
        dedupeKey: `trip:${trip.id}:departure`,
      });
    }
  }
}

export function listNotifications(
  profile: Profile,
  limit = 40,
  options: { canViewFinances?: boolean } = {},
): AppNotification[] {
  const canViewFinances = options.canViewFinances
    ?? resolvePermissions(profile.role, profile.permissions).view_finances;
  const rows = all<NotificationRow>(
    `SELECT * FROM notifications
      WHERE profile_id IS NULL OR profile_id = ?
      ORDER BY created_at DESC LIMIT ?`,
    profile.id,
    limit,
  );
  return rows
    .filter((row) => {
      const pref = profile.notificationPrefs[row.kind];
      if (pref === false) return false;
      // Bill names, dates and amounts are household finances. The inbox must
      // follow the same permission and TV lock as the Bills routes.
      if (row.kind === 'bill_due' && !canViewFinances) return false;
      return true;
    })
    .map((row) => ({
      id: row.id,
      kind: row.kind,
      title: row.title,
      body: row.body,
      profileId: row.profile_id,
      link: row.link,
      createdAt: row.created_at,
      readAt: row.read_at,
    }));
}

export function markRead(id: string, profile: Profile): void {
  run(
    `UPDATE notifications SET read_at = ? WHERE id = ? AND (profile_id IS NULL OR profile_id = ?)`,
    nowIso(),
    id,
    profile.id,
  );
  // Household-wide notifications are per-profile reads; store the read marker
  // on the profile so one parent clearing it doesn't hide it from the other.
  const row = get<{ profile_id: string | null }>('SELECT profile_id FROM notifications WHERE id = ?', id);
  if (row && row.profile_id === null) {
    run(
      `INSERT OR REPLACE INTO notifications (id, household_id, profile_id, kind, title, body, link, dedupe_key, created_at, read_at)
       SELECT ?, household_id, ?, kind, title, body, link, NULL, created_at, ? FROM notifications WHERE id = ?`,
      `read_${profile.id}_${id}`,
      profile.id,
      nowIso(),
      id,
    );
  }
}

export function markAllRead(profile: Profile): void {
  const rows = all<{ id: string }>(
    'SELECT id FROM notifications WHERE read_at IS NULL AND (profile_id IS NULL OR profile_id = ?)',
    profile.id,
  );
  for (const row of rows) markRead(row.id, profile);
}

export function unreadCount(profile: Profile): number {
  return listNotifications(profile, 200).filter((n) => !n.readAt).length;
}

export function clearNotifications(): void {
  run('DELETE FROM notifications');
}
