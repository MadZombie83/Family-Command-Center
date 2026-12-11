import type { RecurrenceRule } from '../../shared/types.js';
import {
  addDays,
  addMonths,
  compareDate,
  dateTimeToUtc,
  diffDays,
  isValidTimezone,
  localDate,
  localTime,
  zonedToUtc,
} from '../lib/time.js';

/**
 * A small iCalendar reader, for the read-only side of calendar integration.
 *
 * Feeds are imported into our own tables rather than read at request time, so a
 * subscribed calendar keeps working when the source is unreachable (or when the
 * household network is offline). Only what a family schedule needs is supported:
 * single events, all-day events, the four common RRULE frequencies, EXDATE and
 * cancelled events. VTODO, VALARM, attachments and HTML descriptions are ignored
 * on purpose, so nothing unusual in a third-party feed can reach a screen.
 */

const MAX_INSTANCES_PER_EVENT = 400;
const MAX_SERIES_ITERATIONS = 1600;
const HORIZON_PAST_DAYS = 120;
const HORIZON_FUTURE_DAYS = 540;

export interface FeedEvent {
  uid: string;
  title: string;
  description: string | null;
  location: string | null;
  allDay: boolean;
  /** Local (household) date of the first occurrence. */
  startDate: string;
  /** Wall-clock start time, HH:mm. "00:00" for all-day events. */
  startTime: string;
  /** Minutes from start to end, for timed events. */
  durationMinutes: number;
  /** Inclusive number of days, for all-day events. */
  days: number;
  rule: RecurrenceRule | null;
  exdates: string[];
}

export interface FeedOccurrence {
  uid: string;
  title: string;
  description: string | null;
  location: string | null;
  allDay: boolean;
  startsAt: string;
  endsAt: string;
  occurrenceDate: string;
}

interface IcsProperty {
  name: string;
  params: Record<string, string>;
  value: string;
}

function unfold(text: string): string[] {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const out: string[] = [];
  for (const line of lines) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && out.length > 0) {
      out[out.length - 1] += line.slice(1);
    } else {
      out.push(line);
    }
  }
  return out;
}

function splitProperty(line: string): IcsProperty | null {
  let inQuotes = false;
  let colon = -1;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') inQuotes = !inQuotes;
    else if (char === ':' && !inQuotes) {
      colon = i;
      break;
    }
  }
  if (colon < 0) return null;
  const [rawName, ...paramParts] = line.slice(0, colon).split(';');
  const params: Record<string, string> = {};
  for (const part of paramParts) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    params[part.slice(0, eq).trim().toUpperCase()] = part
      .slice(eq + 1)
      .trim()
      .replace(/^"(.*)"$/, '$1');
  }
  return { name: rawName.trim().toUpperCase(), params, value: line.slice(colon + 1) };
}

function unescapeText(value: string): string {
  return value
    .replace(/\\[nN]/g, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

interface IcsDate {
  /** Household-local date, YYYY-MM-DD. */
  date: string;
  /** Household-local time, HH:mm. */
  time: string;
  /** Absolute instant when the value carried a zone, else null. */
  instant: string | null;
  allDay: boolean;
}

function parseIcsDate(raw: string, params: Record<string, string>, tz: string): IcsDate | null {
  const value = raw.trim();
  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  if (dateOnly) {
    return { date: `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`, time: '00:00', instant: null, allDay: true };
  }
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/.exec(value);
  if (!match) return null;
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  const time = `${match[4]}:${match[5]}`;
  const parts = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6] ?? '0'),
  };
  if (match[7] === 'Z') {
    const instant = new Date(
      Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second),
    ).toISOString();
    return { date: localDate(instant, tz), time: localTime(instant, tz), instant, allDay: false };
  }
  const declared = params.TZID && isValidTimezone(params.TZID) ? params.TZID : tz;
  const instant = zonedToUtc(parts, declared);
  return { date: localDate(instant, tz), time: localTime(instant, tz), instant, allDay: false };
}

function parseDurationMinutes(raw: string): number | null {
  const match = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(raw.trim());
  if (!match) return null;
  const weeks = Number(match[2] ?? 0);
  const days = Number(match[3] ?? 0);
  const hours = Number(match[4] ?? 0);
  const minutes = Number(match[5] ?? 0);
  const seconds = Number(match[6] ?? 0);
  return weeks * 7 * 1440 + days * 1440 + hours * 60 + minutes + Math.round(seconds / 60);
}

const WEEKDAYS: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

