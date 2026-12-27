import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { startServer, setupHousehold, client, login, restartableServer, type TestServer } from './helpers.js';
import {run} from '../server/db.js';

const draft = (title: string, overrides: Record<string, unknown> = {}) => ({
  title,
  description: '',
  ingredients: [{ name: '200 g spaghetti', quantity: '', unit: '' }],
  instructions: ['Cook the pasta.'],
  servings: '2',
  prepMinutes: null,
  cookMinutes: 15,
  category: '',
  dietaryLabels: [],
  sourceUrl: '',
  sourceAttribution: 'Reelcipe',
  photo: null,
  notes: '',
  favorite: false,
  ...overrides,
});

function payloadToken(payload: string): string {
  assert.ok(payload.startsWith('fcc1:'), 'the QR carries the documented fcc1 payload');
  const parsed = JSON.parse(decodeURIComponent(payload.slice(5))) as { url: string; token: string; code: string };
  assert.match(parsed.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(parsed.code, /^\d{6}$/);
  return parsed.token;
}

function phone(server: TestServer, token: string) {
  const call = (method: string, path: string, body?: unknown) => fetch(`${server.base}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      authorization: `Bearer ${token}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { get: (path: string) => call('GET', path), post: (path: string, body?: unknown) => call('POST', path, body) };
}

async function pairPhone(server: TestServer, admin: ReturnType<typeof client>, name = 'Test phone') {
  const response = await admin.post('/api/app-links/reelcipe/pair');
  assert.equal(response.status, 200, await response.clone().text());
  const pairing = await admin.json<{ id: string; payload: string; code: string }>(response);
  const token = payloadToken(pairing.payload);
  const redeemed = await client(server).post('/api/reelcipe/pair', { token, name });
  assert.equal(redeemed.status, 200, await redeemed.clone().text());
  const body = await redeemed.json() as { token: string; householdName: string };
  assert.equal(body.token, token, 'the phone keeps the token it redeemed');
  assert.equal(body.householdName, 'Test Household');
  return { id: pairing.id, token: body.token, client: phone(server, body.token) };
}

test('a pairing code made from the LAN page still carries the public HTTPS address', async (t) => {
  const server = await startServer({
    config: { sharedHttpsDomain: 'hilsbosfcc.duckdns.org', publicUrl: 'https://hilsbosfcc.duckdns.org' },
  });
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);

  // The parent is browsing the LAN page (http://<lan-ip>:8123); the code must
  // still send the phone to the address that answers away from home.
  const response = await admin.post('/api/app-links/reelcipe/pair');
  assert.equal(response.status, 200, await response.clone().text());
  const pairing = await admin.json<{ payload: string; url: string }>(response);
  assert.equal(pairing.url, 'https://hilsbosfcc.duckdns.org');
  const parsed = JSON.parse(decodeURIComponent(pairing.payload.slice(5))) as { url: string };
  assert.equal(parsed.url, 'https://hilsbosfcc.duckdns.org',
    'the QR carries the public name, not the LAN address the parent browsed from');
});

test('a phone pairs once, and only a valid token reaches the cookbook', async (t) => {
  const server = await startServer(); t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);

  // Nothing is reachable without the token, even though no session is needed.
  assert.equal((await client(server).post('/api/reelcipe/push', { recipes: [] })).status, 401);
  assert.equal((await client(server).post('/api/reelcipe/pair', { token: 'malformed' })).status, 400);
  assert.equal((await client(server).post('/api/reelcipe/pair', { code: '000000' })).status, 404);

  const { token, client: phoneClient, id } = await pairPhone(server, admin);
  const state = await phoneClient.get('/api/reelcipe/state');
  assert.equal(state.status, 200, await state.clone().text());
  const stateBody = await state.json() as any;
  assert.equal(stateBody.household.name, 'Test Household');
  assert.equal(stateBody.canEdit, true);

  // Pairing is single use: the same QR cannot make a second link.
  const reused = await client(server).post('/api/reelcipe/pair', { token });
  assert.ok([200, 404].includes(reused.status));

  // A television session is view-only, so it cannot approve a phone either.
  const tv = await login(server, body.bootstrap.me.id, '1234', 'tv');
  assert.equal((await tv.client.post('/api/app-links/reelcipe/pair')).status, 403);

  // Revoking stops the token immediately.
  assert.equal((await admin.del(`/api/app-links/${id}`)).status, 200);
  assert.equal((await phoneClient.get('/api/reelcipe/state')).status, 401);
});

