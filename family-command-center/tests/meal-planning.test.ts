import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupHousehold, login, client } from './helpers.js';
import { emptyRecipe } from '../shared/recipes.js';
import { quantityNumber, reviewIngredients } from '../shared/meal-planning.js';
import { exec, get, run } from '../server/db.js';

const draft = { ...emptyRecipe(), title: 'Pancakes', servings: '4 servings',
  ingredients: [{ name: 'flour', quantity: '1½', unit: 'cups' }, { name: '2 eggs', quantity: '', unit: '' }, { name: 'salt to taste', quantity: '', unit: '' }],
  instructions: ['Whisk everything.', 'Cook in batches.'], notes: 'Grandma’s recipe' };

test('ingredient scaling handles fractions and imported lines, preserving ambiguous amounts for review', () => {
  assert.equal(quantityNumber('1½'), 1.5);
  assert.equal(quantityNumber('1 1/3'), 4 / 3);
  for (const value of ['1-2', '1 to 2', 'a pinch', '0', '1/0', '-1', '1e3']) assert.equal(quantityNumber(value), null);
  const rows = reviewIngredients([...draft.ingredients, { name: '1 to 2 cups milk', quantity: '', unit: '' },
    { name: '2 (14 oz) cans tomatoes', quantity: '', unit: '' }], 4, 6);
  assert.deepEqual(rows.slice(0, 2).map(({ name, quantity, unit }) => ({ name, quantity, unit })), [
    { name: 'flour', quantity: '2 1/4', unit: 'cups' }, { name: 'eggs', quantity: '3', unit: '' },
  ]);
  assert.equal(rows[2].name, 'salt to taste');
  assert.ok(rows[2].warning);
  assert.equal(rows[3].name, '1 to 2 cups milk');
  assert.equal(rows[4].name, '2 (14 oz) cans tomatoes');
  assert.ok(reviewIngredients(draft.ingredients, null, null).every((row) => row.warning));
  const tiny = reviewIngredients([{ name: 'spice', quantity: '1', unit: 'tsp' }], 1000, 0.000001)[0];
  assert.equal(tiny.quantity, '1', 'tiny quantities stay for review instead of rounding to zero');
  assert.ok(tiny.warning);
});

