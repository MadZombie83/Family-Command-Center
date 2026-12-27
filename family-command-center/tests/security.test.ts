import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupHousehold } from './helpers.js';

test('every response carries the hardening headers', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());

  const res = await fetch(`${server.base}/api/health`);
  assert.equal(res.status, 200);

  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('referrer-policy'), 'same-origin');
  assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.match(res.headers.get('permissions-policy') ?? '', /camera=\(\)/);

  const csp = res.headers.get('content-security-policy') ?? '';
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  // Branding images and photo previews are data/blob URLs, so both are allowed.
  assert.match(csp, /img-src 'self' data: blob:/);

  // API answers are never cached by a shared browser profile.
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('only the Kiosk Studio preview document may be framed, and only by this origin', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);

  const preview = await admin.get('/?kiosk=1&page=overview&preview=1');
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get('x-frame-options'), 'SAMEORIGIN');
  const previewCsp = preview.headers.get('content-security-policy') ?? '';
  assert.match(previewCsp, /frame-ancestors 'self'/);
  assert.doesNotMatch(previewCsp, /frame-ancestors 'none'/);
  assert.match(previewCsp, /script-src 'self'/);
  assert.equal(preview.headers.get('x-content-type-options'), 'nosniff');

  // A HEAD probe of the preview document gets the same relaxed headers.
  const head = await fetch(`${server.base}/?kiosk=1&page=overview&preview=1`, {
    method: 'HEAD', headers: { cookie: admin.cookie },
  });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.match(head.headers.get('content-security-policy') ?? '', /frame-ancestors 'self'/);

  // The same app page without a preview query, a non-root path, a normal app
  // route and an API response keep the strict frame policy.
  for (const url of [
    '/?kiosk=1&page=overview', '/index.html?kiosk=1&preview=1', '/settings', '/api/kiosk/me?preview=1',
  ]) {
    const response = await admin.get(url);
    assert.equal(response.headers.get('x-frame-options'), 'DENY', url);
    assert.match(response.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/, url);
  }
});

test('a LAN preview request may be framed, and a public request with the preview query keeps the strict frame policy', async (t) => {
  const lan = await startServer({ config: { port: 8123 } });
  t.after(async () => lan.close());
  const { cookie } = await setupHousehold(lan);
  const lanPreview = await lan.app.inject({
    method: 'GET', url: '/?kiosk=1&page=overview&preview=1', remoteAddress: '127.0.0.1',
    headers: { host: '192.168.1.50:8123', cookie },
  });
  assert.equal(lanPreview.statusCode, 200);
  assert.equal(lanPreview.headers['x-frame-options'], 'SAMEORIGIN');
  assert.match(String(lanPreview.headers['content-security-policy']), /frame-ancestors 'self'/);

  const server = await startServer({ config: {
    httpsDomain: 'family.example.test', publicUrl: 'https://family.example.test', trustProxy: true,
  } });
  t.after(async () => server.close());

  const response = await server.app.inject({
    method: 'GET', url: '/?kiosk=1&preview=1', remoteAddress: '127.0.0.1',
    headers: {
      host: 'family.example.test', 'x-forwarded-host': 'family.example.test',
      'x-forwarded-proto': 'https', 'x-forwarded-for': '203.0.113.10',
    },
  });
  assert.equal(response.statusCode, 200, response.body);
  assert.match(response.body, /Use the private link/);
  assert.equal(response.headers['x-frame-options'], 'DENY');
  assert.match(String(response.headers['content-security-policy']), /frame-ancestors 'none'/);
});



test('session cookies are HttpOnly, SameSite=Lax and Secure only over HTTPS', async (t) => {
  const server = await startServer({ config: {
    httpsDomain: 'family.example.test', publicUrl: 'https://family.example.test',
  } });
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);
  const boot = await admin.json<any>(await admin.get('/api/bootstrap'));
  const profile = boot.profiles[0];

  const overHttp = await fetch(`${server.base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ profileId: profile.id, secret: 'correct-horse-battery', device: 'web' }),
  });
  assert.equal(overHttp.status, 200);
  const httpCookie = (overHttp.headers.getSetCookie?.() ?? []).join('\n') || overHttp.headers.get('set-cookie') || '';
  assert.match(httpCookie, /HttpOnly/);
  assert.match(httpCookie, /SameSite=Lax/);
  assert.match(httpCookie, /Path=\//);
  assert.doesNotMatch(httpCookie, /;\s*Secure/i);

  // Behind the household's HTTPS reverse proxy the cookie must be Secure.
  const overHttps = await server.app.inject({
    method: 'POST', url: '/api/auth/login', remoteAddress: '127.0.0.1',
    headers: {
      host: 'family.example.test',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'family.example.test',
      'x-forwarded-for': '198.51.100.20',
      cookie: admin.cookie,
      'content-type': 'application/json',
    },
    payload: { profileId: profile.id, secret: 'correct-horse-battery', device: 'web' },
  });
  assert.equal(overHttps.statusCode, 200);
  const httpsCookie = String(overHttps.headers['set-cookie'] ?? '');
  assert.match(httpsCookie, /;\s*Secure/i);
  assert.match(String(overHttps.headers['strict-transport-security']) ?? '', /max-age=/);
});

test('unauthenticated reads stay closed and authenticated cross-origin writes are refused', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { cookie } = await setupHousehold(server);

  assert.equal((await fetch(`${server.base}/api/dashboard`)).status, 401);

  // A signed-in browser on another site holds the cookie but must not mutate.
  const foreign = await fetch(`${server.base}/api/groceries/items`, {
    method: 'POST',
    headers: { cookie, origin: 'https://evil.example', 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Injected' }),
  });
  assert.equal(foreign.status, 403);

  // The same request from the app's own origin is allowed.
  const own = await fetch(`${server.base}/api/groceries/items`, {
    method: 'POST',
    headers: { cookie, origin: server.base, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Soak item' }),
  });
  assert.equal(own.status, 201);
});
