import type {
  ChoreRecurrence,
  EventOccurrence,
  FamilyEvent,
  RecurrenceRule,
} from '../../shared/types.js';
import {
  addDays,
  addMonths,
  compareDate,
  dateTimeToUtc,
  daysInMonth,
  diffDays,
  localDate,
  localTime,
  weekdayOf,
} from '../lib/time.js';

const MAX_OCCURRENCES = 800;
const MAX_SCAN_DAYS = 750;

export interface EventExceptionRow {
  occurrence_date: string;
  action: string;
  payload: string | null;
}

/**
 * Local dates on which a recurring event occurs, between two inclusive local
 * dates. The series is anchored on the event's local start date so weekly
 * events stay on the same weekday and time across DST changes.
 */
export function eventDatesInRange(
  event: Pick<FamilyEvent, 'id' | 'startsAt' | 'recurrence'>,
  tz: string,
  windowStart: string,
  windowEnd: string,
): string[] {
  const rule = event.recurrence;
  const anchor = localDate(event.startsAt, tz);
  if (!rule) {
    return anchor >= windowStart && anchor <= windowEnd ? [anchor] : [];
  }
  const until = rule.until ?? null;
  const limit = rule.count ?? null;
  const out: string[] = [];
  let produced = 0;
  let guard = 0;

  const push = (date: string): boolean => {
    if (compareDate(date, anchor) < 0) return true;
    if (until && compareDate(date, until) > 0) return false;
    produced += 1;
    if (limit != null && produced > limit) return false;
    if (compareDate(date, windowStart) >= 0 && compareDate(date, windowEnd) <= 0) out.push(date);
    if (compareDate(date, windowEnd) > 0 && !limit) return false;
    return true;
  };

  if (rule.freq === 'WEEKLY') {
    const interval = Math.max(1, rule.interval || 1);
    const weekdays = rule.byweekday && rule.byweekday.length > 0 ? [...rule.byweekday].sort() : null;
    let cursor = anchor;
    while (guard++ < MAX_OCCURRENCES) {
      if (weekdays) {
        // Expand the week starting at cursor.
        const weekStart = addDays(cursor, -weekdayOf(cursor));
        let keepGoing = true;
        for (const wd of weekdays) {
          const date = addDays(weekStart, wd);
          if (compareDate(date, cursor) < 0) continue;
          if (!push(date)) {
            keepGoing = false;
            break;
          }
        }
        if (!keepGoing) break;
      } else if (!push(cursor)) {
        break;
      }
      if (compareDate(cursor, windowEnd) > 0 && (!until || compareDate(cursor, until) > 0)) break;
      cursor = addDays(cursor, 7 * interval);
      if (limit != null && produced >= limit) break;
    }
  } else if (rule.freq === 'DAILY') {
    const step = Math.max(1, rule.interval || 1);
    let cursor = anchor;
    while (guard++ < MAX_OCCURRENCES) {
      if (!push(cursor)) break;
      if (compareDate(cursor, windowEnd) > 0) break;
      if (limit != null && produced >= limit) break;
      cursor = addDays(cursor, step);
    }
  } else {
    // Monthly/yearly series stay anchored on the original day of the month
    // (Jan 31 → Feb 28 → Mar 31), rather than drifting to the 28th forever.
    const step = Math.max(1, rule.interval || 1);
    const monthsPerStep = rule.freq === 'MONTHLY' ? step : 12 * step;
    let k = 0;
    while (guard++ < MAX_OCCURRENCES) {
      const date = addMonths(anchor, k * monthsPerStep);
      if (!push(date)) break;
      if (compareDate(date, windowEnd) > 0) break;
      if (limit != null && produced >= limit) break;
      k += 1;
    }
  }
  return out;
}

export interface ExpandOptions {
  tz: string;
  windowStart: string; // local date
  windowEnd: string; // local date
  exceptions?: EventExceptionRow[];
}

export function expandEvent(event: FamilyEvent, options: ExpandOptions): EventOccurrence[] {
  const dates = eventDatesInRange(event, options.tz, options.windowStart, options.windowEnd);
  const startTime = localTime(event.startsAt, options.tz);
  const durationMs = Math.max(0, Date.parse(event.endsAt) - Date.parse(event.startsAt));
  const exceptions = new Map((options.exceptions ?? []).map((e) => [e.occurrence_date, e]));
  const out: EventOccurrence[] = [];
  for (const date of dates) {
    const exception = exceptions.get(date);
    if (exception?.action === 'cancelled') continue;
    const payload = exception?.payload ? (JSON.parse(exception.payload) as Partial<FamilyEvent>) : null;
    let startsAt: string;
    let endsAt: string;
    if (payload?.startsAt) {
      startsAt = payload.startsAt;
      endsAt = payload.endsAt ?? new Date(Date.parse(startsAt) + durationMs).toISOString();
    } else if (event.allDay) {
      startsAt = dateTimeToUtc(date, '00:00', options.tz);
      endsAt = dateTimeToUtc(date, '23:59', options.tz);
    } else {
      startsAt = dateTimeToUtc(date, startTime, options.tz);
      endsAt = new Date(Date.parse(startsAt) + durationMs).toISOString();
    }
    out.push({
      ...event,
      title: payload?.title ?? event.title,
      description: payload?.description ?? event.description,
      location: payload?.location ?? event.location,
      category: payload?.category ?? event.category,
      startsAt,
      endsAt,
      participantIds: payload?.participantIds ?? event.participantIds,
      occurrenceId: `${event.id}@${date}`,
      occurrenceDate: date,
      isRecurring: Boolean(event.recurrence),
      overridden: Boolean(exception),
    });
  }
  return out;
}

