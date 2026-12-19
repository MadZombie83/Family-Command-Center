import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { startServer, setupHousehold, client, login } from './helpers.js';
import { displayAppearanceSchema, followsHouseholdAppearance, MAX_BACKGROUND_DATA_URL } from '../shared/display.js';
import { THEMES } from '../web/src/lib/themes.js';

const DEFAULT_APPEARANCE = { theme: { id: 'slate', auto: false, darkId: 'slate', lightId: 'warm', custom: THEMES[0].tokens }, background: { kind: 'theme', value: 'theme' }, tint: 0, tintMode: 'dark', blur: 0, panelOpacity: 100, preset: 'clear' };

const backup = () => ({ format: 'reelcipe-backup', version: 1, recipes: [{
  id: randomUUID(), title: 'Reelcipe lemon pasta', ingredients: ['200 g spaghetti', '2 tbsp olive oil'],
  steps: ['Cook the pasta.', 'Toss with oil.'], servings: '2', time: '15 minutes',
  sourceUrl: 'https://www.instagram.com/reel/Example/', platform: 'Instagram', creator: 'Test cook',
  image: '', sourceText: 'A recipe captured on the phone.', createdAt: 1, updatedAt: 2,
}] });

test('appearance scope shares with displays only unless all-device sharing is on', () => {
  assert.equal(followsHouseholdAppearance(undefined, false), false);
  assert.equal(followsHouseholdAppearance({ displayAppearanceShared: true }, false), false);
  assert.equal(followsHouseholdAppearance({ displayAppearanceShared: true }, true), true);
  assert.equal(followsHouseholdAppearance({ displayAppearanceShared: false }, true), false);
  assert.equal(followsHouseholdAppearance({ displayAppearanceShared: false, displayAppearanceSharedAll: true }, false), true);
  assert.equal(followsHouseholdAppearance({ displayAppearanceSharedAll: true }, false), true);
});

test('the household decides which screens follow its saved look', async (t) => {
  const server = await startServer(); t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const first = await admin.json<any>(await admin.get('/api/bootstrap'));
  assert.equal(first.household.settings.displayAppearanceShared, true, 'connected screens follow the saved look by default');
  assert.equal(first.household.settings.displayAppearanceSharedAll, false, 'phones and computers keep private looks by default');
  assert.equal((await admin.patch('/api/settings', { settings: { displayAppearanceShared: false } })).status, 200);
  const off = await admin.json<any>(await admin.get('/api/settings'));
  assert.equal(off.settings.displayAppearanceShared, false);
  const tv = (await login(server, first.me.id, '1234', 'tv')).client;
  assert.equal((await tv.patch('/api/settings', { settings: { displayAppearanceShared: true } })).status, 403, 'a TV session cannot change the household switch');
  assert.equal((await admin.patch('/api/settings', { settings: { displayAppearanceShared: 'yes' } })).status, 400);
  assert.equal((await admin.patch('/api/settings', { settings: { displayAppearanceSharedAll: 'yes' } })).status, 400);
  assert.equal((await admin.patch('/api/settings', { settings: { displayAppearanceSharedAll: true } })).status, 200);
  assert.equal((await admin.json<any>(await admin.get('/api/settings'))).settings.displayAppearanceSharedAll, true);
  assert.equal((await tv.patch('/api/settings', { settings: { displayAppearanceSharedAll: false } })).status, 403, 'a TV session cannot change the all-device switch');
});

test('display settings validate appearance and synchronize it through bootstrap', async (t) => {
  for (const theme of THEMES) assert.ok(displayAppearanceSchema.safeParse({ ...DEFAULT_APPEARANCE, theme: { ...DEFAULT_APPEARANCE.theme, custom: theme.tokens } }).success, theme.id);
  const server = await startServer(); t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const appearance = { ...DEFAULT_APPEARANCE, theme: { ...DEFAULT_APPEARANCE.theme, id: 'warm' }, panelOpacity: 88 };
  const update = await admin.patch('/api/settings', { settings: { displayAppearance: appearance } });
  assert.equal(update.status, 200, await update.clone().text());
  const tv = (await login(server, body.bootstrap.me.id, '1234', 'tv')).client;
  const bootstrap = await tv.json<any>(await tv.get('/api/bootstrap'));
  assert.deepEqual(bootstrap.household.settings.displayAppearance, appearance);
  assert.equal((await tv.patch('/api/settings', { settings: { displayAppearance: appearance } })).status, 403);
  const bad = { ...appearance, background: { kind: 'image', value: 'https://tracking.example/pixel' } };
  assert.equal((await admin.patch('/api/settings', { settings: { displayAppearance: bad } })).status, 400);
  assert.deepEqual((await admin.json<any>(await admin.get('/api/bootstrap'))).household.settings.displayAppearance, appearance);
});

