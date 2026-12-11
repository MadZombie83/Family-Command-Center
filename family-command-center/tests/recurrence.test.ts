import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  addMonths,
  dateTimeToUtc,
  localDate,
  localTime,
  weekdayOf,
  zonedToUtc,
  clampDayOfMonth,
  isValidTimezone,
  startOfWeek,
} from '../server/lib/time.js';
import { billDatesInRange, choreDatesInRange, eventDatesInRange } from '../server/services/recurrence.js';
import { expandEvent } from '../server/services/recurrence.js';
import type { FamilyEvent } from '../shared/types.js';

const DENVER = 'America/Denver';

test('zonedToUtc converts wall clock to UTC with the right offset', () => {
  // Early March is still standard time in Denver (UTC-7).
  assert.equal(dateTimeToUtc('2026-03-01', '09:00', DENVER), '2026-03-01T16:00:00.000Z');
  // Mid-March is daylight time (UTC-6).
  assert.equal(dateTimeToUtc('2026-03-15', '09:00', DENVER), '2026-03-15T15:00:00.000Z');
  assert.equal(isValidTimezone('America/Denver'), true);
  assert.equal(isValidTimezone('Mars/Olympus_Mons'), false);
});

test('weekly event keeps its local time across the DST change', () => {
  const start = dateTimeToUtc('2026-03-01', '09:00', DENVER);
  const event: Pick<FamilyEvent, 'id' | 'startsAt' | 'recurrence'> = {
    id: 'evt_1',
    startsAt: start,
    recurrence: { freq: 'WEEKLY', interval: 1, byweekday: [0] },
  };
  const dates = eventDatesInRange(event, DENVER, '2026-03-01', '2026-03-22');
  assert.deepEqual(dates, ['2026-03-01', '2026-03-08', '2026-03-15', '2026-03-22']);
  const full: FamilyEvent = {
    id: 'evt_1',
    title: 'Sunday breakfast',
    description: null,
    location: null,
    startsAt: start,
    endsAt: dateTimeToUtc('2026-03-01', '10:00', DENVER),
    allDay: false,
    category: 'family',
    createdBy: 'p1',
    participantIds: [],
    recurrence: { freq: 'WEEKLY', interval: 1, byweekday: [0] },
    seriesId: 'evt_1',
    status: 'confirmed',
    invitees: [],
    reminders: [],
    tripId: null,
    createdAt: start,
    updatedAt: start,
    version: 1,
  };
  const occurrences = expandEvent(full, { tz: DENVER, windowStart: '2026-03-01', windowEnd: '2026-03-22' });
  for (const occ of occurrences) {
    assert.equal(localTime(occ.startsAt, DENVER), '09:00', `occurrence on ${occ.occurrenceDate}`);
  }
  // Durations survive DST too (still one hour long).
  for (const occ of occurrences) {
    const minutes = (Date.parse(occ.endsAt) - Date.parse(occ.startsAt)) / 60000;
    assert.equal(minutes, 60);
  }
});

