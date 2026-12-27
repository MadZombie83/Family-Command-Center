import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { exec, get, run } from '../server/db.js';
import { addClient, broadcast, clientCount } from '../server/realtime/hub.js';
import { sessionStillActive } from '../server/auth/session.js';
import type { InjectOptions } from 'fastify';

const origin = 'https://fcc.example.test';
const setup = {
  householdName: 'Private Household', timezone: 'America/New_York',
  adminName: 'Admin', password: 'a-private-household-password', pin: '1234',
};
const cookie = (response: { headers: Record<string, unknown> }) => {
  const values = response.headers['set-cookie'];
  return String(Array.isArray(values) ? values[0] : values).split(';')[0];
};

async function fixture(options: { dir?: string; shared?: boolean } = {}) {
  const dir = options.dir ?? mkdtempSync(path.join(tmpdir(), 'fcc-access-'));
  const web = path.join(dir, 'web');
  mkdirSync(path.join(web, 'assets'), { recursive: true });
  writeFileSync(path.join(web, 'index.html'), '<!doctype html><title>FCC app shell</title><div id="root"></div>');
  writeFileSync(path.join(web, 'assets', 'app-test.js'), 'console.log("app");');
  writeFileSync(path.join(web, 'sw.js'), '// worker');
  const config = loadConfig({
    dataDir: dir, databasePath: path.join(dir, 'test.db'), backupDir: path.join(dir, 'backups'),
    webDistPath: web, port: 8123, publicUrl: origin, trustProxy: true,
    httpsDomain: options.shared ? null : 'fcc.example.test',
    sharedHttpsDomain: options.shared ? 'fcc.example.test' : null,
  });
  const app = await buildApp({ config, logger: false });
  const local = (url: string, options: Partial<InjectOptions> = {}) => app.inject({
    url, remoteAddress: '127.0.0.1', ...options,
    headers: { host: 'localhost:8123', ...options.headers },
  });
  const remote = (url: string, options: Partial<InjectOptions> = {}) => app.inject({
    url, remoteAddress: '127.0.0.1', ...options,
    headers: {
      host: 'fcc.example.test', 'x-forwarded-host': 'fcc.example.test',
      'x-forwarded-proto': 'https', 'x-forwarded-for': '198.51.100.14',
      ...options.headers,
    },
  });
  const initialize = async () => {
    const response = await local('/api/setup', { method: 'POST', payload: setup });
    assert.equal(response.statusCode, 200, response.body);
    return { cookie: cookie(response), profile: response.json().bootstrap.me };
  };
  const create = async (adminCookie: string) => {
    const response = await local('/api/household-access/invitations', {
      method: 'POST', headers: { cookie: adminCookie }, payload: { label: 'Phone' },
    });
    assert.equal(response.statusCode, 201, response.body);
    const link = response.json() as { id: string; url: string; expiresAt: string };
    return { ...link, token: new URL(link.url).hash.slice(1) };
  };
  const redeem = (token: string) => remote('/api/household-access/redeem', {
    method: 'POST', headers: { origin }, payload: { token },
  });
  return { app, dir, local, remote, initialize, create, redeem };
}