function parseRule(raw: string, tz: string): RecurrenceRule | null {
  const parts = new Map<string, string>();
  for (const chunk of raw.split(';')) {
    const eq = chunk.indexOf('=');
    if (eq < 0) continue;
    parts.set(chunk.slice(0, eq).trim().toUpperCase(), chunk.slice(eq + 1).trim());
  }
  const freq = parts.get('FREQ')?.toUpperCase();
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY' && freq !== 'YEARLY') return null;
  const interval = Math.min(52, Math.max(1, Number(parts.get('INTERVAL') ?? '1') || 1));
  const rule: RecurrenceRule = { freq, interval };
  const count = Number(parts.get('COUNT') ?? '');
  if (Number.isFinite(count) && count > 0) rule.count = Math.min(500, Math.floor(count));
  const untilRaw = parts.get('UNTIL');
  if (untilRaw) {
    const until = parseIcsDate(untilRaw, {}, tz);
    if (until) rule.until = until.date;
  }
  const byday = parts.get('BYDAY');
  if (byday && freq === 'WEEKLY') {
    const days = byday
      .split(',')
      .map((token) => WEEKDAYS[token.replace(/^[+-]?\d+/, '').toUpperCase()])
      .filter((day): day is number => typeof day === 'number');
    if (days.length > 0) rule.byweekday = [...new Set(days)].sort();
  }
  return rule;
}

function parseExdates(property: IcsProperty, tz: string): string[] {
  return property.value
    .split(',')
    .map((part) => parseIcsDate(part, property.params, tz))
    .filter((parsed): parsed is IcsDate => Boolean(parsed))
    .map((parsed) => parsed.date);
}

function first(properties: Map<string, IcsProperty[]>, name: string): IcsProperty | undefined {
  return properties.get(name)?.[0];
}

function eventFromProperties(properties: Map<string, IcsProperty[]>, tz: string): FeedEvent | null {
  const startProp = first(properties, 'DTSTART');
  if (!startProp) return null;
  const start = parseIcsDate(startProp.value, startProp.params, tz);
  if (!start) return null;
  if (first(properties, 'STATUS')?.value.trim().toUpperCase() === 'CANCELLED') return null;

  const title = unescapeText(first(properties, 'SUMMARY')?.value ?? '') || 'Busy';
  const description = first(properties, 'DESCRIPTION');
  const location = first(properties, 'LOCATION');

  let allDay = start.allDay;
  let days = 1;
  let durationMinutes = 60;

  const endProp = first(properties, 'DTEND');
  const end = endProp ? parseIcsDate(endProp.value, endProp.params, tz) : null;
  if (allDay) {
    if (end && !end.allDay) allDay = false;
    else if (end) {
      // iCalendar DTEND is exclusive for all-day events.
      days = Math.max(1, diffDays(start.date, end.date));
    }
  }
  if (!allDay) {
    if (end) {
      const startInstant = start.instant ?? dateTimeToUtc(start.date, start.time, tz);
      const endInstant = end.instant ?? dateTimeToUtc(end.date, end.time, tz);
      const minutes = Math.round((Date.parse(endInstant) - Date.parse(startInstant)) / 60_000);
      if (Number.isFinite(minutes) && minutes > 0) durationMinutes = minutes;
    } else {
      const duration = first(properties, 'DURATION');
      const parsed = duration ? parseDurationMinutes(duration.value) : null;
      if (parsed && parsed > 0) durationMinutes = parsed;
    }
  }

  const ruleProp = first(properties, 'RRULE');
  const rule = ruleProp ? parseRule(ruleProp.value, tz) : null;
  const exdates = (properties.get('EXDATE') ?? []).flatMap((property) => parseExdates(property, tz));

  const uid = first(properties, 'UID')?.value.trim() || `${title}:${start.date}:${start.time}`;

  return {
    uid: uid.slice(0, 300),
    title: title.slice(0, 160),
    description: description ? unescapeText(description.value).slice(0, 2000) : null,
    location: location ? unescapeText(location.value).slice(0, 200) : null,
    allDay,
    startDate: start.date,
    startTime: start.time,
    durationMinutes,
    days,
    rule,
    exdates,
  };
}

/** The feed's own name (X-WR-CALNAME), when it publishes one. */
export function calendarName(text: string): string | null {
  const match = /^X-WR-CALNAME:(.*)$/im.exec(text.replace(/\r\n/g, '\n'));
  const raw = match?.[1];
  if (!raw) return null;
  const value = unescapeText(raw).replace(/[\r\n]+/g, ' ').trim();
  return value ? value.slice(0, 60) : null;
}

export function parseIcs(text: string, tz: string): FeedEvent[] {
  if (!/BEGIN:VCALENDAR/i.test(text)) {
    throw new Error('That address did not return an iCalendar (.ics) file');
  }
  const lines = unfold(text);
  const events: FeedEvent[] = [];
  let current: Map<string, IcsProperty[]> | null = null;

  for (const line of lines) {
    const property = splitProperty(line);
    if (!property) continue;
    if (property.name === 'BEGIN' && property.value.trim().toUpperCase() === 'VEVENT') {
      current = new Map();
      continue;
    }
    if (property.name === 'END' && property.value.trim().toUpperCase() === 'VEVENT') {
      if (current) {
        const event = eventFromProperties(current, tz);
        if (event) events.push(event);
      }
      current = null;
      continue;
    }
    if (!current) continue;
    const existing = current.get(property.name);
    if (existing) existing.push(property);
    else current.set(property.name, [property]);
    if (events.length >= 4000) break;
  }
  return events;
}

