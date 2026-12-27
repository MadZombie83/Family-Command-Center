import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { client, login, setupHousehold, startServer } from './helpers.js';

async function fakeCaldav() {
  const requests: { method: string; url: string; body: string }[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      requests.push({ method: req.method ?? '', url: req.url ?? '', body });
      if (req.method === 'PROPFIND' || req.method === 'REPORT') {
        res.writeHead(207, { 'content-type': 'application/xml' });
        res.end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"/>');
        return;
      }
      if (req.method === 'PUT') {
        res.writeHead(201, { etag: '"test-etag"' });
        res.end();
        return;
      }
      if (req.method === 'DELETE') {
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/calendar' });
      res.end('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('fake CalDAV did not bind');
  return { server, url: `http://127.0.0.1:${address.port}/calendar/`, requests };
}

test('CalDAV connections write through and children can only add', async () => {
  const fake = await fakeCaldav();
  const server = await startServer();
  try {
    const { admin } = await setupHousehold(server);
    const created = await admin.post('/api/calendar/connections/caldav', {
      name: 'Family CalDAV',
      url: fake.url,
      username: 'parent',
      password: 'app-password',
    });
    assert.equal(created.status, 201);
    const connection = (await admin.json<any>(created)).connection;
    assert.equal(connection.provider, 'caldav');
    assert.equal(connection.writable, true);
    assert.ok(fake.requests.some((request) => request.method === 'PROPFIND'));

    const childProfile = await admin.json<any>(
      await admin.post('/api/profiles', { displayName: 'Kid', role: 'child', pin: '2468', avatar: '👧' }),
    );
    const child = await login(server, childProfile.profile.id, '2468');

    const event = await child.client.post('/api/events', {
      title: 'Practice',
      date: '2026-11-20',
      startTime: '16:00',
      endTime: '17:00',
      connectionId: connection.id,
    });
    assert.equal(event.status, 201);
    const eventBody = await child.client.json<any>(event);
    assert.ok(fake.requests.some((request) => request.method === 'PUT'));
    assert.match(fake.requests.find((request) => request.method === 'PUT')!.body, /SUMMARY:Practice/);

    const changes = await child.client.patch(`/api/events/${eventBody.event.id}`, { title: 'Changed' });
    assert.equal(changes.status, 403);
    const removal = await child.client.del(`/api/events/${eventBody.event.id}`);
    assert.equal(removal.status, 403);

    const parentRemoval = await admin.del(`/api/events/${eventBody.event.id}`);
    assert.equal(parentRemoval.status, 200);
    assert.ok(fake.requests.some((request) => request.method === 'DELETE'));

    const list = await admin.json<any>(await admin.get('/api/calendar/connections'));
    assert.equal(list.connections.length, 1);
    assert.equal(list.connections[0].name, 'Family CalDAV');
    assert.equal(list.connections[0].accountLabel, 'parent');
  } finally {
    await server.close();
    await new Promise<void>((resolve) => fake.server.close(() => resolve()));
  }
});

test('parents can connect by default and children can be granted access', async () => {
  const fake = await fakeCaldav();
  const server = await startServer();
  try {
    const { admin } = await setupHousehold(server);
    const parentProfile = await admin.json<any>(
      await admin.post('/api/profiles', { displayName: 'Parent', role: 'parent', pin: '1357', avatar: '👩' }),
    );
    const childProfile = await admin.json<any>(
      await admin.post('/api/profiles', { displayName: 'Kid', role: 'child', pin: '2468', avatar: '👧' }),
    );
    const parent = await login(server, parentProfile.profile.id, '1357');
    const child = await login(server, childProfile.profile.id, '2468');

    const created = await parent.client.post('/api/calendar/connections/caldav', {
      name: 'Parent calendar',
      url: fake.url,
      username: 'parent',
      password: 'app-password',
    });
    assert.equal(created.status, 201);
    const connection = (await parent.client.json<any>(created)).connection;
    assert.equal(connection.provider, 'caldav');

    const denied = await child.client.post('/api/calendar/connections/caldav', {
      name: 'Child calendar',
      url: fake.url,
      username: 'child',
      password: 'app-password',
    });
    assert.equal(denied.status, 403);

    const childList = await child.client.json<any>(await child.client.get('/api/calendar/connections'));
    assert.equal(childList.connections.length, 1);
    assert.equal(childList.connections[0].accountLabel, null, 'the account label stays with calendar managers');
    const parentList = await parent.client.json<any>(await parent.client.get('/api/calendar/connections'));
    assert.equal(parentList.connections[0].accountLabel, 'parent');

    const granted = await admin.put(`/api/profiles/${childProfile.profile.id}/permissions`, {
      permissions: { create_events: true, connect_calendars: true },
    });
    assert.equal(granted.status, 200);
    const allowed = await child.client.post('/api/calendar/connections/caldav', {
      name: 'Child calendar',
      url: fake.url,
      username: 'child',
      password: 'app-password',
    });
    assert.equal(allowed.status, 201);

    const list = await parent.client.json<any>(await parent.client.get('/api/calendar/connections'));
    assert.equal(list.connections.length, 2);
    assert.deepEqual(
      list.connections.map((connection: { name: string }) => connection.name),
      ['Parent calendar', 'Child calendar'],
    );
  } finally {
    await server.close();
    await new Promise<void>((resolve) => fake.server.close(() => resolve()));
  }
});

test('a read-only ICS subscription cannot be used as a write destination', async () => {
  const server = await startServer();
  try {
    const { admin } = await setupHousehold(server);
    const event = await admin.post('/api/events', {
      title: 'No destination',
      date: '2026-11-20',
      startTime: '16:00',
      endTime: '17:00',
      connectionId: 'cal_does_not_exist',
    });
    assert.equal(event.status, 400);
    const events = await admin.json<any>(await admin.get('/api/events?from=2026-11-19&to=2026-11-21'));
    assert.equal(events.occurrences.length, 0);
  } finally {
    await server.close();
  }
});
