/**
 * Timezone-correct date helpers built only on Intl, so the server needs no
 * date library and no database of timezone rules beyond the OS's own.
 *
 * Storage convention:
 *  - Instants (event start/end, assignment due times) are stored as UTC ISO strings.
 *  - Calendar dates (all-day events, trip dates, bill due days) are stored as
 *    "YYYY-MM-DD" in the household's local timezone.
 * Recurrence is evaluated on local wall-clock dates, which is what keeps a
 * 9:00 AM weekly event at 9:00 AM across a daylight-saving change.
 */

export interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number; // 0 = Sunday
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatterCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatterCache.set(tz, f);
  }
  return f;
}

export function isValidTimezone(tz: string): boolean {
  try {
    formatter(tz).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function zonedParts(instant: Date | string, tz: string): ZonedParts {
  const date = typeof instant === 'string' ? new Date(instant) : instant;
  const parts = formatter(tz).formatToParts(date);
  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = Number(p.value);
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
    second: map.second,
    weekday: new Date(Date.UTC(map.year, map.month - 1, map.day)).getUTCDay(),
  };
}

function offsetMs(date: Date, tz: string): number {
  const p = zonedParts(date, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - date.getTime() + date.getMilliseconds();
}

/** Convert wall-clock parts in `tz` to a UTC instant (ISO string). */
export function zonedToUtc(
  parts: { year: number; month: number; day: number; hour?: number; minute?: number; second?: number },
  tz: string,
): string {
  const utcGuess = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour ?? 0,
    parts.minute ?? 0,
    parts.second ?? 0,
  );
  let ts = utcGuess - offsetMs(new Date(utcGuess), tz);
  const second = offsetMs(new Date(ts), tz);
  if (second !== utcGuess - ts) ts = utcGuess - second;
  return new Date(ts).toISOString();
}

export function localDate(instant: Date | string, tz: string): string {
  const p = zonedParts(instant, tz);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

export function localTime(instant: Date | string, tz: string): string {
  const p = zonedParts(instant, tz);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

export function localDateTimeIso(instant: Date | string, tz: string): string {
  const p = zonedParts(instant, tz);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** "YYYY-MM-DD" + "HH:mm" in a timezone → UTC ISO. */
export function dateTimeToUtc(date: string, time: string, tz: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return zonedToUtc({ year: y, month: m, day: d, hour: hh, minute: mm }, tz);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const targetMonth = m - 1 + months;
  const year = y + Math.floor(targetMonth / 12);
  const month = ((targetMonth % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${pad(year, 4)}-${pad(month + 1)}-${pad(Math.min(d, lastDay))}`;
}

export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function diffDays(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

export function compareDate(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function startOfWeek(date: string, weekStartsOn: 0 | 1 = 0): string {
  const wd = weekdayOf(date);
  const delta = (wd - weekStartsOn + 7) % 7;
  return addDays(date, -delta);
}

export function startOfMonth(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

export function endOfMonth(date: string): string {
  const [y, m] = date.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${pad(y, 4)}-${pad(m)}-${pad(lastDay)}`;
}

export function monthKey(date: string): string {
  return date.slice(0, 7);
}

/** Days in the month of `date`, used when clamping bill due days. */
export function daysInMonth(date: string): number {
  const [y, m] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Clamp a day-of-month into a given month. */
export function clampDayOfMonth(date: string, day: number): string {
  const [y, m] = date.split('-').map(Number);
  const clamped = Math.min(Math.max(day, 1), daysInMonth(date));
  return `${pad(y, 4)}-${pad(m)}-${pad(clamped)}`;
}

export function isTimeString(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function isDateString(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function formatMinutesAsLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round((minutes / 60) * 10) / 10;
  return `${hours} h`;
}

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0');
}