test('recipe to meal to groceries preserves snapshots, supports rescheduling and performs reviewed atomic transfers', async (t) => {
  const server = await startServer(); t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const recipe = (await admin.json(await admin.post('/api/recipes', draft))).recipe;
  const mealBody = { date: '2027-01-15', mealType: 'dinner', title: recipe.title, assignedTo: body.bootstrap.me.id,
    recipe: { id: recipe.id, version: recipe.version }, baseServings: 4, servings: 6 };
  const planned = await admin.put('/api/meals', mealBody);
  assert.equal(planned.status, 200, await planned.clone().text());
  const entry = (await admin.json(planned)).plan.entries[0];
  assert.equal(entry.hasRecipe, true); assert.equal(entry.servings, 6); assert.deepEqual(entry.ingredients, []);
  assert.equal((await admin.put('/api/meals', mealBody)).status, 409, 'occupied slots require an explicit edit');
  assert.equal((await admin.put('/api/meals', { ...mealBody, id: entry.id, version: 99 })).status, 409);
  await admin.put('/api/recipes/' + recipe.id, { ...draft, title: 'Edited in Cookbook', ingredients: [{ name: 'water', quantity: '1', unit: 'cup' }], version: 1 });
  assert.equal((await admin.json(await admin.get(`/api/meals/${entry.id}/details`))).recipe.title, 'Pancakes');
  const moved = await admin.put('/api/meals', { ...mealBody, recipe: undefined, id: entry.id, version: 1, date: '2027-01-22' });
  assert.equal(moved.status, 200, await moved.clone().text());
  const updated = (await admin.json(moved)).plan.entries[0];
  assert.equal(updated.id, entry.id); assert.equal(updated.version, 2);
  assert.equal((await admin.json(await admin.get('/api/groceries?week=2027-01-15'))).mealPlan.entries.length, 0);
  await admin.del('/api/recipes/' + recipe.id + '?version=2');
  const source = { mealId: entry.id, version: updated.version };
  const preview = await admin.json(await admin.post('/api/meal-ingredients/preview', source));
  assert.equal(preview.recipe.title, 'Pancakes', 'deleting the original preserves cooking details');
  const grocery = await admin.json(await admin.get('/api/groceries'));
  await admin.post('/api/groceries/items', { name: 'flour', quantity: '1/2', unit: 'cup', note: 'Buy organic', listId: grocery.listId });
  let flour = get<any>('SELECT * FROM grocery_items WHERE name = ?', 'flour')!;
  const input = { source, requestKey: 'request-one', listId: grocery.listId, rows: [
    { name: 'flour', quantity: '2 1/4', unit: 'cups', mergeId: flour.id, mergeVersion: flour.version },
    { name: 'eggs', quantity: '3', unit: '' },
  ] };
  const replies = await Promise.all([admin.post('/api/meal-ingredients/transfer', input), admin.post('/api/meal-ingredients/transfer', input)]);
  for (const response of replies) { assert.equal(response.status, 200, await response.clone().text()); assert.deepEqual(await admin.json(response), { added: 1, merged: 1 }); }
  flour = get<any>('SELECT * FROM grocery_items WHERE id = ?', flour.id)!;
  assert.equal(flour.quantity, '2 3/4'); assert.equal(flour.unit, 'cup'); assert.equal(flour.note, 'Buy organic');
  assert.equal(get<any>("SELECT COUNT(*) count FROM grocery_items WHERE name='eggs'")!.count, 1);
  assert.equal((await admin.post('/api/meal-ingredients/transfer', { ...input, rows: [{ name: 'milk', quantity: '1', unit: 'l' }] })).status, 409);
  const stale = { ...input, requestKey: 'request-two', rows: [input.rows[1], input.rows[0]] };
  assert.equal((await admin.post('/api/meal-ingredients/transfer', stale)).status, 409);
  assert.equal(get<any>("SELECT COUNT(*) count FROM grocery_items WHERE name='eggs'")!.count, 1, 'all rows roll back on conflict');
  run('UPDATE grocery_items SET done = 1 WHERE id = ?', flour.id);
  assert.equal((await admin.post('/api/meal-ingredients/transfer', { ...input, requestKey: 'request-done', rows: [{ ...input.rows[0], mergeVersion: flour.version }] })).status, 409);
  const separate = await admin.post('/api/meal-ingredients/transfer', { ...input, requestKey: 'request-separate', rows: [{ name: 'flour', quantity: '1', unit: 'kg' }] });
  assert.equal(separate.status, 200);
  assert.equal(get<any>('SELECT done FROM grocery_items WHERE id = ?', flour.id)!.done, 1);
  assert.equal((await admin.del(`/api/meals/${entry.id}?version=1`)).status, 409);
  assert.equal((await admin.del(`/api/meals/${entry.id}?version=2`)).status, 200);
  assert.equal((await admin.post('/api/meal-ingredients/transfer', input)).status, 200, 'lost-response retry survives removal of source meal');
});

