import test from 'node:test';
import assert from 'node:assert/strict';
import { client, login, setupHousehold, startServer } from './helpers.js';
import { MODULE_IDS, defaultModuleState, type ModuleId } from '../shared/modules.js';
import { normalizeKioskStudio } from '../shared/kiosk-studio.js';

test('setup accepts ordered active modules and seeds module state plus the rewards flag', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const anon = client(server);
  const active: ModuleId[] = ['trips', 'calendar', 'groceries', 'meals', 'chores', 'rewards'];
  const res = await anon.post('/api/setup', {
    householdName: 'Module Home',
    timezone: 'America/Denver',
    adminName: 'Casey',
    password: 'correct-horse-battery',
    modules: active,
  });
  assert.equal(res.status, 200, await res.clone().text());
  const body = await res.json() as { bootstrap: { household: { settings: any } } };
  const settings = body.bootstrap.household.settings;
  assert.deepEqual(settings.modules.active, active);
  assert.equal(settings.modules.inactive.length, MODULE_IDS.length - active.length);
  assert.equal(settings.rewardsEnabled, true);
  assert.deepEqual(settings.moduleVisibility, { version: 1, profiles: {}, displays: {} });

});

test('setup payloads with omitted modules or dependencies are normalized, and old payloads get every default module', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const created = await client(server).post('/api/setup', {
    householdName: 'Dependent Home',
    timezone: 'America/Denver',
    adminName: 'Casey',
    password: 'correct-horse-battery',
    modules: ['calendar', 'rewards'],
  });
  assert.equal(created.status, 200, await created.clone().text());
  const body = await created.json() as { bootstrap: { household: { settings: any } } };
  assert.deepEqual(body.bootstrap.household.settings.modules.active, ['calendar', 'chores', 'rewards']);
  assert.equal(body.bootstrap.household.settings.modules.inactive.includes('weather'), true);
});

test('setup without a modules list keeps every default module active', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const old = await client(server).post('/api/setup', {
    householdName: 'Old Home',
    timezone: 'America/Denver',
    adminName: 'Casey',
    password: 'correct-horse-battery',
  });
  assert.equal(old.status, 200, await old.clone().text());
  const body = await old.json() as { bootstrap: { household: { settings: any } } };
  assert.deepEqual(body.bootstrap.household.settings.modules, defaultModuleState());
});

test('the settings API saves module order and visibility and keeps rewardsEnabled in sync', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);

  const initial = await admin.json<any>(await admin.get('/api/settings'));
  assert.deepEqual(initial.settings.modules, defaultModuleState());
  assert.equal(initial.settings.rewardsEnabled, true);

  const active = ['weather', 'calendar', 'chores', 'groceries', 'rewards'];
  const inactive = MODULE_IDS.filter((id) => !active.includes(id));
  const visibility = { version: 1, profiles: { kid: ['calendar'] }, displays: { kitchen: ['weather'] } };
  const saved = await admin.patch('/api/settings', {
    settings: { modules: { version: 1, active, inactive }, moduleVisibility: visibility },
  });
  assert.equal(saved.status, 200, await saved.clone().text());
  const after = await admin.json<any>(await admin.get('/api/settings'));
  assert.deepEqual(after.settings.modules.active, active);
  assert.deepEqual(after.settings.moduleVisibility, visibility);
  assert.equal(after.settings.rewardsEnabled, true);

  // Legacy rewards switch turns the Rewards tile off and back on with its dependency.
  const legacyOff = await admin.patch('/api/settings', { settings: { rewardsEnabled: false } });
  assert.equal(legacyOff.status, 200, await legacyOff.clone().text());
  const off = await admin.json<any>(await admin.get('/api/settings'));
  assert.equal(off.settings.rewardsEnabled, false);
  assert.equal(off.settings.modules.active.includes('rewards'), false);
  assert.equal(off.settings.modules.inactive.includes('rewards'), true);
  assert.equal(off.settings.modules.active.includes('chores'), true);
  assert.deepEqual(off.settings.moduleVisibility, visibility, 'visibility is preserved');

  // A module patch that disables Rewards flips the legacy flag too.
  const activeWithoutRewards = active.filter((id) => id !== 'rewards');
  const patchOff = await admin.patch('/api/settings', {
    settings: {
      modules: { version: 1, active: activeWithoutRewards, inactive: [...inactive, 'rewards'] },
    },
  });
  assert.equal(patchOff.status, 200, await patchOff.clone().text());
  const off2 = await admin.json<any>(await admin.get('/api/settings'));
  assert.equal(off2.settings.rewardsEnabled, false);

  const legacyOn = await admin.patch('/api/settings', { settings: { rewardsEnabled: true } });
  assert.equal(legacyOn.status, 200, await legacyOn.clone().text());
  const on = await admin.json<any>(await admin.get('/api/settings'));
  assert.equal(on.settings.rewardsEnabled, true);
  assert.equal(on.settings.modules.active.includes('rewards'), true);
  assert.equal(on.settings.modules.active.includes('chores'), true);

  // Invalid module ids are refused, and dependency normalization still protects the server.
  const bad = await admin.patch('/api/settings', {
    settings: { modules: { version: 1, active: ['not-a-module'], inactive: [] } },
  });
  assert.equal(bad.status, 400);
  const broken = await admin.patch('/api/settings', {
    settings: { modules: { version: 1, active: ['groceries', 'meals', 'rewards'], inactive: [] } },
  });
  assert.equal(broken.status, 200, await broken.clone().text());
  const normalized = await admin.json<any>(await admin.get('/api/settings'));
  assert.equal(normalized.settings.modules.active.includes('meals'), true, 'missing dependencies are added');
  assert.equal(normalized.settings.modules.active.includes('groceries'), true);
  assert.equal(normalized.settings.modules.active.includes('chores'), true);
  assert.equal(normalized.settings.modules.active.includes('rewards'), true);
});

