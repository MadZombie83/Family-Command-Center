import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer, setupHousehold, client, login } from './helpers.js';
import { MISC_CATEGORY, canonicalRecipeCategory, emptyRecipe } from '../shared/recipes.js';
import { exec, get, run } from '../server/db.js';
import { getRecipe } from '../server/services/recipes.js';

const PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkMADAAAcAAf8B9gAAAABJRU5ErkJggg==';
const draft = {
  ...emptyRecipe(), title: 'Family lentil soup', description: 'Dinner for a cold day.',
  ingredients: [{ name: 'lentils', quantity: '1½', unit: 'cups' }, { name: 'water', quantity: '4', unit: 'cups' }],
  instructions: ['Rinse lentils.', 'Simmer until tender.'], servings: '4 servings',
  prepMinutes: 10, cookMinutes: 20, category: 'Dinner', dietaryLabels: ['Vegetarian'],
  sourceUrl: 'https://recipes.example.org/soup', sourceAttribution: 'Family test kitchen',
  notes: 'Use the large pot.', favorite: true, photo: PHOTO,
};

test('one shelf per category, however another cookbook spells the name', async (t) => {
  assert.equal(canonicalRecipeCategory('Desserts'), 'Dessert');
  assert.equal(canonicalRecipeCategory('  side  '), 'Side dish');
  assert.equal(canonicalRecipeCategory('DRINKS'), 'Drink');
  assert.equal(canonicalRecipeCategory(''), MISC_CATEGORY);
  assert.equal(canonicalRecipeCategory('Misc'), MISC_CATEGORY);
  assert.equal(canonicalRecipeCategory('Baking'), 'Baking', 'a new name is kept, never thrown away');
  assert.equal(canonicalRecipeCategory('baking', ['Baking']), 'Baking', 'the household spelling wins');
  assert.equal(canonicalRecipeCategory('Desserts', ['Desserts']), 'Desserts', 'a household shelf keeps its own spelling');

  const server = await startServer();
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const created = await admin.post('/api/recipes', {
    ...draft, title: 'Phone cake', sourceUrl: '', category: 'Desserts',
  });
  assert.equal(created.status, 201, await created.clone().text());
  const recipe = (await admin.json<any>(created)).recipe;
  assert.equal(recipe.category, 'Dessert', 'the Cookbook files it under the starter name');
  const categories = (await admin.json<any>(await admin.get('/api/recipes/categories'))).categories as string[];
  assert.ok(categories.includes('Dessert'));
  assert.ok(!categories.includes('Desserts'), 'the list has no second shelf with the same meaning');
});

test('Cookbook CRUD, literal search, filters, photos, duplicates and concurrent edits use the household API', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const created = await admin.post('/api/recipes', draft);
  assert.equal(created.status, 201, await created.clone().text());
  const recipe = (await admin.json<any>(created)).recipe;
  assert.deepEqual(recipe.ingredients, draft.ingredients);
  assert.equal(recipe.version, 1);
  assert.throws(() => getRecipe('other-household', recipe.id));
  const list = await admin.json<any>(await admin.get('/api/recipes?q=lentils&favorite=true&category=Dinner&maxMinutes=30'));
  assert.equal(list.total, 1);
  assert.equal(list.recipes[0].hasPhoto, true);
  assert.equal('photo' in list.recipes[0], false, 'collection responses avoid full-size photo payloads');
  assert.equal((await admin.json<any>(await admin.get('/api/recipes?maxMinutes=15'))).total, 0);
  assert.equal((await admin.json<any>(await admin.get('/api/recipes?q=%25'))).total, 0, 'search wildcards are treated literally');
  const photo = await admin.get('/api/recipes/' + recipe.id + '/photo');
  assert.equal(photo.status, 200);
  assert.equal(photo.headers.get('content-type'), 'image/png');
  assert.equal(photo.headers.get('cache-control'), 'no-store');

  const duplicate = await admin.post('/api/recipes', { ...draft, title: 'A different soup title' });
  assert.equal(duplicate.status, 409);
  assert.equal((await admin.json<any>(duplicate)).error, 'recipe_duplicate');
  const alternate = await admin.post('/api/recipes', { ...draft, title: 'A different soup title', allowDuplicate: true });
  assert.equal(alternate.status, 201);
  const updated = await admin.put('/api/recipes/' + recipe.id, { ...draft, title: 'Updated soup', version: recipe.version, allowDuplicate: true });
  assert.equal(updated.status, 200, await updated.clone().text());
  const saved = (await admin.json<any>(updated)).recipe;
  assert.equal(saved.version, 2);
  assert.equal((await admin.put('/api/recipes/' + recipe.id, { ...draft, version: 1 })).status, 409);
  assert.equal((await admin.del('/api/recipes/' + recipe.id + '?version=1')).status, 409);
  const favorite = await admin.patch('/api/recipes/' + recipe.id + '/favorite', { favorite: false, version: 2 });
  assert.equal(favorite.status, 200);
  assert.equal((await admin.json<any>(favorite)).recipe.favorite, false);
  assert.equal((await admin.del('/api/recipes/' + recipe.id + '?version=3')).status, 204);
  assert.equal((await admin.get('/api/recipes/' + recipe.id)).status, 404);
  assert.equal((await admin.get('/api/dashboard')).status, 200);
  assert.equal((await admin.get('/api/groceries')).status, 200);
  assert.equal(body.bootstrap.me.role, 'admin');
});

