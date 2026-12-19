import test from 'node:test';
import assert from 'node:assert/strict';
import { client, cookieFrom, setupHousehold, startServer } from './helpers.js';
import { familyRouteAccess } from '../server/auth/tv-family-policy.js';

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

interface RegisteredRoute {
  path: string;
  methods: string[];
}

function requestPath(path: string): string {
  return path.replace(/:[^/]+/g, 'sample').replace(/\*/g, 'sample');
}

test('a family TV session refuses every household write route', async (t) => {
  const registered: RegisteredRoute[] = [];
  const server = await startServer({
    onRoute: (route) => {
      registered.push({
        path: route.url,
        methods: Array.isArray(route.method) ? route.method : [route.method],
      });
    },
  });
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);

  // Allowed exceptions are method-specific; the same path with another method
  // must not inherit a chooser or session exception.
  assert.equal(familyRouteAccess('GET', '/api/tv/profiles'), 'choice');
  assert.equal(familyRouteAccess('POST', '/api/tv/profiles'), 'denied');
  assert.equal(familyRouteAccess('POST', '/api/tv/profile'), 'choice');
  assert.equal(familyRouteAccess('DELETE', '/api/tv/profile'), 'denied');
  assert.equal(familyRouteAccess('POST', '/api/tv/lock'), 'choice');
  assert.equal(familyRouteAccess('PUT', '/api/tv/lock'), 'denied');
  assert.equal(familyRouteAccess('POST', '/api/auth/logout'), 'session');
  assert.equal(familyRouteAccess('GET', '/api/auth/logout'), 'denied');
  assert.equal(familyRouteAccess('GET', '/api/recipes-hidden'), 'denied');
  assert.equal(familyRouteAccess('GET', '/api/frame/albumsevil'), 'denied');
  assert.equal(familyRouteAccess('GET', '/api/scene-packs/pack/images/clear/day'), 'read');
  assert.equal(familyRouteAccess('POST', '/api/scene-packs/pack/images/clear/day'), 'denied');

  // Pair a television exactly as the real client does, then open the no-PIN
  // family overview. The test uses one live family session for every route.
  const anon = client(server);
  const started = await anon.post('/api/device-connect/start', {}, { origin: server.base });
  assert.equal(started.status, 200, await started.clone().text());
  const pair = await anon.json<any>(started);
  assert.equal((await admin.post('/api/device-connect/approve', {
    token: new URL(pair.approvalUrl).hash.slice(1),
  }, { origin: server.base })).status, 200);
  const redeem = await anon.post('/api/device-connect/redeem', { token: pair.token }, { origin: server.base });
  assert.equal(redeem.status, 200, await redeem.clone().text());
  const tv = client(server, cookieFrom(redeem));
  assert.equal((await tv.post('/api/tv/lock', {}, { origin: server.base })).status, 200);
  assert.equal((await tv.post('/api/tv/profile', { profileId: null }, { origin: server.base })).status, 200);
  const bootstrap = await tv.json<any>(await tv.get('/api/bootstrap'));
  assert.equal(bootstrap.tvFamilyMode, true);
  const copied = await admin.post('/api/scene-packs/countryside-v1/copy', { name: 'Family landscape' });
  assert.equal(copied.status, 200, await copied.clone().text());
  const pack = await copied.json() as any;
  assert.equal((await tv.get(pack.scenes[0].url)).status, 200, 'the family display can read a scene photo');

  // The shared display's exact reads are allowed. A management read is not:
  // the invite list contains guest upload tokens, and an album or screen list
  // belongs on a phone. Keep this list exact rather than granting a prefix.
  for (const path of [
    '/api/kiosk/studio', '/api/kiosk/me', '/api/tv/display', '/api/sync/state',
    '/api/sync/stream', '/api/branding', '/api/weather', '/api/display-effects',
    '/api/alerts', '/api/frame/photos/photo/file', '/api/frame/device',
    '/api/frame/slideshow', '/api/recipes', '/api/recipes/categories',
    '/api/recipes/recipe', '/api/recipes/recipe/photo',
  ]) {
    assert.equal(familyRouteAccess('GET', path), 'read', `GET ${path} should be a family read`);
  }
  for (const path of ['/api/frame/albums', '/api/frame/albums/album', '/api/frame/invites', '/api/frame/invite/token', '/api/frame/devices']) {
    assert.equal(familyRouteAccess('GET', path), 'denied', `GET ${path} must not be a family read`);
  }

  // The real session must read the shared display and refuse management reads.
  for (const path of ['/api/kiosk/studio', '/api/frame/slideshow', '/api/frame/device?key=family-test']) {
    assert.equal((await tv.get(path)).status, 200, `GET ${path} should work for the family display`);
  }
  for (const path of ['/api/dashboard', '/api/chores', '/api/frame/albums', '/api/frame/invites', '/api/frame/devices']) {
    const response = await tv.get(path);
    assert.equal(response.status, 403, `GET ${path} must be refused for a family session`);
  }

  const writes = registered
    .flatMap((route) => route.methods
      .filter((method) => WRITE_METHODS.has(method))
      .map((method) => ({ path: route.path, method })))
    .filter((route) => route.path.startsWith('/api/'));
  assert.ok(writes.length > 100, `the route table should expose the API writes (found ${writes.length})`);

  // Only these three writes are current behavior. The test names them, so a
  // future route cannot become an unnamed exception without failing here.
  const allowed = [...new Set(writes
    .filter(({ path, method }) => familyRouteAccess(method, path) !== 'denied')
    .map(({ path, method }) => `${method} ${path}`))].sort();
  assert.deepEqual(allowed, [
    'POST /api/auth/logout',
    'POST /api/tv/lock',
    'POST /api/tv/profile',
  ]);

  const denied = writes.filter(({ path, method }) => familyRouteAccess(method, path) === 'denied');
  assert.ok(denied.length > 50, `most writes must be denied by default (found ${denied.length})`);
  for (const { path, method } of denied) {
    const url = `${server.base}${requestPath(path)}`;
    const response = await fetch(url, {
      method,
      headers: {
        cookie: tv.cookie,
        origin: server.base,
        'content-type': 'application/json',
      },
      body: method === 'DELETE' ? undefined : '{}',
    });
    const detail = response.status === 403 ? '' : `: ${await response.text()}`;
    assert.equal(
      response.status,
      403,
      `${method} ${path} must be refused for a family session, got ${response.status}${detail}`,
    );
  }

  // The invite upload route is public only with a token. A family session can
  // no longer read one, so it cannot create a guest photo either.
  const token = 'x'.repeat(43);
  assert.equal((await fetch(`${server.base}/api/frame/invite/${token}/photos`, {
    method: 'POST',
    headers: { 'content-type': 'image/png', origin: server.base },
    body: Buffer.from('not-a-photo'),
  })).status, 404);

  // Session exit is allowed, and it is not a household change. Run it last so
  // the rest of this test keeps the family session.
  const logout = await tv.post('/api/auth/logout', {}, { origin: server.base });
  assert.equal(logout.status, 200, 'logout should remain available to the family TV');
});