test('a disabled module API answers 403 module_disabled and restores when enabled again', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const settings = await admin.json<any>(await admin.get('/api/settings'));
  const state = settings.settings.modules;
  const active = state.active.filter((id: ModuleId) => id !== 'chores' && id !== 'rewards');
  const inactive = [...state.inactive, 'chores', 'rewards'];
  await admin.patch('/api/settings', { settings: { modules: { version: 1, active, inactive } } });

  const chores = await admin.get('/api/chores');
  assert.equal(chores.status, 403);
  const choresError = await chores.json() as any;
  assert.equal(choresError.error, 'module_disabled');
  assert.match(choresError.message, /Chores is turned off in Modules/i);

  // Rewards keeps its existing toggle response instead of a module error.
  const rewards = await admin.get('/api/rewards');
  assert.equal(rewards.status, 200);
  assert.equal((await rewards.json() as any).enabled, false);

  // Unrelated APIs and settings still work while a module is off.
  assert.equal((await admin.get('/api/events?from=2026-01-01&to=2026-01-31')).status, 200);
  assert.equal((await admin.get('/api/settings')).status, 200);

  const enabled = await admin.patch('/api/settings', { settings: { rewardsEnabled: true } });
  assert.equal(enabled.status, 200, await enabled.clone().text());
  assert.equal((await admin.get('/api/chores')).status, 200);
  const rewardsOn = await admin.get('/api/rewards');
  assert.equal((await rewardsOn.json() as any).enabled, true);
});

test('module ownership guards cookbook and Dishweaver separately and does not guard weather', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const settings = await admin.json<any>(await admin.get('/api/settings'));
  const state = settings.settings.modules;

  // Disabling Dishweaver leaves the cookbook API available.
  const withoutDishweaver = state.active.filter((id: ModuleId) => id !== 'dishweaver');
  await admin.patch('/api/settings', {
    settings: { modules: { version: 1, active: withoutDishweaver, inactive: [...state.inactive, 'dishweaver'] } },
  });
  assert.equal((await admin.get('/api/recipes')).status, 200);
  const reelcipe = await admin.get('/api/reelcipe/state');
  assert.equal(reelcipe.status, 403);
  assert.equal((await reelcipe.json() as any).error, 'module_disabled');
  const appLinks = await admin.get('/api/app-links');
  assert.equal(appLinks.status, 403);
  assert.equal((await appLinks.json() as any).error, 'module_disabled');

  // Disabling Cookbook also turns off Dishweaver through the dependency rule.
  const withoutCookbook = withoutDishweaver.filter((id: ModuleId) => id !== 'cookbook');
  await admin.patch('/api/settings', {
    settings: {
      modules: {
        version: 1,
        active: withoutCookbook,
        inactive: [...state.inactive, 'dishweaver', 'cookbook'],
      },
    },
  });
  const recipes = await admin.get('/api/recipes');
  assert.equal(recipes.status, 403);
  assert.equal((await recipes.json() as any).error, 'module_disabled');
  const preview = await admin.post('/api/recipes/reelcipe/preview', {});
  assert.equal(preview.status, 403);
  assert.equal((await preview.json() as any).error, 'module_disabled');

  // Weather APIs stay reachable so its settings panel works while the tile is off.
  const withoutWeather = withoutCookbook.filter((id: ModuleId) => id !== 'weather');
  await admin.patch('/api/settings', {
    settings: {
      modules: {
        version: 1,
        active: withoutWeather,
        inactive: [...state.inactive, 'dishweaver', 'cookbook', 'weather'],
      },
    },
  });
  assert.notEqual((await admin.get('/api/weather')).status, 403);
  const after = await admin.json<any>(await admin.get('/api/settings'));
  assert.equal(after.settings.modules.active.includes('weather'), false);
  assert.equal(after.settings.modules.active.includes('cookbook'), false);
  assert.equal(after.settings.modules.active.includes('dishweaver'), false);
});

