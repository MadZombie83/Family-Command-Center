import type { ChoreAssignment, EventOccurrence } from './types.js';
import type { ChoreReward, RewardMember } from './rewards.js';
export interface TvViewer {
  id: string; displayName: string; avatar: string; color: string;
  role: string; needsSecret: boolean;
}
export interface TvChoreGroups<T> { dueToday: T[]; overdue: T[]; upcoming: T[] }

/**
 * One chore is one line. A daily chore left unfinished on several past days has
 * an occurrence for each of them, and one upcoming occurrence for each day
 * ahead; the personal TV view shows today's work, the most recent missed
 * occurrence of each chore and the next occurrence of each chore instead of
 * the same title over and over.
 */
export function groupTvChores<C extends Pick<ChoreAssignment, 'choreId' | 'occurrenceKey' | 'status'>>(
  chores: C[],
  today: string,
): TvChoreGroups<C> {
  const dueToday: C[] = [];
  const overdue = new Map<string, C>();
  const upcoming = new Map<string, C>();
  for (const chore of chores) {
    const day = chore.occurrenceKey.slice(0, 10);
    if (!today || day === today) {
      dueToday.push(chore);
      continue;
    }
    if (day > today) {
      const seen = upcoming.get(chore.choreId);
      if (!seen || chore.occurrenceKey < seen.occurrenceKey) upcoming.set(chore.choreId, chore);
      continue;
    }
    if (['done', 'skipped'].includes(chore.status)) continue;
    const seen = overdue.get(chore.choreId);
    if (!seen || chore.occurrenceKey > seen.occurrenceKey) overdue.set(chore.choreId, chore);
  }
  const byDate = (a: C, b: C) => a.occurrenceKey.localeCompare(b.occurrenceKey);
  return {
    dueToday,
    overdue: [...overdue.values()].sort(byDate),
    upcoming: [...upcoming.values()].sort(byDate),
  };
}

export interface TvPersonalData {
  today: string; chores: (ChoreAssignment & {description:string|null;subtasks:{id:string;title:string}[]})[]; events: Pick<EventOccurrence,'id'|'occurrenceId'|'occurrenceDate'|'title'|'startsAt'|'endsAt'|'allDay'|'location'|'category'>[];
  rewardsEnabled: boolean; rewards: ChoreReward[]; member: RewardMember | null;
}
