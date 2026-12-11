import test from 'node:test';
import assert from 'node:assert/strict';
import { get, run } from '../server/db.js';
import { loadConfig } from '../server/config.js';
import { encryptCredentials } from '../server/lib/credentials.js';
import {
  importAllProviderCalendars,
  importedConnectionOccurrences,
  syncConnection,
} from '../server/services/calendar-connections.js';
import { setupHousehold, startServer } from './helpers.js';

test('one Google account imports all calendars, including read-only Holidays', async () => {
  const server = await startServer();
  await setupHousehold(server);
  const config = {
    ...loadConfig(),
    dataDir: server.dir,
    databasePath: `${server.dir}/test.db`,
    googleClientId: 'client',
    googleClientSecret: 'secret',
  };
  const household = get<{ id: string }>('SELECT id FROM household LIMIT 1')!;
  const now = new Date().toISOString();
  run(
    `INSERT INTO calendar_connections
       (id, household_id, provider, name, account_label, calendar_id, calendar_name, credentials, color,
        access_role, writable, enabled, created_at, updated_at)
     VALUES (?, ?, 'google', 'Primary', NULL, 'primary', 'Primary', ?, '#38bdf8', 'owner', 1, 1, ?, ?)`,
    'cal_primary',
    household.id,
    encryptCredentials({ accessToken: 'token', expiresAt: '2099-01-01T00:00:00.000Z' }, config),
    now,
    now,
  );

  const fetched: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request) => {
    const href = String(url);
    fetched.push(href);
    if (href.includes('/calendarList?')) {
      return new Response(
        JSON.stringify({
          items: [
            { id: 'me@example.com', summary: 'Me', accessRole: 'owner', primary: true },
            {
              id: 'family@group.calendar.google.com',
              summary: 'Family',
              accessRole: 'writer',
            },
            {
              id: 'en.usa#holiday@group.v.calendar.google.com',
              summary: 'Holidays in United States',
              accessRole: 'reader',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (href.includes('/events?')) {
      const holiday = href.includes('holiday');
      return new Response(
        JSON.stringify({
          items: [
            {
              id: holiday ? 'holiday-1' : 'event-1',
              iCalUID: holiday ? 'holiday-uid' : 'event-uid',
              status: 'confirmed',
              summary: holiday ? 'Thanksgiving' : 'Family dinner',
              ...(holiday
                ? { start: { date: '2026-11-26' }, end: { date: '2026-11-27' } }
                : {
                    start: { dateTime: '2026-11-20T18:00:00-07:00' },
                    end: { dateTime: '2026-11-20T19:00:00-07:00' },
                  }),
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected provider request: ${href}`);
  }) as typeof fetch;

  try {
    const connections = await importAllProviderCalendars('cal_primary', config);
    assert.equal(connections.length, 3);
    const byName = new Map(connections.map((connection) => [connection.name, connection]));
    assert.equal(byName.get('Family')?.writable, true);
    assert.equal(byName.get('Holidays in United States')?.writable, false);

    for (const connection of connections) {
      const sync = await syncConnection(connection.id, 'America/Denver', config);
      assert.equal(sync.ok, true, sync.message);
    }

    const imported = importedConnectionOccurrences('2026-11-01', '2026-11-30', 'America/Denver');
    const holiday = imported.find((event) => event.title === 'Thanksgiving');
    assert.ok(holiday);
    assert.equal(holiday?.writable, false);
    assert.ok(fetched.some((url) => url.includes('calendarList')));
  } finally {
    globalThis.fetch = originalFetch;
    await server.close();
  }
});