/** Local dates a chore is due inside an inclusive date window. */
export function choreDatesInRange(
  chore: { recurrence: ChoreRecurrence; createdAt: string },
  tz: string,
  windowStart: string,
  windowEnd: string,
): string[] {
  const rule = chore.recurrence;
  const anchor = localDate(chore.createdAt, tz);
  const interval = Math.max(1, rule.interval || 1);
  if (rule.freq === 'ONCE') {
    const date = rule.date ?? anchor;
    return date >= windowStart && date <= windowEnd ? [date] : [];
  }
  const out: string[] = [];
  let cursor = windowStart < anchor ? anchor : windowStart;
  const anchorDay = Number(anchor.slice(8, 10));
  let guard = 0;
  while (compareDate(cursor, windowEnd) <= 0 && guard++ < 400) {
    let matches = false;
    if (rule.freq === 'DAILY') {
      matches = diffDays(anchor, cursor) % interval === 0;
    } else if (rule.freq === 'WEEKLY') {
      const weekdays = rule.byweekday && rule.byweekday.length ? rule.byweekday : [weekdayOf(anchor)];
      const weeksApart = Math.floor(diffDays(anchor, cursor) / 7);
      matches = weekdays.includes(weekdayOf(cursor)) && weeksApart % interval === 0;
    } else if (rule.freq === 'MONTHLY') {
      const monthsApart =
        (Number(cursor.slice(0, 4)) - Number(anchor.slice(0, 4))) * 12 +
        (Number(cursor.slice(5, 7)) - Number(anchor.slice(5, 7)));
      matches = Number(cursor.slice(8, 10)) === anchorDay && monthsApart % interval === 0;
    }
    if (matches) out.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return out;
}

export function choreDueInstant(date: string, dueTime: string, tz: string): string {
  return dateTimeToUtc(date, dueTime, tz);
}

/** Bill due dates inside a window, clamped to the length of each month. */
export function billDatesInRange(
  bill: { dueDate: string; recurrence: string },
  windowStart: string,
  windowEnd: string,
): string[] {
  const anchor = bill.dueDate;
  const day = Number(anchor.slice(8, 10));
  const out: string[] = [];
  const pushClamped = (date: string) => {
    const [y, m] = date.split('-').map(Number);
    const clamped = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(
      Math.min(day, daysInMonth(date)),
    ).padStart(2, '0')}`;
    if (clamped >= windowStart && clamped <= windowEnd) out.push(clamped);
  };

  if (bill.recurrence === 'ONCE') {
    if (anchor >= windowStart && anchor <= windowEnd) out.push(anchor);
    return out;
  }
  if (bill.recurrence === 'WEEKLY') {
    let cursor = anchor;
    let guard = 0;
    while (cursor <= windowEnd && guard++ < 600) {
      if (cursor >= windowStart) out.push(cursor);
      cursor = addDays(cursor, 7);
    }
    return out;
  }
  const stepMonths = bill.recurrence === 'QUARTERLY' ? 3 : bill.recurrence === 'ANNUAL' ? 12 : 1;
  // Walk from the anchor month to the window rather than looping from year one.
  const monthsApart =
    (Number(windowStart.slice(0, 4)) - Number(anchor.slice(0, 4))) * 12 +
    (Number(windowStart.slice(5, 7)) - Number(anchor.slice(5, 7)));
  let k = Math.max(0, Math.floor(monthsApart / stepMonths) - 1);
  let guard = 0;
  while (guard++ < 120) {
    const periodDate = addMonths(anchor, k * stepMonths);
    if (periodDate > windowEnd) break;
    if (periodDate >= windowStart || periodDate.slice(0, 7) === windowStart.slice(0, 7)) pushClamped(periodDate);
    else if (periodDate < windowStart) {
      // The clamped day may still land inside the window for the boundary month.
      pushClamped(periodDate);
    }
    k += 1;
  }
  return Array.from(new Set(out)).sort();
}

export function recurrenceLabel(rule: RecurrenceRule | null): string {
  if (!rule) return 'Does not repeat';
  const every = rule.interval > 1 ? `every ${rule.interval} ` : '';
  switch (rule.freq) {
    case 'DAILY':
      return rule.interval > 1 ? `Every ${rule.interval} days` : 'Every day';
    case 'WEEKLY': {
      const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      if (rule.byweekday?.length) {
        return `Weekly on ${rule.byweekday.map((d) => names[d]).join(', ')}`;
      }
      return `Every ${every}week`.replace('every 1 ', '');
    }
    case 'MONTHLY':
      return rule.interval > 1 ? `Every ${rule.interval} months` : 'Monthly';
    case 'YEARLY':
      return rule.interval > 1 ? `Every ${rule.interval} years` : 'Yearly';
    default:
      return 'Repeats';
  }
}
