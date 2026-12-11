import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { lanSetupOpen } from '../server/auth/request-boundary.js';

/**
 * First-run setup from a phone.
 *
 * The install guide tells a new household to open the server's home-network
 * address on any device and finish setup there. These checks keep that promise:
 * an empty server answers the setup screen on the home network, setup runs
 * once, and the open door closes when the window ends or the household exists.
 */
const LAN = '192.168.1.40:8123';
const LAN_ORIGIN = `http://${LAN}`;
const PHONE = '192.168.1.25';

const payload = {
  householdName: 'Miller Family',
  timezone: 'America/Denver',
  adminName: 'Casey',
  password: 'correct-horse-battery',
  pin: '1234',
};

test('a phone on the home network can finish first-run setup', async (t) => {
  const server = await startServer({
    config: { host: '0.0.0.0', lanAccess: true, port: 8123, lanSetupMinutes: 60 },
  });
  t.after(() => server.close());

  const screen = await server.app.inject({ url: '/api/bootstrap', remoteAddress: PHONE, headers: { host: LAN } });
  assert.equal(screen.statusCode, 200, 'the empty server offers the setup screen on the home network');
  assert.equal(screen.json().setupRequired, true);

  const created = await server.app.inject({
    method: 'POST',
    url: '/api/setup',
    remoteAddress: PHONE,
    headers: { host: LAN, origin: LAN_ORIGIN },
    payload,
  });
  assert.equal(created.statusCode, 200, created.body);
  assert.equal(created.json().ok, true);
  assert.match(created.headers['set-cookie'] as string, /fcc_session=/);

  const again = await server.app.inject({
    method: 'POST',
    url: '/api/setup',
    remoteAddress: PHONE,
    headers: { host: LAN, origin: LAN_ORIGIN },
    payload,
  });
  assert.equal(again.statusCode, 409, 'setup runs once');

  const after = await server.app.inject({ url: '/api/bootstrap', remoteAddress: PHONE, headers: { host: LAN } });
  assert.equal(after.statusCode, 200);
  assert.equal(after.json().setupRequired, false);
  assert.equal(after.json().household.name, 'Miller Family');
});

test('setup from the home network closes with the window and never opens in public', async (t) => {
  const server = await startServer({
    config: { host: '0.0.0.0', lanAccess: true, port: 8123, lanSetupMinutes: 0 },
  });
  t.after(() => server.close());

  assert.equal(
    (await server.app.inject({ url: '/api/bootstrap', remoteAddress: PHONE, headers: { host: LAN } })).statusCode,
    403,
    'a closed window refuses the setup screen on the home network',
  );

  const refused = await server.app.inject({
    method: 'POST',
    url: '/api/setup',
    remoteAddress: PHONE,
    headers: { host: LAN, origin: LAN_ORIGIN },
    payload,
  });
  assert.equal(refused.statusCode, 403);
  assert.match(refused.json().message, /setup window has closed/i);

  const local = await server.app.inject({
    url: '/api/bootstrap',
    remoteAddress: '127.0.0.1',
    headers: { host: 'localhost:8123' },
  });
  assert.equal(local.statusCode, 200, 'the server computer can always finish setup');

  const proxy = await server.app.inject({
    method: 'POST',
    url: '/api/setup',
    remoteAddress: '127.0.0.1',
    headers: {
      host: 'fcc.example.org',
      'x-forwarded-host': 'fcc.example.org',
      'x-forwarded-proto': 'https',
      'x-forwarded-for': '198.51.100.15',
      origin: 'https://fcc.example.org',
    },
    payload,
  });
  assert.notEqual(proxy.statusCode, 200, 'a public request never reaches setup');
});

test('the setup window is short and bounded', () => {
  const start = 1_000_000;
  assert.equal(lanSetupOpen(60, start + 59 * 60_000, start), true);
  assert.equal(lanSetupOpen(60, start + 61 * 60_000, start), false);
  assert.equal(lanSetupOpen(0, start, start), false, 'zero keeps setup on the server computer');
});
