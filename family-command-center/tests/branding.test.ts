import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupHousehold, login, client } from './helpers.js';
import { DEFAULT_BRANDING } from '../shared/branding.js';

// 1×1 transparent PNG.
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkMADAAAcAAf8B9gAAAABJRU5ErkJggg==';

const customBrand = {
  appName: 'Hearthside',
  tagline: 'Our home, organised.',
  welcomeMessage: 'Welcome to the Gonzalez family command post.',
  dashboardGreeting: 'Evening, {name}',
  logo: PNG,
  icon: PNG,
  splash: null,
  font: 'serif',
  showAttribution: false,
};

test('branding is public to read and restricted to administrators to change', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);

  const anon = client(server);
  const initial = await anon.json<any>(await anon.get('/api/branding'));
  assert.equal(initial.branding.appName, DEFAULT_BRANDING.appName);
  assert.equal(initial.branding.showAttribution, true);
  assert.equal(initial.rev, 0);

  const updated = await admin.json<any>(await admin.put('/api/admin/branding', customBrand));
  assert.equal(updated.branding.appName, 'Hearthside');
  assert.equal(updated.branding.font, 'serif');
  assert.equal(updated.branding.showAttribution, false);
  assert.ok(updated.rev > 0);
  assert.equal(updated.branding.tagline, customBrand.tagline);

  // The public read is what the login screen uses, signed out.
  const publicRead = await anon.json<any>(await anon.get('/api/branding'));
  assert.equal(publicRead.branding.appName, 'Hearthside');

  // Bootstrap carries the revision and name, never the images.
  const bootstrap = await anon.json<any>(await anon.get('/api/bootstrap'));
  assert.equal(bootstrap.brandingName, 'Hearthside');
  assert.ok(bootstrap.brandingRev > 0);
  assert.equal(bootstrap.branding, undefined);

  // A child may see the brand but not change it.
  const created = await admin.json<any>(
    await admin.post('/api/profiles', { displayName: 'Emma', role: 'child', color: '#22c55e', avatar: '👧', pin: '2468' }),
  );
  const child = await login(server, created.profile.id, '2468');
  const childPut = await child.client.put('/api/admin/branding', { ...customBrand, appName: 'Hijacked' });
  assert.equal(childPut.status, 403);
  const childDelete = await child.client.del('/api/admin/branding');
  assert.equal(childDelete.status, 403);

  // Anonymous writes are refused too.
  const anonPut = await anon.put('/api/admin/branding', customBrand);
  assert.equal(anonPut.status, 401);
});

test('branding validation rejects empty names and non-images', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);

  const empty = await admin.put('/api/admin/branding', { ...customBrand, appName: '   ' });
  assert.equal(empty.status, 400);

  const svg = await admin.put('/api/admin/branding', {
    ...customBrand,
    logo: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
  });
  assert.equal(svg.status, 400);

  // A data URL that claims PNG but contains something else is refused by the
  // signature check rather than stored and served back.
  const fake = await admin.put('/api/admin/branding', {
    ...customBrand,
    logo: `data:image/png;base64,${Buffer.from('<html><script>alert(1)</script></html>').toString('base64')}`,
  });
  assert.equal(fake.status, 400);

  const badFont = await admin.put('/api/admin/branding', { ...customBrand, font: 'comic' });
  assert.equal(badFont.status, 400);
});

test('branding exports, imports and resets without touching household data', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);
  await admin.put('/api/admin/branding', customBrand);

  const exportResponse = await admin.get('/api/admin/branding/export');
  assert.equal(exportResponse.status, 200);
  const exported = await admin.json<any>(exportResponse);
  assert.equal(exported.kind, 'family-command-center-branding');
  assert.equal(exported.version, 1);
  assert.equal(exported.branding.appName, 'Hearthside');
  assert.equal(exported.branding.welcomeMessage, customBrand.welcomeMessage);

  // A guest or child cannot take the file.
  const anon = client(server);
  assert.equal((await anon.get('/api/admin/branding/export')).status, 401);

  const renamed = { ...exported, branding: { ...exported.branding, appName: 'Orchard House' } };
  const imported = await admin.json<any>(await admin.post('/api/admin/branding/import', renamed));
  assert.equal(imported.branding.appName, 'Orchard House');

  const wrongKind = await admin.post('/api/admin/branding/import', { ...exported, kind: 'something-else' });
  assert.equal(wrongKind.status, 400);

  // The household's own name and profiles are untouched by branding changes.
  const settings = await admin.json<any>(await admin.get('/api/settings'));
  assert.equal(settings.household.name, 'Test Household');
  assert.equal(settings.profiles.length, 1);

  await admin.del('/api/admin/branding');
  const reset = await admin.json<any>(await admin.get('/api/branding'));
  assert.equal(reset.branding.appName, DEFAULT_BRANDING.appName);
  assert.equal(reset.branding.logo, null);
});

test('the web app manifest follows the branding', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);

  const plain = await client(server).json<any>(await client(server).get('/manifest.webmanifest'));
  assert.equal(plain.name, DEFAULT_BRANDING.appName);
  assert.ok(plain.icons.some((icon: any) => String(icon.src).includes('icon-512.png')));

  await admin.put('/api/admin/branding', customBrand);
  const branded = await client(server).json<any>(await client(server).get('/manifest.webmanifest'));
  assert.equal(branded.name, 'Hearthside');
  assert.equal(branded.description, customBrand.welcomeMessage);
  assert.ok(branded.icons.every((icon: any) => String(icon.src).startsWith('data:image/png')));
});