test('public root, alternate SPA paths, branding and anonymous APIs reveal no household or setup state', async (t) => {
  const f = await fixture();
  t.after(() => f.app.close());
  const publicPaths = ['/', '/index.html', '/calendar', '/settings/network', '/?tv=1', '/privacy', '/help'];
  // A missing file is a missing file, not a page: answering with the shell
  // would hand the browser HTML where it asked for an image or a script.
  // (`/manifest.webmanifest` is a generated route, so it is not here.)
  const missingFiles = ['/missing.js', '/assets/missing.js', '/assets/nope%2Ejs', '/assets/nope%2ejs',
    '/assets/missing.webmanifest', '/assets/nope.js/', '/effects/cartoon/frames/spider/01.webp'];
  const apiPaths = ['/api/bootstrap', '/api/branding', '/api/dashboard', '/api/profiles',
    '/api/auth/session', '/api/settings', '/api/installation', '/api/devices', '/api/unknown'];
  const snapshot = async () => {
    const pages = [];
    for (const url of publicPaths) {
      const response = await f.remote(url);
      assert.equal(response.statusCode, 200, url);
      assert.match(response.body, url === '/?tv=1' ? /Connect your TV/ : /Use the private link/);
      assert.doesNotMatch(response.body, /Private Household|Admin|FCC app shell|setupRequired|1234/);
      assert.equal(response.headers['cache-control'], 'no-store');
      assert.equal(response.headers['referrer-policy'], 'no-referrer');
      pages.push(response.body);
    }
    for (const url of apiPaths) {
      const response = await f.remote(url);
      assert.equal(response.statusCode, 403, url);
      assert.deepEqual(response.json(), { error: 'invitation_required',
        message: 'Use the private link from your household administrator.' });
    }
    assert.deepEqual((await f.remote('/api/health')).json(), { ok: true });
    return pages;
  };
  for (const url of missingFiles) {
    assert.equal((await f.remote(url)).statusCode, 404, `public ${url}`);
    assert.equal((await f.local(url)).statusCode, 404, `local ${url}`);
  }
  // App routes still get the shell.
  const shell = await f.local('/calendar');
  assert.equal(shell.statusCode, 200);
  assert.match(shell.body, /FCC app shell/);
  const before = await snapshot();
  await f.initialize();
  assert.deepEqual(await snapshot(), before);
  assert.match((await f.remote('/household-invite')).body, /Accept invitation/);
  const script = (await f.remote('/household-invite.js')).body;
  assert.ok(script.indexOf('history.replaceState') < script.indexOf('fetch('));
  assert.equal((await f.remote('/assets/app-test.js')).body, 'console.log("app");');
  assert.equal((await f.local('/api/bootstrap')).json().household.name, setup.householdName);
});

test('an unauthenticated LAN bootstrap returns only profile sign-in cards', async (t) => {
  const f = await fixture();
  t.after(() => f.app.close());
  await f.initialize();
  const response = await f.local('/api/bootstrap');
  assert.equal(response.statusCode, 200, response.body);
  const body = response.json();
  assert.equal(body.profiles.length, 1);
  assert.deepEqual(
    Object.keys(body.profiles[0]).sort(),
    ['active', 'avatar', 'color', 'displayName', 'id', 'role'],
    'the anonymous response carries no email, permissions, preferences or timestamps',
  );
  assert.equal('permissions' in body.profiles[0], false);
  assert.equal('notificationPrefs' in body.profiles[0], false);
  assert.equal(body.loginProfiles.length, 1);
});

test('setup is closed once a household exists and forged proxy or host headers fail closed', async (t) => {
  const f = await fixture();
  t.after(() => f.app.close());
  assert.equal((await f.remote('/api/setup', { method: 'POST', payload: setup })).statusCode, 403);
  assert.equal((await f.local('/api/setup', {
    method: 'POST', headers: { origin: 'https://evil.example' }, payload: setup,
  })).statusCode, 403);
  for (const headers of [
    { host: 'evil.example:8123' },
    { 'x-forwarded-proto': 'https' },
    { forwarded: 'for=127.0.0.1;host=localhost' },
    { 'x-forwarded-host': 'localhost:8123' },
    { host: 'localhost:8123', 'x-forwarded-for': '127.0.0.1', 'x-forwarded-proto': 'https' },
  ]) {
    assert.equal((await f.local('/api/setup', { method: 'POST', headers, payload: setup })).statusCode, 421);
  }
  assert.equal((await f.remote('/api/bootstrap', { remoteAddress: '198.51.100.14' })).statusCode, 421);
  assert.equal((await f.remote('/api/bootstrap', {
    headers: { 'x-forwarded-host': 'evil.example' },
  })).statusCode, 421);
  assert.equal((await f.remote('/api/bootstrap', {
    headers: { 'x-forwarded-for': '198.51.100.14, 127.0.0.1' },
  })).statusCode, 421);
  // A phone on the home network may finish first-run setup during the setup
  // window (tests/first-run-setup.test.ts). Once the household exists, setup
  // is closed to every client and only reading the household remains.
  const lanOptions = { remoteAddress: '192.168.1.25', headers: { host: '192.168.1.10:8123' } };
  await f.initialize();
  assert.equal((await f.local('/api/setup', { ...lanOptions, method: 'POST', payload: setup })).statusCode, 409);
  assert.equal((await f.local('/api/bootstrap', lanOptions)).json().household.name, setup.householdName);
  assert.equal((await f.local('/api/auth/login', {
    ...lanOptions, method: 'POST', payload: { profileId: 'Admin', secret: '1234' },
  })).statusCode, 401, 'LAN login uses the profile ID supplied by local discovery');
});