test('Cookbook permissions, TV editing lock, imports and public admission are enforced before data access', async (t) => {
  const server = await startServer({ config: {
    httpsDomain: 'cookbook.example.org', publicUrl: 'https://cookbook.example.org', trustProxy: true,
  } });
  t.after(() => server.close());
  const { admin, cookie: adminCookie, body } = await setupHousehold(server);
  const created = await admin.json<any>(await admin.post('/api/recipes', draft));
  const id = created.recipe.id;
  assert.equal((await client(server).get('/api/recipes')).status, 401);
  assert.equal((await client(server).get('/api/recipes/' + id + '/photo')).status, 401);
  const childCreated = await admin.json<any>(await admin.post('/api/profiles', {
    displayName: 'Young cook', role: 'child', color: '#22c55e', avatar: 'C', pin: '2468',
  }));
  const child = (await login(server, childCreated.profile.id, '2468')).client;
  assert.equal((await child.get('/api/recipes')).status, 200);
  assert.equal((await child.post('/api/recipes', draft)).status, 403);
  assert.equal((await child.post('/api/recipes/import', { url: draft.sourceUrl })).status, 403);
  await admin.put('/api/profiles/' + childCreated.profile.id + '/permissions', {
    permissions: { view_recipes: false, edit_recipes: true },
  });
  assert.equal((await child.get('/api/recipes/' + id)).status, 403);
  assert.equal((await child.post('/api/recipes', draft)).status, 403, 'edit permission also requires view permission');
  const tv = (await login(server, body.bootstrap.me.id, 'correct-horse-battery', 'tv')).client;
  assert.equal((await tv.get('/api/recipes/' + id)).status, 200);
  assert.equal((await tv.post('/api/recipes', draft)).status, 403);

  const edge = (url: string, cookie = '') => server.app.inject({
    url, remoteAddress: '127.0.0.1',
    headers: { host: 'cookbook.example.org', 'x-forwarded-host': 'cookbook.example.org',
      'x-forwarded-for': '198.51.100.20', 'x-forwarded-proto': 'https', cookie },
  });
  assert.equal((await edge('/api/recipes')).statusCode, 403);
  assert.equal((await edge('/api/recipes/' + id + '/photo')).statusCode, 403);
  assert.match((await edge('/cookbook/' + id)).body, /Use the private link/);
  assert.equal((await edge('/api/recipes', adminCookie)).statusCode, 200);
  const badImport = await admin.post('/api/recipes/import', { url: 'http://169.254.169.254/latest/meta-data/' });
  assert.equal(badImport.status, 400);
  assert.equal((await admin.json<any>(await admin.get('/api/recipes'))).total, 1, 'an import preview never saves a recipe');
  for (const sourceUrl of ['javascript:alert(1)', 'https://user:password@example.org/recipe']) {
    assert.equal((await admin.post('/api/recipes', { ...draft, sourceUrl, allowDuplicate: true })).status, 400);
  }
  assert.equal((await admin.post('/api/recipes', { ...draft, photo: 'data:image/svg+xml;base64,PHN2Zz4=', allowDuplicate: true })).status, 400);
});

test('recipe export, database snapshots and restart preserve recipes and private photos', async (t) => {
  const server = await startServer();
  const { admin } = await setupHousehold(server);
  const recipe = (await admin.json<any>(await admin.post('/api/recipes', draft))).recipe;
  const exported = await admin.json<any>(await admin.get('/api/admin/export'));
  assert.equal(exported.recipes[0].title, draft.title);
  assert.equal(exported.recipes[0].photo, PHOTO);
  assert.equal(exported.recipes[0].source_url, draft.sourceUrl);
  const backup = await admin.post('/api/admin/backup');
  assert.equal(backup.status, 200);
  const dir = mkdtempSync(path.join(tmpdir(), 'fcc-cookbook-restore-'));
  const dbFile = path.join(dir, 'restored.db');
  writeFileSync(dbFile, Buffer.from(await backup.arrayBuffer()));
  const cookie = admin.cookie;
  await server.close();
  const restored = await startServer({ dir, dbFile });
  t.after(() => restored.close());
  const result = await client(restored, cookie).json<any>(await client(restored, cookie).get('/api/recipes/' + recipe.id));
  assert.equal(result.recipe.title, recipe.title);
  assert.equal(result.recipe.photo, PHOTO);
});

