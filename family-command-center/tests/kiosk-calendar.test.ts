import test from 'node:test';
import assert from 'node:assert/strict';
import type { AuthContext } from '../server/auth/guards.js';
import { run } from '../server/db.js';
import { mergedCalendarOccurrences } from '../server/services/dashboard.js';
import { startServer, setupHousehold } from './helpers.js';

/**
 * The kiosk reads /api/dashboard, while the Calendar screen merges cached
 * connected/subscribed calendars on its own route. These checks keep a Google
 * (or ICS) occurrence visible on the wall display and keep duplicates single.
 */
test('kiosk dashboard shows cached connected calendars and de-duplicates them', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);

  const dashboard = await admin.json<{ today: string }>(await admin.get('/api/dashboard'));
  const today = dashboard.today;
  const now = new Date().toISOString();
  const at = (hour: number) => `${today}T${String(hour).padStart(2, '0')}:00:00.000Z`;

  // Two subscribed calendars carry the same event, as a shared Google event
  // plus its copied feed would. It must appear once, not twice.
  for (const [index, id] of ['gcal-primary', 'gcal-family'].entries()) {
    run(
      `INSERT INTO calendar_feeds (id,name,url,color,enabled,event_count,created_at,updated_at)
       VALUES (?,?,?,?,1,1,?,?)`,
      id,
      index === 0 ? 'Google · Primary' : 'Google · Family',
      `https://example.test/${id}.ics`,
      '#38bdf8',
      now,
      now,
    );
    run(
      `INSERT INTO calendar_feed_events (feed_id,uid,title,description,location,starts_at,ends_at,all_day,imported_at)
       VALUES (?,?,?,?,?,?,?,0,?)`,
      id,
      `uid-${index}`,
      'Dentist for everyone',
      null,
      'Main Street clinic',
      at(15),
      at(16),
      now,
    );
  }
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  run(
    `INSERT INTO calendar_feed_events (feed_id,uid,title,description,location,starts_at,ends_at,all_day,imported_at)
     VALUES ('gcal-primary','uid-tomorrow','Soccer practice',NULL,NULL,?,?,0,?)`,
    `${tomorrow}T19:00:00.000Z`,
    `${tomorrow}T20:00:00.000Z`,
    now,
  );

  const wall = await admin.json<{
    appointments: { title: string; occurrenceId: string }[];
    upcoming: { title: string; occurrenceId: string }[];
  }>(await admin.get('/api/dashboard'));

  const dentist = wall.appointments.filter((event) => event.title === 'Dentist for everyone');
  assert.equal(dentist.length, 1, 'one shared Google event appears once on the kiosk');
  assert.match(dentist[0]!.occurrenceId, /^feed:gcal-/, 'imported occurrences keep their calendar identity');
  assert.equal(wall.upcoming.filter((event) => event.title === 'Dentist for everyone').length, 0, 'today is not repeated in the week list');
  assert.ok(
    wall.upcoming.some((event) => event.title === 'Soccer practice'),
    'connected-calendar events beyond today reach the kiosk week list',
  );

  // A read-only view still needs a household session.
  const anonymous = await fetch(`${server.base}/api/dashboard`);
  assert.equal(anonymous.status, 401);
});

/**
 * A paired TV viewer never reaches /api/dashboard (the route refuses viewer
 * sessions), but the merged list is the household's whole calendar. Scoping it
 * to the profile's granted sources keeps that true even if a route changes.
 */
test('a paired TV viewer only sees the imported calendars granted to their profile', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const dashboard = await admin.json<{ today: string }>(await admin.get('/api/dashboard'));
  const today = dashboard.today;
  const now = new Date().toISOString();
  for (const [id, title] of [['gcal-parents', 'Parents only appointment'], ['gcal-school', 'School calendar event']]) {
    run(
      `INSERT INTO calendar_feeds (id,name,url,color,enabled,event_count,created_at,updated_at)
       VALUES (?,?,?,?,1,1,?,?)`,
      id,
      id,
      `https://example.test/${id}.ics`,
      '#38bdf8',
      now,
      now,
    );
    run(
      `INSERT INTO calendar_feed_events (feed_id,uid,title,description,location,starts_at,ends_at,all_day,imported_at)
       VALUES (?,?,?,NULL,NULL,?,?,0,?)`,
      id,
      `uid-${id}`,
      title,
      `${today}T19:00:00.000Z`,
      `${today}T20:00:00.000Z`,
      now,
    );
  }

  const viewer = (sources: string[]) =>
    ({ tvViewerMode: true, profile: { tvCalendarSources: sources } }) as unknown as AuthContext;
  const titles = (sources?: string[]) =>
    mergedCalendarOccurrences(today, today, 'America/Denver', sources ? viewer(sources) : undefined)
      .map((event) => event.title)
      .sort();

  assert.deepEqual(titles(), ['Parents only appointment', 'School calendar event'], 'the household still sees every source');
  assert.deepEqual(titles(['feed:gcal-school']), ['School calendar event'], 'the viewer only sees the granted source');
  assert.deepEqual(titles([]), [], 'a viewer without grants sees no imported calendar');
});