test('recipes push once, update in place, and never duplicate an imported copy', async (t) => {
  const server = await startServer(); t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const { client: phoneClient } = await pairPhone(server, admin);

  const externalId = randomUUID();
  const first = await phoneClient.post('/api/reelcipe/push', {
    recipes: [{ externalId, updatedAt: 1_000, draft: draft('Lemon pasta') }],
  });
  assert.equal(first.status, 200, await first.clone().text());
  const created = (await first.json() as any).results[0];
  assert.equal(created.status, 'created');

  // The same change sent twice is an update, not a second recipe.
  const repeat = (await (await phoneClient.post('/api/reelcipe/push', {
    recipes: [{ externalId, updatedAt: 1_000, draft: draft('Lemon pasta') }],
  })).json() as any).results[0];
  assert.equal(repeat.status, 'unchanged');
  assert.equal(repeat.recipeId, created.recipeId);

  const edited = (await (await phoneClient.post('/api/reelcipe/push', {
    recipes: [{ externalId, updatedAt: 2_000, draft: draft('Lemon pasta', { servings: '4' }) }],
  })).json() as any).results[0];
  assert.equal(edited.status, 'updated');
  assert.equal(edited.version, created.version + 1);

  // An older copy from the same phone cannot roll the recipe back.
  const stale = (await (await phoneClient.post('/api/reelcipe/push', {
    recipes: [{ externalId, updatedAt: 1_500, draft: draft('Lemon pasta', { servings: '1' }) }],
  })).json() as any).results[0];
  assert.equal(stale.status, 'stale');

  // A household recipe with the same title (for example from a backup import) is adopted.
  const householdCopy = await admin.post('/api/recipes', draft('Baked ziti'));
  assert.equal(householdCopy.status, 201, await householdCopy.clone().text());
  const before = (await admin.json<any>(await admin.get('/api/recipes'))).total;
  const second = await phoneClient.post('/api/reelcipe/push', {
    recipes: [{ externalId: randomUUID(), updatedAt: 4_000, draft: draft('Baked ziti', { instructions: ['Layer and bake.'] }) }],
  });
  const secondResult = (await second.json() as any).results[0];
  assert.equal(secondResult.status, 'conflict', 'a differing first-sync match requires confirmation');
  const after = (await admin.json<any>(await admin.get('/api/recipes'))).total;
  assert.equal(after, before, 'no second copy of the same dish was added');
});

test('the pairing limit is kept in the database, so a restart or a second server still counts', async (t) => {
  const { first, restart } = await restartableServer(t, 'fcc-pair-');
  await setupHousehold(first);
  const attempt = (server: TestServer) => client(server).post('/api/reelcipe/pair', { token: `bad-${'x'.repeat(40)}` });

  for (let index = 0; index < 12; index++) {
    const checked = await attempt(first);
    assert.notEqual(checked.status, 429, `attempt ${index + 1} is checked, not limited`);
  }
  const blocked = await attempt(first);
  assert.equal(blocked.status, 429, 'the thirteenth attempt waits');

  // The count is on disk, so a fresh process on the same file starts blocked.
  const second = await restart();
  assert.equal((await attempt(second)).status, 429, 'a restart does not clear the count');
});