test('the calendar ICS feed is unavailable while Calendar is off and returns when it is on again', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const settings = await admin.json<any>(await admin.get('/api/settings'));
  const feedPath: string | null = settings.feed.path;
  assert.ok(feedPath, 'an ICS feed path exists before Calendar is turned off');
  assert.equal((await client(server).get(feedPath)).status, 200);

  const moduleState = settings.settings.modules;
  const active = moduleState.active.filter((id: ModuleId) => id !== 'calendar');
  const inactive = [...moduleState.inactive, 'calendar'];
  const disabled = await admin.patch('/api/settings', {
    settings: { modules: { version: 1, active, inactive } },
  });
  assert.equal(disabled.status, 200, await disabled.clone().text());
  assert.equal((await client(server).get(feedPath)).status, 404);

  const restored = await admin.patch('/api/settings', {
    settings: {
      modules: {
        version: 1,
        active: [...active, 'calendar'],
        inactive: inactive.filter((id: ModuleId) => id !== 'calendar'),
      },
    },
  });
  assert.equal(restored.status, 200, await restored.clone().text());
  const back = await client(server).get(feedPath);
  assert.equal(back.status, 200, await back.clone().text());
});

test('the native TV display omits turned-off modules and restores them when enabled', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const me = (body as any).bootstrap.me;
  const { client: tv } = await login(server, me.id, 'correct-horse-battery', 'tv');
  const initial = await tv.json<any>(await tv.get('/api/tv/display'));
  const initialTitles = initial.sections.map((section: any) => section.title);
  assert.ok(initialTitles.includes('Calendar'));
  assert.ok(initialTitles.includes('Household chores'));
  assert.ok(initialTitles.includes('Shopping list'));

  const settings = await admin.json<any>(await admin.get('/api/settings'));
  const moduleState = settings.settings.modules;
  const active = moduleState.active.filter((id: ModuleId) => id !== 'calendar' && id !== 'chores' && id !== 'groceries');
  const inactive = [...moduleState.inactive, 'calendar', 'chores', 'groceries'];
  const saved = await admin.patch('/api/settings', {
    settings: { modules: { version: 1, active, inactive } },
  });
  assert.equal(saved.status, 200, await saved.clone().text());
  const off = await tv.json<any>(await tv.get('/api/tv/display'));
  const offTitles = off.sections.map((section: any) => section.title);
  assert.equal(offTitles.length, 0, `unexpected TV sections: ${offTitles.join(', ')}`);

  const restored = await admin.patch('/api/settings', {
    settings: { modules: moduleState },
  });
  assert.equal(restored.status, 200, await restored.clone().text());
  const back = await tv.json<any>(await tv.get('/api/tv/display'));
  assert.equal(back.sections.length, initialTitles.length);
});

test('a settings save with kiosk pages and modules keeps the studio and revision handling intact', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const settings = await admin.json<any>(await admin.get('/api/settings'));
  const studio = normalizeKioskStudio(settings.settings.kioskStudio);
  const active = settings.settings.modules.active.filter((id: ModuleId) => id !== 'messages');
  const res = await admin.patch('/api/settings', {
    settings: {
      kioskStudio: studio,
      kioskStudioRev: settings.settings.kioskStudioRev ?? 0,
      modules: { version: 1, active, inactive: [...settings.settings.modules.inactive, 'messages'] },
    },
  });
  assert.equal(res.status, 200, await res.clone().text());
  const after = await admin.json<any>(await admin.get('/api/settings'));
  assert.equal(after.settings.kioskStudioRev, (settings.settings.kioskStudioRev ?? 0) + 1);
  assert.equal(after.settings.modules.active.includes('messages'), false);
});