test('QR TV connections require a signed-in parent, separate approval and redemption proofs, and retain TV restrictions', async (t) => {
  const f = await fixture({ shared: true }); t.after(() => f.app.close());
  const admin = await f.initialize();
  const post = (path: string, body: Record<string, unknown>, cookies = '') => f.remote('/api/device-connect/' + path, {
    method: 'POST', headers: { origin, cookie: cookies }, payload: body,
  });
  const page = await f.remote('/?tv=1');
  assert.match(page.body, /Connect your TV/); assert.doesNotMatch(page.body, /Private Household|Admin/);
  const pair = (await post('start', {})).json();
  const approval = new URL(pair.approvalUrl).hash.slice(1);
  assert.notEqual(approval, pair.token);
  assert.match(pair.qr, /^data:image\/gif;base64,/);
  const row = get<any>('SELECT * FROM device_connections');
  assert.notEqual(row.token_hash, pair.token); assert.notEqual(row.approval_hash, approval);
  assert.equal((await post('redeem', { token: pair.token })).statusCode, 403);
  assert.equal((await post('approve', { token: approval })).statusCode, 401);
  assert.equal((await post('inspect', { token: approval })).statusCode, 401);
  assert.equal((await post('approve', { token: pair.token }, admin.cookie)).statusCode, 410);
  assert.equal((await post('redeem', { token: approval })).statusCode, 410);
  const child = await f.local('/api/profiles', {method:'POST',headers:{cookie:admin.cookie},payload:{displayName:'Child',role:'child',pin:'5678'}});
  const childLogin = await f.local('/api/auth/login',{method:'POST',payload:{profileId:child.json().profile.id,secret:'5678'}});
  assert.equal((await post('approve',{token:approval},cookie(childLogin))).statusCode,403);
  const inspected = await post('inspect', { token: approval }, admin.cookie);
  assert.equal(inspected.json().displayCode, pair.displayCode);
  assert.equal((await post('approve', { token: approval }, admin.cookie)).statusCode, 200);
  assert.equal((await post('approve', { token: approval }, admin.cookie)).statusCode, 200, 'approval retries are safe');
  const redeemed = await Promise.all([post('redeem', { token: pair.token }), post('redeem', { token: pair.token })]);
  assert.deepEqual(redeemed.map(r => r.statusCode).sort(), [200, 410]);
  const success = redeemed.find(r => r.statusCode === 200)!;
  assert.deepEqual(success.json(), { ok: true }, 'the session credential is only in the secure cookie');
  assert.match(String(success.headers['set-cookie']), /Secure/);
  const tv = cookie(success);
  const state = (await f.remote('/api/bootstrap', { headers: { cookie: tv } })).json();
  assert.equal(state.device, 'tv'); assert.equal(state.readOnly, true); assert.equal(state.financesLocked, true);
  assert.equal((await f.remote('/api/groceries/items', { method:'POST', headers:{origin,cookie:tv}, payload:{name:'Blocked'} })).statusCode, 403);
  assert.equal((await f.remote('/api/auth/tv-unlock', {method:'POST',headers:{origin,cookie:tv},payload:{secret:'1234'}})).statusCode, 403);
  assert.equal((await f.remote('/tv-connect', {headers:{cookie:tv}})).statusCode, 302);
  assert.equal((await f.remote('/api/pair/start', {method:'POST',headers:{origin},payload:{}})).statusCode, 403, 'legacy public code pairing stays blocked');
  const wrongOrigin = await f.remote('/api/device-connect/start', {method:'POST',headers:{origin:'https://evil.example'},payload:{}});
  assert.equal(wrongOrigin.statusCode, 403);
});

