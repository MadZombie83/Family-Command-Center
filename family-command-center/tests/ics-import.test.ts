import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarName, expandFeed, parseIcs } from '../server/services/ics-import.js';
import { normalizeFeedUrl } from '../server/services/calendar-feeds.js';

const TZ = 'America/Denver';

const FEED = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Example School//Calendar//EN',
  'X-WR-CALNAME:Lincoln Elementary',
  'BEGIN:VEVENT',
  'UID:school-run@example.com',
  'DTSTART;TZID=America/Denver:20261116T074500',
  'DTEND;TZID=America/Denver:20261116T082000',
  'SUMMARY:School run\\, drop off',
  'LOCATION:Lincoln Elementary',
  'DESCRIPTION:Meet at the side gate. Bring the reading folder and the',
  '  permission slip.',
  'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=5',
  'EXDATE;TZID=America/Denver:20261118T074500',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:holiday@example.com',
  'DTSTART;VALUE=DATE:20261224',
  'DTEND;VALUE=DATE:20261227',
  'SUMMARY:Christmas break',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:cancelled@example.com',
  'DTSTART:20261120T180000Z',
  'SUMMARY:Cancelled practice',
  'STATUS:CANCELLED',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

test('an ICS feed is read into local events, skipping cancelled ones', () => {
  const events = parseIcs(FEED, TZ);
  assert.equal(events.length, 2);

  const school = events.find((event) => event.uid === 'school-run@example.com');
  assert.ok(school);
  assert.equal(school.title, 'School run, drop off');
  assert.equal(school.location, 'Lincoln Elementary');
  assert.match(school.description ?? '', /permission slip/);
  assert.equal(school.allDay, false);
  assert.equal(school.startDate, '2026-11-16');
  assert.equal(school.startTime, '07:45');
  assert.equal(school.durationMinutes, 35);
  assert.deepEqual(school.rule, { freq: 'WEEKLY', interval: 1, count: 5, byweekday: [1, 2, 3, 4, 5] });
  assert.deepEqual(school.exdates, ['2026-11-18']);

  const holiday = events.find((event) => event.uid === 'holiday@example.com');
  assert.ok(holiday);
  assert.equal(holiday.allDay, true);
  assert.equal(holiday.startDate, '2026-12-24');
  // DTEND is exclusive: three whole days, 24th to 26th.
  assert.equal(holiday.days, 3);
});

test('weekly recurrence keeps the wall clock and honours EXDATE', () => {
  const events = parseIcs(FEED, TZ);
  const occurrences = expandFeed(events, TZ, '2026-11-01', '2026-12-31');
  const school = occurrences.filter((occurrence) => occurrence.uid.startsWith('school-run@'));
  assert.deepEqual(
    school.map((occurrence) => occurrence.occurrenceDate),
    ['2026-11-16', '2026-11-17', '2026-11-19', '2026-11-20'],
  );
  for (const occurrence of school) {
    const local = new Intl.DateTimeFormat('en-GB', {
      timeZone: TZ,
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(occurrence.startsAt));
    assert.equal(local, '07:45');
  }
  assert.equal(Date.parse(school[0]!.endsAt) - Date.parse(school[0]!.startsAt), 35 * 60_000);

  const holiday = occurrences.find((occurrence) => occurrence.uid.startsWith('holiday@'));
  assert.ok(holiday);
  assert.equal(holiday.occurrenceDate, '2026-12-24');
  assert.equal(holiday.allDay, true);
  const end = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(holiday.endsAt));
  assert.equal(end, '23:59');
});

test('an address that is not a calendar is rejected', () => {
  assert.throws(() => parseIcs('<html><body>Not found</body></html>', TZ), /iCalendar/);
});

test('monthly and yearly rules land on the same day of the month', () => {
  const text = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:rent@example.com',
    'DTSTART;VALUE=DATE:20260131',
    'SUMMARY:Rent review',
    'RRULE:FREQ=MONTHLY;COUNT=4',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:birthday@example.com',
    'DTSTART;VALUE=DATE:20260410',
    'SUMMARY:Grandma birthday',
    'RRULE:FREQ=YEARLY;COUNT=2',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\n');
  const events = parseIcs(text, TZ);
  const occurrences = expandFeed(events, TZ, '2026-01-01', '2027-12-31');
  assert.deepEqual(
    occurrences.filter((o) => o.uid.startsWith('rent@')).map((o) => o.occurrenceDate),
    ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'],
  );
  assert.deepEqual(
    occurrences.filter((o) => o.uid.startsWith('birthday@')).map((o) => o.occurrenceDate),
    ['2026-04-10', '2027-04-10'],
  );
});

test('feed addresses are normalised and named from the file', () => {
  assert.equal(normalizeFeedUrl('webcal://example.com/family.ics'), 'https://example.com/family.ics');
  assert.equal(normalizeFeedUrl('  https://example.com/a.ics  '), 'https://example.com/a.ics');
  assert.throws(() => normalizeFeedUrl('file:///etc/passwd'), /http/);
  assert.equal(calendarName(FEED), 'Lincoln Elementary');
  assert.equal(calendarName('BEGIN:VCALENDAR\nEND:VCALENDAR'), null);
});