test('the pairing limit uses the validated proxy client address, not the proxy loopback peer', async (t) => {
  const server = await startServer({
    config: {
      publicUrl: 'https://fcc-proxy.example.test', trustProxy: true, httpsDomain: 'fcc-proxy.example.test',
    },
  });
  t.after(() => server.close());
  await setupHousehold(server);
  const attempt = (ip: string) => server.app.inject({
    method: 'POST', url: '/api/reelcipe/pair', remoteAddress: '127.0.0.1',
    headers: {
      host: 'fcc-proxy.example.test', 'x-forwarded-host': 'fcc-proxy.example.test',
      'x-forwarded-proto': 'https', 'x-forwarded-for': ip, origin: 'https://fcc-proxy.example.test',
      'content-type': 'application/json',
    },
    payload: { token: `bad-${'x'.repeat(40)}` },
  });
  for (let index = 0; index < 12; index += 1) {
    assert.notEqual((await attempt('198.51.100.10')).statusCode, 429, `first client attempt ${index + 1} is checked`);
  }
  assert.equal((await attempt('198.51.100.10')).statusCode, 429, 'the first client reaches the limit');
  assert.notEqual((await attempt('198.51.100.11')).statusCode, 429, 'a different public client keeps its own allowance');
});

test('a phone recipe joins the same category the household Cookbook uses', async (t) => {
  const server = await startServer(); t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const { client: phoneClient } = await pairPhone(server, admin);

  // The phone's own words for a starter category land on the FCC shelf.
  const cases: [string, string, string][] = [
    ['Phone cake', 'Desserts', 'Dessert'],
    ['Phone salad', 'Sides', 'Side dish'],
    ['Phone lemonade', 'Drinks', 'Drink'],
    ['Phone toast', '', 'Miscellaneous'],
    ['Phone loaf', 'Baking', 'Baking'],
  ];
  for (const [title, sent, expected] of cases) {
    const pushed = await phoneClient.post('/api/reelcipe/push', {
      recipes: [{ externalId: randomUUID(), updatedAt: 1_000, draft: draft(title, { category: sent }) }],
    });
    assert.equal(pushed.status, 200, await pushed.clone().text());
    const result = (await pushed.json() as any).results[0];
    assert.equal(result.status, 'created');
    const recipe = (await admin.json<any>(await admin.get(`/api/recipes/${result.recipeId}`))).recipe;
    assert.equal(recipe.category, expected, `${sent || '(none)'} should be filed as ${expected}`);
  }

  // The same recipe sent again is unchanged, because the name is read before
  // the comparison rather than written twice.
  const repeatId = randomUUID();
  const firstPush = (await (await phoneClient.post('/api/reelcipe/push', {
    recipes: [{ externalId: repeatId, updatedAt: 2_000, draft: draft('Phone tart', { category: 'Desserts' }) }],
  })).json() as any).results[0];
  const repeatPush = (await (await phoneClient.post('/api/reelcipe/push', {
    recipes: [{ externalId: repeatId, updatedAt: 2_000, draft: draft('Phone tart', { category: 'Desserts' }) }],
  })).json() as any).results[0];
  assert.equal(repeatPush.status, 'unchanged');
  assert.equal(repeatPush.recipeId, firstPush.recipeId);

  // The household list carries the starter shelves and the phone's new name, and
  // the phone is told the same list.
  const householdCategories = (await admin.json<any>(await admin.get('/api/recipes/categories'))).categories as string[];
  const state = await admin.json<any>(await phoneClient.get('/api/reelcipe/state'));
  assert.deepEqual(state.categories, householdCategories, 'the phone and the Cookbook share one list');
  for (const name of ['Dessert', 'Side dish', 'Drink', 'Miscellaneous', 'Baking']) {
    assert.ok(state.categories.includes(name), `${name} should be on the shared list`);
  }
  const pulled = await admin.json<any>(await phoneClient.post('/api/reelcipe/pull', {}));
  assert.deepEqual(pulled.categories, householdCategories, 'a pull also carries the list');
});

