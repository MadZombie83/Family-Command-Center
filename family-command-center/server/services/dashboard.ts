import type { DashboardData, EventOccurrence, ImportedOccurrence, Profile } from '../../shared/types.js';
import { addDays, dateTimeToUtc, localDate, monthKey, nowIso, startOfMonth, endOfMonth } from '../lib/time.js';
import type { AuthContext } from '../auth/guards.js';
import { occurrencesBetween } from './events.js';
import { importedOccurrences } from './calendar-feeds.js';
import { importedConnectionOccurrences } from './calendar-connections.js';
import { assignmentsBetween, ensureAssignments, listChores, streakFor } from './chores.js';
import { defaultList, itemsGrouped, listItems } from './groceries.js';
import { occurrences, summary } from './bills.js';
import { tripDetail, listTrips } from './trips.js';
import { getSettings } from './household.js';

/** TV sessions hide money until a parent unlocks them with a PIN. */
export function financesLockedForDevice(ctx: AuthContext): boolean {
  if (!ctx.permissions.view_finances) return true;
  const settings = getSettings();
  if (!settings.tvFinancePrivacy) return false;
  if (ctx.device !== 'tv') return false;
  return ctx.kind !== 'tv-unlocked';
}

/** Imported calendars have no household author or participants; keep them read-only. */
function importedAsOccurrence(item: ImportedOccurrence, kind: 'feed' | 'connection'): EventOccurrence {
  const source = `${kind}:${item.feedId}`;
  return {
    id: `${source}:${item.uid}`,
    title: item.title,
    description: item.description,
    location: item.location,
    startsAt: item.startsAt,
    endsAt: item.endsAt,
    allDay: item.allDay,
    category: item.feedName,
    createdBy: source,
    participantIds: [],
    recurrence: null,
    seriesId: `${source}:${item.uid}`,
    status: 'confirmed',
    createdAt: item.startsAt,
    updatedAt: item.startsAt,
    version: 1,
    invitees: [],
    reminders: [],
    tripId: null,
    occurrenceId: `${source}:${item.uid}:${item.startsAt}`,
    occurrenceDate: item.occurrenceDate,
    isRecurring: false,
  };
}

/**
 * Local events plus the household's cached connected and subscribed calendars.
 * The Calendar screen already merges these; the kiosk reads the dashboard, so
 * the same cached occurrences have to be included here or a Google event shows
 * on the dashboard but never on the wall display. Imported copies of a local
 * event are deduplicated by their title and exact time span.
 *
 * A signed-in TV viewer only sees the sources a profile manager granted on
 * that profile. The dashboard route already refuses viewer sessions, but the
 * scope is applied here as well so a future route cannot leak a calendar.
 */
