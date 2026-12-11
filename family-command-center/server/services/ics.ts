import { get, run } from '../db.js';
import { newToken } from '../lib/ids.js';
import { addDays, localDate, nowIso } from '../lib/time.js';
import { occurrencesBetween } from './events.js';

/** Stable, revocable subscription token for read-only calendar feeds. */
export function feedToken(create = true): string | null {
  const row = get<{ value: string }>("SELECT value FROM meta WHERE key = 'feed_token'");
  if (row?.value) return row.value;
  if (!create) return null;
  const token = newToken().slice(0, 32);
  run("INSERT OR REPLACE INTO meta (key, value) VALUES ('feed_token', ?)", token);
  return token;
}

export function rotateFeedToken(): string {
  const token = newToken().slice(0, 32);
  run("INSERT OR REPLACE INTO meta (key, value) VALUES ('feed_token', ?)", token);
  return token;
}

function icsDate(iso: string): string {
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

function fold(line: string): string {
  if (line.length <= 74) return line;
  const chunks: string[] = [];
  let rest = line;
  while (rest.length > 74) {
    chunks.push(rest.slice(0, 74));
    rest = rest.slice(74);
  }
  chunks.push(rest);
  return chunks.join('\r\n ');
}

/**
 * One VEVENT per occurrence for the next year. Expanding server-side keeps the
 * feed predictable for Google/Apple/Outlook, which all handle plain events well.
 */
export function buildCalendar(tz: string, householdName: string): string {
  const today = localDate(nowIso(), tz);
  const occurrences = occurrencesBetween(addDays(today, -60), addDays(today, 365), tz);
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Family Command Center//Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(householdName)}`,
    `X-WR-TIMEZONE:${tz}`,
  ];
  for (const occ of occurrences) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${occ.occurrenceId}@family-command-center`,
      `DTSTAMP:${icsDate(nowIso())}`,
      occ.allDay ? `DTSTART;VALUE=DATE:${occ.occurrenceDate.replace(/-/g, '')}` : `DTSTART:${icsDate(occ.startsAt)}`,
      occ.allDay ? `DTEND;VALUE=DATE:${occ.occurrenceDate.replace(/-/g, '')}` : `DTEND:${icsDate(occ.endsAt)}`,
      `SUMMARY:${escapeText(occ.title)}`,
      occ.location ? `LOCATION:${escapeText(occ.location)}` : '',
      occ.description ? `DESCRIPTION:${escapeText(occ.description)}` : '',
      `CATEGORIES:${escapeText(occ.category)}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines
    .filter(Boolean)
    .map(fold)
    .join('\r\n');
}