test('an edit in both apps is a conflict until the cook decides, and never a silent overwrite', async (t) => {
  const server = await startServer(); t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const { client: phoneClient } = await pairPhone(server, admin);

  const externalId = randomUUID();
  const created = (await (await phoneClient.post('/api/reelcipe/push', {
    recipes: [{ externalId, updatedAt: 1_000, draft: draft('Chili') }],
  })).json() as any).results[0];

  // The household edits the recipe on the web.
  const current = (await admin.json<any>(await admin.get(`/api/recipes/${created.recipeId}`))).recipe;
  const householdEdit = await admin.put(`/api/recipes/${created.recipeId}`, {
    ...draft('Chili', { servings: '8' }),
    version: current.version,
  });
  assert.equal(householdEdit.status, 200, await householdEdit.clone().text());

  // The phone also edited it, so the push must not win on its own.
  const conflicted = (await (await phoneClient.post('/api/reelcipe/push', {
    recipes: [{ externalId, updatedAt: 2_000, draft: draft('Chili', { servings: '3' }) }],
  })).json() as any).results[0];
  assert.equal(conflicted.status, 'conflict');
  const unchanged = (await admin.json<any>(await admin.get(`/api/recipes/${created.recipeId}`))).recipe;
  assert.equal(unchanged.servings, '8', 'the household copy was left as it was');

  // The cook chooses their own copy: only then does it replace the household one.
  const forced = (await (await phoneClient.post('/api/reelcipe/push', {
    recipes: [{ externalId, updatedAt: 3_000, force: true, draft: draft('Chili', { servings: '3' }) }],
  })).json() as any).results[0];
  assert.equal(forced.status, 'updated');
  assert.equal((await admin.json<any>(await admin.get(`/api/recipes/${created.recipeId}`))).recipe.servings, '3');
});

test('deleting on the phone keeps a recipe a planned meal still uses', async (t) => {
  const server = await startServer(); t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const { client: phoneClient } = await pairPhone(server, admin);

  const planned = randomUUID();
  const plannedResult = (await (await phoneClient.post('/api/reelcipe/push', {
    recipes: [{ externalId: planned, updatedAt: 1_000, draft: draft('Sunday roast') }],
  })).json() as any).results[0];

  const meal = await admin.put('/api/meals', {
    date: new Date().toISOString().slice(0, 10),
    mealType: 'dinner',
    title: 'Sunday roast',
    recipe: { id: plannedResult.recipeId, version: plannedResult.version },
    baseServings: 2,
    servings: 2,
  });
  assert.equal(meal.status, 200, await meal.clone().text());
  const mealId = (await meal.json() as any).plan.entries[0].id as string;
  assert.ok(mealId);

  const kept = (await (await phoneClient.post('/api/reelcipe/push', {
    recipes: [{ externalId: planned, updatedAt: 2_000, deletedAt: 2_000 }],
  })).json() as any).results[0];
  assert.equal(kept.status, 'kept');
  assert.equal((await admin.get(`/api/recipes/${plannedResult.recipeId}`)).status, 200, 'the planned recipe stayed');
  assert.equal((await admin.get(`/api/meals/${mealId}/details`)).status, 200, 'the meal still resolves its recipe');

  // A recipe nothing uses is removed, and stays removed on the next sync.
  const loose = randomUUID();
  const looseResult = (await (await phoneClient.post('/api/reelcipe/push', {
    recipes: [{ externalId: loose, updatedAt: 1_000, draft: draft('Snack plate') }],
  })).json() as any).results[0];
  const removed = (await (await phoneClient.post('/api/reelcipe/push', {
    recipes: [{ externalId: loose, updatedAt: 2_000, deletedAt: 2_000 }],
  })).json() as any).results[0];
  assert.equal(removed.status, 'deleted');
  assert.equal((await admin.get(`/api/recipes/${looseResult.recipeId}`)).status, 404);
  const again = (await (await phoneClient.post('/api/reelcipe/push', {
    recipes: [{ externalId: loose, updatedAt: 3_000, draft: draft('Snack plate') }],
  })).json() as any).results[0];
  assert.equal(again.status, 'removed', 'a deleted recipe is not brought back by a stale phone');
});