export function mergedCalendarOccurrences(from: string, to: string, tz: string, ctx?: AuthContext): EventOccurrence[] {
  const granted = ctx?.tvViewerMode ? new Set(ctx.profile.tvCalendarSources ?? []) : null;
  const imported: EventOccurrence[] = [];
  for (const event of importedOccurrences(from, to, tz)) {
    const source = `feed:${event.feedId}`;
    if (!granted || granted.has(source)) imported.push(importedAsOccurrence(event, 'feed'));
  }
  for (const event of importedConnectionOccurrences(from, to, tz)) {
    const source = `connection:${event.feedId}`;
    if (!granted || granted.has(source)) imported.push(importedAsOccurrence(event, 'connection'));
  }
  const seenIds = new Set<string>();
  const seenMarks = new Set<string>();
  const merged: EventOccurrence[] = [];
  for (const event of [...occurrencesBetween(from, to, tz), ...imported]) {
    // Compare instants, not strings: an imported feed can write the same time
    // as `…:00Z` where a local event stores `…:00.000Z`.
    const mark = `${event.title}|${Date.parse(event.startsAt)}|${Date.parse(event.endsAt)}|${event.allDay}`;
    if (seenIds.has(event.occurrenceId) || seenMarks.has(mark)) continue;
    seenIds.add(event.occurrenceId);
    seenMarks.add(mark);
    merged.push(event);
  }
  return merged.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

export function buildDashboard(
  ctx: AuthContext,
  profiles: Profile[],
  options: { fullLists?: boolean } = {},
): DashboardData {
  const tz = ctx.household.timezone;
  const now = nowIso();
  const today = localDate(now, tz);
  const tomorrow = addDays(today, 1);
  ensureAssignments(tz, addDays(today, -7), addDays(today, 14));

  // One range, then split: the kiosk needs today and the week ahead, and
  // querying both separately repeated every calendar read on each request.
  const week = mergedCalendarOccurrences(today, addDays(today, 8), tz, ctx);
  const todayEvents = week.filter((event) => event.occurrenceDate === today);
  const nextWeek = week.filter((event) => event.occurrenceDate > today);

  const dayStart = dateTimeToUtc(today, '00:00', tz);
  const dayEnd = dateTimeToUtc(today, '23:59', tz);
  const todaysAssignments = assignmentsBetween(dayStart, dayEnd);
  const awaiting = todaysAssignments.filter((a) => a.status === 'awaiting_approval');

  const choreTitles = new Map(listChores().map((chore) => [chore.id, chore.title]));
  const withTitles = todaysAssignments.map((assignment) => ({
    ...assignment,
    choreTitle: choreTitles.get(assignment.choreId) ?? 'Chore',
  }));

  const choresByProfile = profiles
    .filter((p) => p.role !== 'guest')
    .map((profile) => {
      const items = withTitles.filter((a) => a.profileId === profile.id);
      return {
        profileId: profile.id,
        name: profile.displayName,
        avatar: profile.avatar,
        color: profile.color,
        total: items.length,
        done: items.filter((a) => a.status === 'done' || a.status === 'awaiting_approval').length,
        items,
      };
    })
    .filter((group) => group.total > 0);

  const choresDueToday = todaysAssignments.length;
  const choresDoneToday = todaysAssignments.filter(
    (a) => a.status === 'done' || a.status === 'awaiting_approval',
  ).length;

  const list = defaultList();
  const canViewGroceries = true;
  const items = list ? listItems(list.id) : [];
  const remaining = items.filter((i) => !i.done);

  const locked = financesLockedForDevice(ctx);
  const canViewBills = ctx.permissions.view_finances;
  const billOccurrences = canViewBills ? occurrences(today, addDays(today, 30), today) : [];
  const allUpcomingBills = billOccurrences.filter((occ) => occ.payment?.status !== 'confirmed');
  const upcomingBills = options.fullLists ? allUpcomingBills : allUpcomingBills.slice(0, 4);
  const monthSummary = canViewBills ? summary(monthKey(today), today) : null;

  const upcomingTrips = listTrips().filter((trip) => trip.endDate >= today);
  const trips = (options.fullLists ? upcomingTrips : upcomingTrips.slice(0, 3))
    .map((trip) => {
      const detail = tripDetail(trip.id);
      const daysUntil = Math.round(
        (Date.parse(`${trip.startDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
      );
      return {
        id: trip.id,
        title: trip.title,
        daysUntil: daysUntil >= 0 ? daysUntil : null,
        packed: detail?.packingStats.packed ?? 0,
        total: detail?.packingStats.total ?? 0,
      };
    });

  const useStreak = profiles.filter((p) => p.role === 'child');
  const streakProfile = useStreak[0] ?? ctx.profile;
  const streak = getSettings().rewardsEnabled ? streakFor(streakProfile.id, tz) : null;

  return {
    now,
    today,
    appointments: options.fullLists ? todayEvents : todayEvents.slice(0, 12),
    upcoming: options.fullLists ? nextWeek : nextWeek.slice(0, 40),
    choresByProfile,
    choresDueToday,
    choresDoneToday,
    awaitingApproval: awaiting.length,
    grocery: {
      canView: canViewGroceries,
      listId: list?.id ?? null,
      total: items.length,
      remaining: remaining.length,
      items: options.fullLists ? items : items.slice(0, 14),
      categories: itemsGrouped(options.fullLists ? items : items.slice(0, 14)),
    },
    // A locked (shared-TV) view learns that bills exist and when, never how much
    // or which provider — the amounts are withheld by the server, not the client.
    bills: {
      canView: canViewBills && !locked,
      locked,
      count: upcomingBills.length,
      items: locked
        ? []
        : upcomingBills.map((occ) => ({
            ...occ,
            label:
              occ.daysUntilDue < 0
                ? 'Overdue'
                : occ.daysUntilDue === 0
                  ? 'Due today'
                  : occ.daysUntilDue === 1
                    ? 'Due tomorrow'
                    : `Due ${occ.dueDate.slice(5)}`,
          })),
      overdueCount: billOccurrences.filter((o) => o.overdue).length,
      monthTotalCents: locked ? 0 : (monthSummary?.dueThisMonthCents ?? 0),
      budgetRemainingCents:
        locked || !monthSummary || monthSummary.totalBudgetCents === 0
          ? null
          : monthSummary.totalBudgetCents - monthSummary.confirmedThisMonthCents,
    },
    trips,
    streak,
    weather: null,
  };
}

export function currentMonthRange(tz: string): { first: string; last: string; month: string } {
  const today = localDate(nowIso(), tz);
  const first = startOfMonth(today);
  return { first, last: endOfMonth(first), month: monthKey(today) };
}
