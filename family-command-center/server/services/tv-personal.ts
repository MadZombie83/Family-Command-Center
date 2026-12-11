import type { AuthContext } from '../auth/guards.js';
import { addDays, dateTimeToUtc, localDate, nowIso } from '../lib/time.js';
import { assignmentsBetween, ensureAssignments, listChores } from './chores.js';
import { rewardCatalog, rewardMembers } from './rewards.js';
import { displayEvents } from './tv-calendars.js';
import type { TvPersonalData } from '../../shared/tv-profiles.js';
import type { Profile } from '../../shared/types.js';

/** The fields that decide whose chores, points and dates a day view shows. */
export type PersonalSubject = Pick<Profile, 'id' | 'role' | 'tvCalendarSources'>;

/**
 * One profile's own day: chores, points and important dates.
 *
 * The TV's personal screen, the kiosk's My day page and a manager's preview of
 * another profile's pages all read this one function, so they cannot disagree
 * about what a person has to do today.
 */
export function personalDay(ctx: AuthContext, subject: PersonalSubject = ctx.profile): TvPersonalData {
  const today = localDate(nowIso(), ctx.household.timezone);
  ensureAssignments(ctx.household.timezone, addDays(today, -7), addDays(today, 7));
  const chores = new Map(listChores(true).map((chore) => [chore.id, chore]));
  const rewardsEnabled = ctx.household.settings.rewardsEnabled;
  return {
    today,
    chores: assignmentsBetween(
      dateTimeToUtc(addDays(today, -7), '00:00', ctx.household.timezone),
      dateTimeToUtc(addDays(today, 7), '23:59', ctx.household.timezone),
      subject.id,
    )
      .filter((chore) => chore.occurrenceKey.slice(0, 10) >= today || !['done', 'skipped'].includes(chore.status))
      .map((chore) => ({
        ...chore,
        choreTitle: chores.get(chore.choreId)?.title ?? 'Chore',
        description: chores.get(chore.choreId)?.description ?? null,
        subtasks: chores.get(chore.choreId)?.subtasks ?? [],
      })),
    events: displayEvents({ ...ctx, profile: { ...ctx.profile, ...subject } }, today, addDays(today, 14)).slice(0, 30),
    rewardsEnabled,
    rewards: rewardsEnabled && subject.role !== 'guest' ? rewardCatalog(ctx.household.id, false) : [],
    member: rewardsEnabled && subject.role !== 'guest'
      ? rewardMembers(ctx.household.id, subject.id)[0] ?? null
      : null,
  };
}