test('QR connection expiry, approving-session revocation and inherited invitation revocation fail closed', async (t) => {
  const f = await fixture({ shared: true }); t.after(() => f.app.close());
  const admin = await f.initialize();
  const link = await f.create(admin.cookie);
  const admitted = cookie(await f.redeem(link.token));
  const signed = await f.remote('/api/auth/login',{method:'POST',headers:{origin,cookie:admitted},payload:{profileId:'Admin',secret:setup.password}});
  const phone = cookie(signed);
  const post = (path:string, body:Record<string,unknown>, cookies='') => f.remote('/api/device-connect/'+path,{method:'POST',headers:{origin,cookie:cookies},payload:body});
  const pair = (await post('start',{})).json(); const proof = new URL(pair.approvalUrl).hash.slice(1);
  await post('approve',{token:proof},phone);
  const tv = cookie(await post('redeem',{token:pair.token}));
  await f.local('/api/household-access/invitations/'+link.id,{method:'DELETE',headers:{cookie:admin.cookie}});
  assert.equal((await f.remote('/api/dashboard',{headers:{cookie:tv}})).statusCode, 403);
  const expired = (await post('start',{})).json();
  run("UPDATE device_connections SET expires_at='2000-01-01T00:00:00.000Z'");
  assert.equal((await post('status',{token:expired.token})).statusCode, 410);
  const cancelled = (await post('start',{})).json();
  await post('approve',{token:new URL(cancelled.approvalUrl).hash.slice(1)},admin.cookie);
  await f.local('/api/auth/logout',{method:'POST',headers:{cookie:admin.cookie}});
  assert.equal((await post('redeem',{token:cancelled.token})).statusCode, 403);
});

test('an existing session ends when its browser approval expires', async (t) => {
  const f = await fixture();
  t.after(() => f.app.close());
  const admin = await f.initialize();
  const link = await f.create(admin.cookie);
  const admission = cookie(await f.redeem(link.token));
  const signedIn = await f.remote('/api/auth/login', {
    method: 'POST', headers: { cookie: admission },
    payload: { profileId: 'Admin', secret: setup.password },
  });
  assert.equal(signedIn.statusCode, 200, signedIn.body);
  const session = cookie(signedIn);
  assert.equal((await f.remote('/api/dashboard', { headers: { cookie: session } })).statusCode, 200);
  run('UPDATE household_invitations SET browser_expires_at = ? WHERE id = ?', '2000-01-01T00:00:00.000Z', link.id);
  assert.equal((await f.remote('/api/dashboard', { headers: { cookie: session } })).statusCode, 403,
    'the expiry of the browser approval ends the linked session too');
  assert.equal((await f.remote('/api/bootstrap', { headers: { cookie: admission } })).statusCode, 403);
});