test('the phone pulls household edits and the same meal dates, types and servings', async (t) => {
  const server = await startServer(); t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const { client: phoneClient } = await pairPhone(server, admin);

  const externalId = randomUUID();
  const created = (await (await phoneClient.post('/api/reelcipe/push', {
    recipes: [{ externalId, updatedAt: 1_000, draft: draft('Fish tacos') }],
  })).json() as any).results[0];

  const date = new Date().toISOString().slice(0, 10);
  const meal = await admin.put('/api/meals', {
    date, mealType: 'lunch', title: 'Fish tacos',
    recipe: { id: created.recipeId, version: created.version },
    baseServings: 2, servings: 4,
  });
  assert.equal(meal.status, 200, await meal.clone().text());

  const pulled = await phoneClient.post('/api/reelcipe/pull', { since: null, known: {} });
  assert.equal(pulled.status, 200, await pulled.clone().text());
  const body = await pulled.json() as any;
  const recipe = body.recipes.find((item: any) => item.externalId === externalId);
  assert.ok(recipe, 'the phone sees its own recipe with the link it already knows');
  assert.equal(recipe.draft.title, 'Fish tacos');
  const plannedMeal = body.meals.find((item: any) => item.recipeExternalId === externalId);
  assert.ok(plannedMeal, 'the plan comes back with the same recipe id');
  assert.equal(plannedMeal.date, date);
  assert.equal(plannedMeal.mealType, 'lunch');
  assert.equal(plannedMeal.servings, 4);
  assert.equal(plannedMeal.baseServings, 2);

  // A household edit reaches the phone on the next pull.
  const currentVersion = recipe.version;
  const householdEdit = await admin.put(`/api/recipes/${created.recipeId}`, {
    ...draft('Fish tacos', { servings: '6' }), version: currentVersion,
  });
  assert.equal(householdEdit.status, 200, await householdEdit.clone().text());
  const next = await phoneClient.post('/api/reelcipe/pull', { since: body.cursor, known: { [externalId]: currentVersion } });
  const nextBody = await next.json() as any;
  assert.equal(nextBody.recipes.find((item: any) => item.externalId === externalId).draft.servings, '6');
});

test('first-sync matching requires a decision and a shared source URL does not merge different dishes',async t=>{
 const server=await startServer();t.after(()=>server.close());const {admin}=await setupHousehold(server);const {client:phone}=await pairPhone(server,admin);
 const sourceUrl='https://example.com/roundup';
 const saved=(await admin.json<any>(await admin.post('/api/recipes',draft('Household chili',{servings:'8',sourceUrl})))).recipe;
 const push=async(externalId:string,value:any,extra={})=>(await (await phone.post('/api/reelcipe/push',{recipes:[{externalId,updatedAt:1000,draft:value,...extra}]})).json() as any).results[0];
 const conflict=await push('chili',draft('Household chili',{servings:'2',sourceUrl}));assert.equal(conflict.status,'conflict');
 assert.equal((await admin.json<any>(await admin.get('/api/recipes/'+saved.id))).recipe.servings,'8');
 assert.equal((await push('other',draft('Different dish',{sourceUrl}))).status,'created');
 const forced=await push('chili',draft('Household chili',{servings:'2',sourceUrl}),{force:true});assert.equal(forced.recipeId,saved.id);assert.equal(forced.status,'updated');
});