test('Reelcipe backup preview, selected import, duplicate skip and invalid-file rejection preserve the cookbook', async (t) => {
  const server = await startServer(); t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const file = backup();
  assert.equal((await client(server).post('/api/recipes/reelcipe/preview', file)).status, 401);
  const tv = (await login(server, body.bootstrap.me.id, '1234', 'tv')).client;
  assert.equal((await tv.post('/api/recipes/reelcipe', { backup: file, selectedIds: [file.recipes[0].id] })).status, 403);
  const response = await admin.post('/api/recipes/reelcipe/preview', file);
  assert.equal(response.status, 200, await response.clone().text());
  const preview = (await admin.json<any>(response)).recipes[0];
  assert.equal(preview.draft.ingredients[0].name, '200 g spaghetti');
  assert.equal(preview.draft.sourceAttribution, 'Test cook · Instagram · Imported from Reelcipe');
  assert.match(preview.draft.notes, /15 minutes/);
  assert.equal((await admin.json<any>(await admin.get('/api/recipes'))).total, 0);
  const selectedIds = [file.recipes[0].id];
  assert.deepEqual(await admin.json<any>(await admin.post('/api/recipes/reelcipe', { backup: file, selectedIds })), { imported: 1, skipped: 0 });
  assert.deepEqual(await admin.json<any>(await admin.post('/api/recipes/reelcipe', { backup: file, selectedIds })), { imported: 0, skipped: 1 });
  const newer = backup(); newer.recipes.push({ ...newer.recipes[0], id: randomUUID(), title: 'Second recipe', ingredients: ['x'.repeat(601)] });
  assert.equal((await admin.post('/api/recipes/reelcipe', { backup: newer, selectedIds: newer.recipes.map((item) => item.id) })).status, 400);
  assert.equal((await admin.post('/api/recipes/reelcipe', { backup: file, selectedIds: [randomUUID()] })).status, 400);
  assert.equal((await admin.post('/api/recipes/reelcipe/preview', { ...file, version: 2 })).status, 400);
  assert.equal((await admin.json<any>(await admin.get('/api/recipes'))).total, 1);
});

test('background fit and position round-trip without modifying visual adjustments', async (t) => {
  const largeImage = 'data:image/jpeg;base64,' + 'A'.repeat(1_000_000);
  assert.ok(displayAppearanceSchema.safeParse({ ...DEFAULT_APPEARANCE, background: { kind: 'image', value: largeImage } }).success);
  assert.equal(displayAppearanceSchema.safeParse({ ...DEFAULT_APPEARANCE, background: { kind: 'image', value: 'data:image/jpeg;base64,' + 'A'.repeat(MAX_BACKGROUND_DATA_URL) } }).success, false);
  const server = await startServer(); t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const largeRes = await admin.patch('/api/settings', { settings: { displayAppearance: { ...DEFAULT_APPEARANCE, background: { kind: 'image', value: largeImage } } } });
  assert.equal(largeRes.status, 200, await largeRes.clone().text());
  assert.equal((await admin.json<any>(await admin.get('/api/bootstrap'))).household.settings.displayAppearance.background.value, largeImage);
  const original = { ...DEFAULT_APPEARANCE, tint: 37, blur: 7, panelOpacity: 91,
    background: { kind: 'image', value: 'data:image/png;base64,iVBORw0KGgo=' } };
  assert.equal((await admin.patch('/api/settings', { settings: { displayAppearance: original } })).status, 200);
  for (const fit of ['cover', 'contain', 'stretch']) {
    const appearance = { ...original, background: { ...original.background, fit, position: 'bottom right' } };
    const res = await admin.patch('/api/settings', { settings: { displayAppearance: appearance } });
    assert.equal(res.status, 200, await res.clone().text());
    const saved = (await admin.json<any>(await admin.get('/api/bootstrap'))).household.settings.displayAppearance;
    assert.deepEqual(saved, appearance);
  }
  for (const background of [{ ...original.background, fit: 'tile' }, { ...original.background, position: 'url(https://example.org)' }]) {
    assert.equal((await admin.patch('/api/settings', { settings: { displayAppearance: { ...original, background } } })).status, 400);
  }
  const saved = (await admin.json<any>(await admin.get('/api/bootstrap'))).household.settings.displayAppearance;
  assert.equal(saved.background.fit, 'stretch'); assert.equal(saved.tint, 37); assert.equal(saved.blur, 7); assert.equal(saved.panelOpacity, 91);
});
