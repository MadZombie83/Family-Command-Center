import assert from 'node:assert/strict';
import test from 'node:test';
import { groupTvChores } from '../shared/tv-profiles.js';
import type { AssignmentStatus } from '../shared/types.js';

type Row = { choreId: string; occurrenceKey: string; status: AssignmentStatus };

const row = (choreId: string, day: string, status: AssignmentStatus = 'todo'): Row => ({
  choreId,
  occurrenceKey: `${day}|profile-1`,
  status,
});

test('a daily chore missed on several past days is listed once', () => {
  const chores = [
    row('beds', '2026-11-17'),
    row('beds', '2026-11-18'),
    row('beds', '2026-11-19'),
    row('beds', '2026-11-20'),
    row('beds', '2026-11-21'),
    row('beds', '2026-11-22'),
    row('beds', '2026-11-23'),
    row('dishes', '2026-11-22'),
    row('dishes', '2026-11-23'),
  ];
  const grouped = groupTvChores(chores, '2026-11-23');
  assert.deepEqual(grouped.dueToday.map((chore) => chore.choreId), ['beds', 'dishes']);
  assert.deepEqual(
    grouped.overdue.map((chore) => `${chore.choreId}@${chore.occurrenceKey}`),
    ['beds@2026-11-22|profile-1', 'dishes@2026-11-22|profile-1'],
  );
});

test('completed past chores and upcoming repeats collapse per chore', () => {
  const chores = [
    row('beds', '2026-11-21', 'done'),
    row('beds', '2026-11-22', 'skipped'),
    row('beds', '2026-11-24'),
    row('beds', '2026-11-25'),
    row('beds', '2026-11-26'),
    row('trash', '2026-11-26'),
    row('trash', '2026-11-27'),
  ];
  const grouped = groupTvChores(chores, '2026-11-23');
  assert.deepEqual(grouped.overdue, []);
  assert.deepEqual(
    grouped.upcoming.map((chore) => chore.occurrenceKey),
    ['2026-11-24|profile-1', '2026-11-26|profile-1'],
  );
});