test('invitation grants sign-in only, remote login requires a password, and returning browsers retain admission', async (t) => {
  const f = await fixture();
  t.after(() => f.app.close());
  const admin = await f.initialize();
  const link = await f.create(admin.cookie);
  const stored = get<{ token_hash: string }>('SELECT token_hash FROM household_invitations WHERE id = ?', link.id)!;
  assert.equal(stored.token_hash.length, 64);
  assert.notEqual(stored.token_hash, link.token);
  assert.equal((await f.redeem('bad')).statusCode, 410);
  assert.equal((await f.remote('/api/household-access/redeem', {
    method: 'POST', payload: { token: link.token },
  })).statusCode, 403, 'redemption requires an exact same-origin POST');
  const redeemed = await f.redeem(link.token);
  assert.equal(redeemed.statusCode, 204, redeemed.body);
  assert.match(String(redeemed.headers['set-cookie']), /__Host-fcc_admission=.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure/);
  const admission = cookie(redeemed);
  assert.equal((await f.redeem(link.token)).statusCode, 410);
  assert.deepEqual((await f.remote('/api/bootstrap', { headers: { cookie: admission } })).json(),
    { setupRequired: false, remoteSignIn: true, me: null });
  assert.equal((await f.remote('/api/dashboard', { headers: { cookie: admission } })).statusCode, 401);
  assert.equal((await f.remote('/api/branding', { headers: { cookie: admission } })).statusCode, 401);
  for (const secret of ['1234', 'wrong-password']) {
    assert.equal((await f.remote('/api/auth/login', {
      method: 'POST', headers: { cookie: admission }, payload: { profileId: admin.profile.id, secret },
    })).statusCode, 401);
  }
  const signedIn = await f.remote('/api/auth/login', {
    method: 'POST', headers: { cookie: admission },
    payload: { profileId: 'Admin', secret: setup.password },
  });
  assert.equal(signedIn.statusCode, 200, signedIn.body);
  assert.match(String(signedIn.headers['set-cookie']), /; Secure/);
  const session = cookie(signedIn);
  assert.equal((await f.remote('/api/dashboard', { headers: { cookie: session } })).statusCode, 200);
  assert.equal(get<{ household_invite_id: string }>('SELECT household_invite_id FROM sessions ORDER BY created_at DESC LIMIT 1')?.household_invite_id, link.id);
  assert.equal((await f.remote('/api/household-access', { headers: { cookie: session } })).statusCode, 403);
  assert.equal((await f.remote('/api/auth/switch', {
    method: 'POST', headers: { cookie: admission + '; ' + session },
    payload: { profileId: admin.profile.id, secret: 'wrong-password' },
  })).statusCode, 401);
  assert.equal((await f.remote('/api/dashboard', { headers: { cookie: session } })).statusCode, 200,
    'failed switching preserves the working session');
  await f.remote('/api/auth/logout', { method: 'POST', headers: { cookie: session } });
  assert.equal((await f.remote('/api/dashboard', { headers: { cookie: session } })).statusCode, 403);
  assert.equal((await f.remote('/api/bootstrap', { headers: { cookie: admission } })).json().remoteSignIn, true);
  run('UPDATE household_invitations SET browser_expires_at = ? WHERE id = ?', '2000-01-01T00:00:00.000Z', link.id);
  assert.equal((await f.remote('/api/bootstrap', { headers: { cookie: admission } })).statusCode, 403);
  run('UPDATE household_invitations SET browser_expires_at = ? WHERE id = ?', '2099-01-01T00:00:00.000Z', link.id);
  assert.match((await f.remote('/', { headers: { cookie: admission } })).body, /FCC app shell/);
  assert.equal((await f.remote('/', { headers: { cookie: admission } })).headers['x-fcc-app-shell'], undefined);
});

test('expired, revoked and concurrent invitation redemption is atomic and revocation ends linked sessions and streams', async (t) => {
  const f = await fixture({ shared: true });
  t.after(() => f.app.close());
  const admin = await f.initialize();
  const expired = await f.create(admin.cookie);
  run('UPDATE household_invitations SET expires_at = ? WHERE id = ?', '2000-01-01T00:00:00.000Z', expired.id);
  assert.equal((await f.redeem(expired.token)).statusCode, 410);
  const revoked = await f.create(admin.cookie);
  await f.local('/api/household-access/invitations/' + revoked.id, { method: 'DELETE', headers: { cookie: admin.cookie } });
  assert.equal((await f.redeem(revoked.token)).statusCode, 410);
  const link = await f.create(admin.cookie);
  const results = await Promise.all([f.redeem(link.token), f.redeem(link.token)]);
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [204, 410]);
  const admission = cookie(results.find((r) => r.statusCode === 204)!);
  const signedIn = await f.remote('/api/auth/login', {
    method: 'POST', headers: { cookie: admission }, payload: { profileId: admin.profile.id, secret: setup.password },
  });
  const session = cookie(signedIn);
  const linked = get<{ id: string }>('SELECT id FROM sessions WHERE household_invite_id = ?', link.id)!;
  let closed = false;
  const messages: string[] = [];
  addClient(() => sessionStillActive(linked.id), (chunk) => messages.push(chunk), () => { closed = true; });
  assert.equal(clientCount(), 1);
  await f.local('/api/household-access/invitations/' + link.id, { method: 'DELETE', headers: { cookie: admin.cookie } });
  assert.equal((await f.remote('/api/bootstrap', { headers: { cookie: admission } })).statusCode, 403);
  assert.equal((await f.remote('/api/dashboard', { headers: { cookie: session } })).statusCode, 403);
  broadcast({ scopes: ['calendar'], rev: 42 });
  assert.equal(closed, true);
  assert.deepEqual(messages, []);
  assert.equal(clientCount(), 0);
  assert.equal((await f.local('/api/dashboard', { headers: { cookie: admin.cookie } })).statusCode, 200);
});