/** Local dates on which a feed event occurs inside the window. */
function seriesDates(event: FeedEvent, windowStart: string, windowEnd: string): string[] {
  const anchor = event.startDate;
  const rule = event.rule;
  const excluded = new Set(event.exdates);
  const dates: string[] = [];
  const limit = rule?.count ?? null;
  const until = rule?.until ?? null;
  let produced = 0;
  let guard = 0;

  const consider = (date: string): boolean => {
    if (compareDate(date, anchor) < 0) return true;
    if (until && compareDate(date, until) > 0) return false;
    produced += 1;
    if (limit != null && produced > limit) return false;
    if (!excluded.has(date) && compareDate(date, windowStart) >= 0 && compareDate(date, windowEnd) <= 0) {
      dates.push(date);
    }
    return dates.length < MAX_INSTANCES_PER_EVENT;
  };

  if (!rule) {
    if (compareDate(anchor, windowStart) >= 0 && compareDate(anchor, windowEnd) <= 0 && !excluded.has(anchor)) {
      dates.push(anchor);
    }
    return dates;
  }

  if (rule.freq === 'DAILY') {
    const step = Math.max(1, rule.interval);
    let cursor = anchor;
    while (guard++ < MAX_SERIES_ITERATIONS) {
      if (!consider(cursor)) break;
      if (compareDate(cursor, windowEnd) > 0) break;
      if (limit != null && produced >= limit) break;
      cursor = addDays(cursor, step);
    }
  } else if (rule.freq === 'WEEKLY') {
    const step = Math.max(1, rule.interval);
    const weekdays = rule.byweekday && rule.byweekday.length > 0 ? rule.byweekday : null;
    let cursor = anchor;
    while (guard++ < MAX_SERIES_ITERATIONS) {
      if (weekdays) {
        const weekStart = addDays(cursor, -new Date(`${cursor}T00:00:00Z`).getUTCDay());
        let keepGoing = true;
        for (const weekday of weekdays) {
          const date = addDays(weekStart, weekday);
          if (compareDate(date, cursor) < 0) continue;
          if (!consider(date)) {
            keepGoing = false;
            break;
          }
        }
        if (!keepGoing) break;
      } else if (!consider(cursor)) {
        break;
      }
      if (compareDate(cursor, windowEnd) > 0) break;
      if (limit != null && produced >= limit) break;
      cursor = addDays(cursor, 7 * step);
    }
  } else if (rule.freq === 'MONTHLY') {
    const step = Math.max(1, rule.interval);
    let index = 0;
    while (guard++ < MAX_SERIES_ITERATIONS) {
      const date = addMonths(anchor, index * step);
      if (!consider(date)) break;
      if (compareDate(date, windowEnd) > 0) break;
      if (limit != null && produced >= limit) break;
      index += 1;
    }
  } else {
    let index = 0;
    while (guard++ < MAX_SERIES_ITERATIONS) {
      const date = addMonths(anchor, index * 12 * Math.max(1, rule.interval));
      if (!consider(date)) break;
      if (compareDate(date, windowEnd) > 0) break;
      if (limit != null && produced >= limit) break;
      index += 1;
    }
  }

  return dates;
}

/**
 * Expand parsed events into concrete occurrences. Recurrence is anchored on the
 * household wall clock, so a 7:00 PM class stays at 7:00 PM across a DST change,
 * exactly like events created in the app.
 */
export function expandFeed(
  events: FeedEvent[],
  tz: string,
  windowStart: string,
  windowEnd: string,
): FeedOccurrence[] {
  const out: FeedOccurrence[] = [];
  const start = addDays(windowStart, -HORIZON_PAST_DAYS);
  const end = addDays(windowEnd, HORIZON_FUTURE_DAYS);
  for (const event of events) {
    for (const date of seriesDates(event, start, end)) {
      const startsAt = event.allDay
        ? dateTimeToUtc(date, '00:00', tz)
        : dateTimeToUtc(date, event.startTime, tz);
      const endsAt = event.allDay
        ? dateTimeToUtc(addDays(date, Math.max(0, event.days - 1)), '23:59', tz)
        : new Date(Date.parse(startsAt) + event.durationMinutes * 60_000).toISOString();
      out.push({
        uid: `${event.uid}#${date}`,
        title: event.title,
        description: event.description,
        location: event.location,
        allDay: event.allDay,
        startsAt,
        endsAt,
        occurrenceDate: date,
      });
    }
  }
  return out;
}