test('monthly recurrence skips months without the anchor day sensibly', () => {
  const dates = eventDatesInRange(
    { id: 'e', startsAt: dateTimeToUtc('2026-01-31', '12:00', DENVER), recurrence: { freq: 'MONTHLY', interval: 1 } },
    DENVER,
    '2026-01-01',
    '2026-05-31',
  );
  assert.deepEqual(dates, ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
});

test('recurrence count and until limits are respected', () => {
  const base = {
    id: 'e',
    startsAt: dateTimeToUtc('2026-01-05', '08:00', DENVER),
  };
  const dates = eventDatesInRange(
    { ...base, recurrence: { freq: 'DAILY', interval: 1, count: 3 } },
    DENVER,
    '2026-01-01',
    '2026-02-01',
  );
  assert.deepEqual(dates, ['2026-01-05', '2026-01-06', '2026-01-07']);
  const until = eventDatesInRange(
    { ...base, recurrence: { freq: 'DAILY', interval: 2, until: '2026-01-09' } },
    DENVER,
    '2026-01-01',
    '2026-02-01',
  );
  assert.deepEqual(until, ['2026-01-05', '2026-01-07', '2026-01-09']);
});

test('cancelled and overridden occurrences are applied', () => {
  const start = dateTimeToUtc('2026-05-04', '18:00', DENVER);
  const event: FamilyEvent = {
    id: 'evt_2',
    title: 'Soccer',
    description: null,
    location: 'Field',
    startsAt: start,
    endsAt: dateTimeToUtc('2026-05-04', '19:00', DENVER),
    allDay: false,
    category: 'sports',
    createdBy: 'p1',
    participantIds: [],
    recurrence: { freq: 'WEEKLY', interval: 1, byweekday: [1] },
    seriesId: 'evt_2',
    status: 'confirmed',
    invitees: [],
    reminders: [],
    tripId: null,
    createdAt: start,
    updatedAt: start,
    version: 1,
  };
  const occurrences = expandEvent(event, {
    tz: DENVER,
    windowStart: '2026-05-01',
    windowEnd: '2026-05-31',
    exceptions: [
      { occurrence_date: '2026-05-11', action: 'cancelled', payload: null },
      {
        occurrence_date: '2026-05-18',
        action: 'modified',
        payload: JSON.stringify({ title: 'Soccer (away)', startsAt: dateTimeToUtc('2026-05-18', '20:00', DENVER) }),
      },
    ],
  });
  assert.equal(occurrences.length, 3);
  assert.equal(occurrences.some((o) => o.occurrenceDate === '2026-05-11'), false);
  const moved = occurrences.find((o) => o.occurrenceDate === '2026-05-18');
  assert.equal(moved?.title, 'Soccer (away)');
  assert.equal(localTime(moved!.startsAt, DENVER), '20:00');
});

test('bill due days clamp to short months and quarterly/annual steps work', () => {
  const monthly = billDatesInRange({ dueDate: '2026-01-31', recurrence: 'MONTHLY' }, '2026-02-01', '2026-03-31');
  assert.deepEqual(monthly, ['2026-02-28', '2026-03-31']);
  const quarterly = billDatesInRange({ dueDate: '2026-01-15', recurrence: 'QUARTERLY' }, '2026-01-01', '2026-12-31');
  assert.deepEqual(quarterly, ['2026-01-15', '2026-04-15', '2026-07-15', '2026-10-15']);
  const annual = billDatesInRange({ dueDate: '2025-06-01', recurrence: 'ANNUAL' }, '2026-01-01', '2026-12-31');
  assert.deepEqual(annual, ['2026-06-01']);
  assert.equal(clampDayOfMonth('2026-02-10', 31), '2026-02-28');
});

test('chore schedules produce the expected due dates', () => {
  const daily = choreDatesInRange(
    {
      createdAt: dateTimeToUtc('2026-01-01', '08:00', DENVER),
      recurrence: { freq: 'DAILY', interval: 1, dueTime: '17:00' },
    },
    DENVER,
    '2026-01-01',
    '2026-01-03',
  );
  assert.deepEqual(daily, ['2026-01-01', '2026-01-02', '2026-01-03']);

  const weekly = choreDatesInRange(
    {
      createdAt: dateTimeToUtc('2026-01-05', '08:00', DENVER),
      recurrence: { freq: 'WEEKLY', interval: 1, byweekday: [2, 6], dueTime: '10:00' },
    },
    DENVER,
    '2026-01-05',
    '2026-01-18',
  );
  // 2026-01-06 is a Tuesday (2) and 2026-01-10 a Saturday (6).
  assert.deepEqual(weekly, ['2026-01-06', '2026-01-10', '2026-01-13', '2026-01-17']);
  assert.equal(weekdayOf('2026-01-06'), 2);
  assert.equal(weekdayOf('2026-01-10'), 6);
});

test('date arithmetic helpers are stable', () => {
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(startOfWeek('2026-01-07', 0), '2026-01-04');
  assert.equal(localDate(zonedToUtc({ year: 2026, month: 1, day: 1, hour: 0 }, DENVER), DENVER), '2026-01-01');
});