test('Cookbook categories list the starter names, keep Miscellaneous last and accept new names', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const start = await admin.json<any>(await admin.get('/api/recipes/categories'));
  assert.ok(start.categories.includes('Dinner'), 'the starter categories are offered');
  assert.equal(start.categories.at(-1), 'Miscellaneous', 'Miscellaneous stays last');

  const blank = await admin.json<any>(await admin.post('/api/recipes', {
    ...draft, title: 'Plain toast', sourceUrl: '', category: '',
  }));
  assert.equal(blank.recipe.category, 'Miscellaneous', 'a recipe without a category joins Miscellaneous');

  const created = await admin.post('/api/recipes/categories', { name: '  Sunday   roast ' });
  assert.equal(created.status, 201, await created.clone().text());
  assert.equal((await admin.json<any>(created)).category, 'Sunday roast', 'spaces are trimmed and collapsed');
  const same = await admin.post('/api/recipes/categories', { name: 'sunday roast' });
  assert.equal(same.status, 200, 'a name that differs only by case is not a second category');
  const listed = (await admin.json<any>(await admin.get('/api/recipes/categories'))).categories;
  assert.equal(listed.filter((name: string) => name.toLowerCase() === 'sunday roast').length, 1);

  const before = await admin.json<any>(await admin.get('/api/recipes?category=' + encodeURIComponent('Sunday roast')));
  assert.equal(before.total, 0);
  const saved = await admin.json<any>(await admin.post('/api/recipes', {
    ...draft, title: 'Roast chicken', sourceUrl: '', category: 'Sunday roast',
  }));
  assert.equal(saved.recipe.category, 'Sunday roast');
  const after = await admin.json<any>(await admin.get('/api/recipes?category=' + encodeURIComponent('Sunday roast')));
  assert.equal(after.total, 1, 'the category filters recipes');
  assert.equal((await admin.json<any>(await admin.get('/api/recipes?category=Miscellaneous'))).total, 1);

  await admin.post('/api/recipes/categories', { name: 'Weeknight' });
  const removedEmpty = await admin.del('/api/recipes/categories?name=Weeknight');
  assert.equal(removedEmpty.status, 200, await removedEmpty.clone().text());
  assert.equal((await admin.json<any>(removedEmpty)).movedRecipes, 0);
  assert.ok(!(await admin.json<any>(await admin.get('/api/recipes/categories'))).categories.includes('Weeknight'));
  assert.equal((await admin.del('/api/recipes/categories?name=Dinner')).status, 400, 'starter categories stay');
  assert.equal((await admin.del('/api/recipes/categories?name=%20%20')).status, 400);

  const childCreated = await admin.json<any>(await admin.post('/api/profiles', {
    displayName: 'Young cook', role: 'child', color: '#22c55e', avatar: 'C', pin: '2468',
  }));
  const child = (await login(server, childCreated.profile.id, '2468')).client;
  assert.equal((await child.get('/api/recipes/categories')).status, 200, 'children can read the category list');
  assert.equal((await child.post('/api/recipes/categories', { name: 'Picnic' })).status, 403);
  assert.equal((await child.del('/api/recipes/categories?name=Sunday%20roast')).status, 403);
  assert.equal((await admin.post('/api/recipes/categories', { name: '   ' })).status, 400);

  const removed = await admin.del('/api/recipes/categories?name=' + encodeURIComponent('Sunday roast'));
  assert.equal(removed.status, 200, await removed.clone().text());
  const deleted = await admin.json<any>(removed);
  assert.equal(deleted.movedRecipes, 1);
  assert.ok(!deleted.categories.some((name: string) => name.toLowerCase() === 'sunday roast'));
  assert.equal((await admin.json<any>(await admin.get('/api/recipes?category=' + encodeURIComponent('Sunday roast')))).total, 0);
  assert.equal((await admin.json<any>(await admin.get('/api/recipes?category=Miscellaneous'))).total, 2);
  assert.equal((await admin.json<any>(await admin.get('/api/recipes/' + saved.recipe.id))).recipe.category, 'Miscellaneous');
  assert.equal(body.bootstrap.me.role, 'admin');
});

test('Cookbook migration is additive to existing households, meals, groceries and invitation mode', async (t) => {
  const server = await startServer();
  const { admin } = await setupHousehold(server);
  await admin.put('/api/meals', { date: '2027-01-15', mealType: 'dinner', title: 'Existing dinner', ingredients: ['Beans'] });
  await admin.post('/api/groceries/items', { name: 'Existing milk', quantity: '2', unit: 'liters' });
  const mealsBefore = get<{ count: number }>('SELECT COUNT(*) AS count FROM meal_entries')!.count;
  const groceriesBefore = get<{ count: number }>('SELECT COUNT(*) AS count FROM grocery_items')!.count;
  exec('DROP TABLE recipes');
  run('DELETE FROM schema_migrations WHERE version = 9');
  const cookie = admin.cookie;
  await server.close();
  const migrated = await startServer({ dir: server.dir });
  t.after(() => migrated.close());
  assert.equal(get<{ count: number }>('SELECT COUNT(*) AS count FROM meal_entries')!.count, mealsBefore);
  assert.equal(get<{ count: number }>('SELECT COUNT(*) AS count FROM grocery_items')!.count, groceriesBefore);
  const current = client(migrated, cookie);
  assert.equal((await current.get('/api/dashboard')).status, 200);
  assert.equal((await current.json<any>(await current.get('/api/recipes'))).total, 0);
  assert.equal((await current.json<any>(await current.get('/api/household-access'))).transition, false);
});