test('meal snapshot permissions, receipt retries, TV locks and handwritten meals are enforced', async (t) => {
  const server = await startServer(); t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const recipe = (await admin.json(await admin.post('/api/recipes', draft))).recipe;
  const planned = await admin.json(await admin.put('/api/meals', { date: '2027-02-01', title: 'Private dinner', recipe: { id: recipe.id, version: 1 } }));
  const entry = planned.plan.entries[0];
  const parent = (await admin.json(await admin.post('/api/profiles', { displayName: 'Cook', role: 'parent', pin: '5678' }))).profile;
  const cook = (await login(server, parent.id, '5678')).client;
  const grocery = await admin.json(await admin.get('/api/groceries'));
  const input = { source: { mealId: entry.id, version: 1 }, listId: grocery.listId, requestKey: 'permission-retry', rows: [{ name: 'eggs', quantity: '2', unit: '' }] };
  assert.equal((await cook.post('/api/meal-ingredients/transfer', input)).status, 200);
  await admin.put(`/api/profiles/${parent.id}/permissions`, { permissions: { view_recipes: false } });
  for (const response of [await cook.get(`/api/meals/${entry.id}/details`), await cook.post('/api/meal-ingredients/preview', input.source),
    await cook.post('/api/meal-ingredients/transfer', input), await cook.post(`/api/meals/${entry.id}/shopping`)]) assert.equal(response.status, 403);
  const visible = await cook.json(await cook.get('/api/groceries?week=2027-02-01'));
  assert.equal(JSON.stringify(visible.mealPlan).includes('Grandma'), false);
  assert.equal(JSON.stringify(visible.mealPlan).includes('Whisk'), false);
  assert.equal((await client(server).get(`/api/meals/${entry.id}/details`)).status, 401);
  const tv = (await login(server, body.bootstrap.me.id, 'correct-horse-battery', 'tv')).client;
  assert.equal((await tv.get(`/api/meals/${entry.id}/details`)).status, 200);
  assert.equal((await tv.post('/api/meal-ingredients/transfer', input)).status, 403);
  assert.equal((await tv.put('/api/meals', { date: '2027-02-02', title: 'Blocked' })).status, 403);
  const legacy = await admin.json(await admin.put('/api/meals', { date: '2027-02-02', title: 'Handwritten tacos', ingredients: ['tortillas', 'cheese'] }));
  const tacos = legacy.plan.entries.find((value: any) => value.title === 'Handwritten tacos');
  assert.equal((await cook.get(`/api/meals/${tacos.id}/details`)).status, 200);
  assert.equal((await cook.post('/api/meal-ingredients/transfer', { ...input, source: { mealId: tacos.id, version: 1 }, requestKey: 'legacy-review', rows: [{ name: 'tortillas', quantity: '1', unit: 'pack' }] })).status, 200);
});

test('migration 11 preserves existing meals and groceries, and new snapshots and receipts survive restart and export', async (t) => {
  let server = await startServer();
  t.after(()=>server.close());
  const currentSchemaVersion=get<{version:number}>('SELECT MAX(version) version FROM schema_migrations')!.version;
  const { admin } = await setupHousehold(server);
  await admin.put('/api/meals', { date: '2027-03-01', title: 'Old meal', ingredients: ['Beans'] });
  await admin.post('/api/groceries/items', { name: 'Existing milk', quantity: '2', unit: 'l' });
  exec(`DROP TABLE ingredient_transfers;
    ALTER TABLE meal_entries DROP COLUMN recipe_id;
    ALTER TABLE meal_entries DROP COLUMN recipe_snapshot;
    ALTER TABLE meal_entries DROP COLUMN base_servings;
    ALTER TABLE meal_entries DROP COLUMN servings;
    DELETE FROM schema_migrations WHERE version = 11;`);
  const dir = server.dir, cookie = admin.cookie;
  await server.close();
  server = await startServer({ dir });
  let current = client(server, cookie);
  assert.equal(get<any>('SELECT MAX(version) version FROM schema_migrations')!.version, currentSchemaVersion);
  assert.equal(get<any>('SELECT title FROM meal_entries')!.title, 'Old meal');
  assert.equal(get<any>('SELECT name FROM grocery_items')!.name, 'Existing milk');
  const recipe = (await current.json(await current.post('/api/recipes', draft))).recipe;
  const plan = await current.json(await current.put('/api/meals', { date: '2027-03-02', title: 'Snapshot meal', recipe: { id: recipe.id, version: 1 }, baseServings: 4, servings: 8 }));
  const entry = plan.plan.entries.find((value: any) => value.hasRecipe);
  const lists = await current.json(await current.get('/api/groceries'));
  const transfer = { source: { mealId: entry.id, version: 1 }, requestKey: 'restart-receipt', listId: lists.listId, rows: [{ name: 'eggs', quantity: '4', unit: '' }] };
  assert.equal((await current.post('/api/meal-ingredients/transfer', transfer)).status, 200);
  const exported = await current.json(await current.get('/api/admin/export'));
  assert.equal(exported.ingredient_transfers.length, 1);
  assert.ok(exported.meal_entries.some((value: any) => value.recipe_snapshot?.includes('Grandma')));
  await server.close();
  server = await startServer({ dir }); t.after(() => server.close());
  current = client(server, cookie);
  assert.equal((await current.json(await current.get(`/api/meals/${entry.id}/details`))).servings, 8);
  assert.equal((await current.post('/api/meal-ingredients/transfer', transfer)).status, 200);
  assert.equal(get<any>("SELECT COUNT(*) count FROM grocery_items WHERE name='eggs'")!.count, 1);
});