test('phone deletions conflict with FCC edits and explicit resolution decides which copy survives',async t=>{
 const server=await startServer();t.after(()=>server.close());const {admin}=await setupHousehold(server);const {client:phone}=await pairPhone(server,admin);
 const push=async(item:any)=>(await (await phone.post('/api/reelcipe/push',{recipes:[item]})).json() as any).results[0];
 const made=await push({externalId:'a',updatedAt:1000,draft:draft('Keep edits')});
 await admin.put('/api/recipes/'+made.recipeId,{...draft('Keep edits',{servings:'9'}),version:made.version});
 const deletion={externalId:'a',updatedAt:2000,deletedAt:2000,knownVersion:made.version};
 assert.equal((await push(deletion)).status,'conflict');assert.equal((await admin.get('/api/recipes/'+made.recipeId)).status,200);
 assert.equal((await push({...deletion,force:true})).status,'deleted');
 assert.equal((await admin.get('/api/recipes/'+made.recipeId)).status,404);
 const restored=await push({externalId:'a',updatedAt:3000,force:true,draft:draft('Keep edits')});assert.equal(restored.status,'created');assert.notEqual(restored.recipeId,made.recipeId);
});

test('FCC deletions and planned-meal unlinking are returned durably without reimporting a kept recipe',async t=>{
 const server=await startServer();t.after(()=>server.close());const {admin}=await setupHousehold(server);const {client:phone}=await pairPhone(server,admin);
 const push=async(item:any)=>(await (await phone.post('/api/reelcipe/push',{recipes:[item]})).json() as any).results[0];
 const made=await push({externalId:'a',updatedAt:1000,draft:draft('Remove in FCC')});
 assert.equal((await admin.del('/api/recipes/'+made.recipeId+'?version='+made.version)).status,204);
 const pull=async(body:any)=>(await (await phone.post('/api/reelcipe/pull',body)).json() as any);
 const deleted=await pull({});assert.ok(deleted.deleted.some((x:any)=>x.externalId==='a'));
 assert.ok((await pull({since:deleted.cursor})).deleted.some((x:any)=>x.externalId==='a'));
 const kept=await push({externalId:'b',updatedAt:1000,draft:draft('Planned roast')});
 await admin.put('/api/meals',{date:new Date().toISOString().slice(0,10),mealType:'dinner',title:'Planned roast',recipe:{id:kept.recipeId,version:kept.version},baseServings:2,servings:2});
 assert.equal((await push({externalId:'b',updatedAt:2000,deletedAt:2000})).status,'kept');
 const after=await pull({since:null});assert.ok(!after.recipes.some((x:any)=>x.recipeId===kept.recipeId));assert.equal((await admin.get('/api/recipes/'+kept.recipeId)).status,200);
 // Even a recipe originally downloaded from FCC has a removal signal before a phone edit creates a server link.
 const imported=(await admin.json<any>(await admin.post('/api/recipes',draft('Only FCC')))).recipe;
 await admin.del('/api/recipes/'+imported.id+'?version='+imported.version);
 assert.ok((await pull({knownRecipes:{local:imported.id}})).deleted.some((x:any)=>x.externalId==='local'));
});

test('timestamp ties paginate without omissions, and malformed cursors are rejected',async t=>{
 const server=await startServer();t.after(()=>server.close());const {admin}=await setupHousehold(server);const {client:phone}=await pairPhone(server,admin);
 const recipe=(await admin.json<any>(await admin.post('/api/recipes',draft('Page seed')))).recipe;
 for(let i=0;i<501;i++)run(`INSERT INTO recipes SELECT ?, household_id, title, description, ingredients, instructions, servings, prep_minutes, cook_minutes, category, dietary_labels, source_url, source_attribution, photo, notes, favorite, created_by, created_at, updated_at, version FROM recipes WHERE id=?`,'page_'+i,recipe.id);
 run("UPDATE recipes SET updated_at='2026-12-01T00:00:00.000Z'");
 const first=await (await phone.post('/api/reelcipe/pull',{})).json() as any;assert.equal(first.recipes.length,500);assert.equal(first.hasMore,true);
 const second=await (await phone.post('/api/reelcipe/pull',{since:first.cursor})).json() as any;assert.equal(second.recipes.length,2);assert.equal(second.hasMore,false);
 assert.equal(new Set([...first.recipes,...second.recipes].map(x=>x.recipeId)).size,502);
 assert.equal((await phone.post('/api/reelcipe/pull',{since:'v1:bad'})).status,400);
});