test('event links, pairing and OAuth callbacks cannot grant household admission or disclose anonymous branding', async (t) => {
  const f = await fixture();
  t.after(() => f.app.close());
  const admin = await f.initialize();
  const event = await f.local('/api/events', {
    method: 'POST', headers: { cookie: admin.cookie },
    payload: { title: 'Guest birthday', date: '2027-01-05', startTime: '10:00', endTime: '11:00' },
  });
  assert.equal(event.statusCode, 201, event.body);
  const invitation = await f.local('/api/events/' + event.json().event.id + '/invites', {
    method: 'POST', headers: { cookie: admin.cookie }, payload: {},
  });
  assert.equal(invitation.statusCode, 201, invitation.body);
  const guest = invitation.json();
  assert.equal((await f.remote('/api/invite/' + guest.token)).statusCode, 200);
  assert.match((await f.remote(guest.path)).body, /FCC app shell/);
  assert.equal((await f.remote('/api/invite/' + guest.token + '/rsvp', {
    method: 'POST', payload: { rsvp: 'accepted' },
  })).statusCode, 200);
  assert.equal((await f.remote('/api/bootstrap')).statusCode, 403);
  assert.equal((await f.redeem(guest.token)).statusCode, 410);
  for (const url of ['/api/pair/start', '/api/pair/status', '/api/pair/redeem']) {
    assert.equal((await f.remote(url, { method: 'POST', payload: { token: guest.token } })).statusCode, 403);
  }
  const malformedCookie = await f.remote('/api/bootstrap', { headers: { cookie: '__Host-fcc_admission=%ZZ' } });
  assert.equal(malformedCookie.statusCode, 403);
  const callback = await f.remote('/api/calendar/connections/oauth/google/callback?code=fake&state=fake');
  assert.equal(callback.statusCode, 302);
  assert.equal(callback.headers['set-cookie'], undefined);
  assert.equal((await f.remote('/api/bootstrap')).statusCode, 403);
});

test('idempotent responses require a live session and cannot cross sessions, paths or CSRF checks', async (t) => {
  const f = await fixture();
  t.after(() => f.app.close());
  const admin = await f.initialize();
  assert.equal((await f.local('/api/auth/logout', {
    method: 'POST', headers: { cookie: admin.cookie, origin: 'https://evil.example' },
  })).statusCode, 403);
  const activeSession = get<{ id: string }>('SELECT id FROM sessions LIMIT 1')!;
  assert.equal((await f.local('/api/devices/' + activeSession.id, {
    method: 'DELETE', headers: { cookie: admin.cookie, origin: 'https://evil.example' },
  })).statusCode, 403);
  const key = 'private-mutation-key';
  const options = { method: 'POST' as const, headers: { cookie: admin.cookie, 'idempotency-key': key },
    payload: { name: 'Private grocery' } };
  const first = await f.local('/api/groceries/items', options);
  assert.equal(first.statusCode, 201);
  const replay = await f.local('/api/groceries/items', options);
  assert.equal(replay.headers['x-idempotent-replay'], '1');
  assert.equal(replay.body, first.body);
  assert.equal((await f.local('/api/groceries/items', {
    ...options, headers: { 'idempotency-key': key },
  })).statusCode, 401);
  assert.equal((await f.local('/api/groceries/items', {
    ...options, headers: { ...options.headers, origin: 'https://evil.example' },
  })).statusCode, 403);
  const childResponse = await f.local('/api/profiles', {
    method: 'POST', headers: { cookie: admin.cookie },
    payload: { displayName: 'Child', role: 'child', color: '#22c55e', avatar: 'C', pin: '2468' },
  });
  const childLogin = await f.local('/api/auth/login', {
    method: 'POST', payload: { profileId: childResponse.json().profile.id, secret: '2468' },
  });
  assert.equal((await f.local('/api/household-access/invitations', {
    method: 'POST', headers: { cookie: cookie(childLogin) }, payload: { label: 'Unauthorized' },
  })).statusCode, 403);
  const childReplay = await f.local('/api/groceries/items', {
    ...options, headers: { ...options.headers, cookie: cookie(childLogin) },
  });
  assert.notEqual(childReplay.headers['x-idempotent-replay'], '1');
  assert.notEqual(childReplay.body, first.body);
  await f.local('/api/auth/logout', { method: 'POST', headers: { cookie: admin.cookie } });
  assert.equal((await f.local('/api/groceries/items', options)).statusCode, 401);
});

test('existing databases migrate in transition mode, preserve sessions, and allow a local invitation cutover', async (t) => {
  const original = await fixture();
  const admin = await original.initialize();
  const dir = original.dir;
  // Recreate the version-7 schema with existing accounts and a legacy cached
  // auth response. This exercises the actual migration SQL on an old database.
  exec('DROP INDEX sessions_household_invite');
  exec('ALTER TABLE sessions DROP COLUMN household_invite_id');
  exec('DROP TABLE household_invitations');
  run('DELETE FROM schema_migrations WHERE version = 8');
  run("DELETE FROM meta WHERE key = 'public_access_mode'");
  run("INSERT INTO idempotency (key, profile_id, status, response, created_at) VALUES ('old-key', '', 200, 'private-token', '2026-01-01')");
  await original.app.close();
  const f = await fixture({ dir });
  t.after(() => f.app.close());
  assert.equal(get('SELECT * FROM idempotency'), undefined);
  const settings = await f.local('/api/household-access', { headers: { cookie: admin.cookie } });
  assert.equal(settings.json().transition, true);
  const welcome = (await f.remote('/')).body;
  assert.match(welcome, /Sign in with your profile/);
  assert.match(welcome, /private invitation link/);
  assert.match((await f.remote('/sign-in')).body, /FCC app shell/);
  assert.deepEqual((await f.remote('/api/bootstrap')).json(), { setupRequired: false, remoteSignIn: true, me: null });
  assert.equal((await f.remote('/api/dashboard', { headers: { cookie: admin.cookie } })).statusCode, 200);
  await f.create(admin.cookie);
  const cutover = await f.local('/api/household-access', {
    method: 'PATCH', headers: { cookie: admin.cookie }, payload: { transition: false },
  });
  assert.equal(cutover.statusCode, 200);
  assert.equal((await f.remote('/api/bootstrap')).statusCode, 403);
  assert.equal((await f.remote('/api/dashboard', { headers: { cookie: admin.cookie } })).statusCode, 200);
  assert.equal((await f.local('/api/setup', { method: 'POST', payload: setup })).statusCode, 409);
  assert.equal((await f.local('/api/household-access', {
    method: 'PATCH', headers: { cookie: admin.cookie }, payload: { transition: true },
  })).statusCode, 200, 'local recovery can restore transition sign-in');
});


test('QR connection creation is rate limited and does not accept cross-origin approval', async (t) => {
  const f = await fixture(); t.after(() => f.app.close()); await f.initialize();
  for (let index=0; index<12; index++) {
    const result=await f.remote('/api/device-connect/start',{method:'POST',headers:{origin,'x-forwarded-for':'198.51.100.99'},payload:{}});
    assert.equal(result.statusCode,200,result.body);
  }
  assert.equal((await f.remote('/api/device-connect/start',{method:'POST',headers:{origin,'x-forwarded-for':'198.51.100.99'},payload:{}})).statusCode,429);
  assert.equal((await f.remote('/api/device-connect/start',{method:'POST',payload:{}})).statusCode,403);
});
