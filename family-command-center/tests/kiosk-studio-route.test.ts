import test from 'node:test';
import assert from 'node:assert/strict';
import { login, setupHousehold, startServer } from './helpers.js';
import { run } from '../server/db.js';
import {
  kioskStudioSchema,
  newProfilePageSet,
  normalizeKioskStudio,
  presetPage,
  withProfilePageSet,
} from '../shared/kiosk-studio.js';

/**
 * The My day page reads one profile's own day. A manager previewing a child's
 * pages must see that child's chores, and a child must not be able to ask for
 * somebody else's day with the preview key.
 */
test('the My day feed follows the previewed profile for a manager only', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Denver',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const make = async (name: string, pin: string) => (await admin.json<{ profile: { id: string } }>(
    await admin.post('/api/profiles', { displayName: name, role: 'child', avatar: '🧒', pin }),
  )).profile;
  const emma = await make('Emma', '2468');
  const liam = await make('Liam', '1357');
  for (const [owner, title] of [[emma.id, 'Emma chore'], [liam.id, 'Liam chore']] as const) {
    const created = await admin.post('/api/chores', {
      title,
      points: 5,
      recurrence: { freq: 'ONCE', interval: 1, date: today, dueTime: '18:00' },
      memberIds: [owner],
      requireApproval: true,
    });
    assert.equal(created.status, 201);
  }

  const own = await admin.json<any>(await admin.get('/api/kiosk/me'));
  assert.equal(own.chores.some((chore: any) => chore.choreTitle === 'Emma chore'), false, 'the manager sees their own day');

  const preview = await admin.json<any>(await admin.get('/api/kiosk/me?preview=1&profile=' + emma.id));
  assert.ok(preview.chores.every((chore: any) => chore.profileId === emma.id));
  assert.equal(preview.chores.some((chore: any) => chore.choreTitle === 'Emma chore'), true);
  assert.equal((await admin.get('/api/kiosk/me?preview=1&profile=missing')).status, 404);

  const child = (await login(server, emma.id, '2468')).client;
  const stolen = await child.json<any>(await child.get('/api/kiosk/me?preview=1&profile=' + liam.id));
  assert.equal(stolen.chores.some((chore: any) => chore.choreTitle === 'Liam chore'), false, 'a child cannot preview another profile');
});

function day(offset: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

/**
 * The Studio feed is the one place a whole page cycle is fetched. These checks
 * keep the two highest-risk guarantees: it is never cached, and a paired TV
 * with finances locked receives no trip budget or reservation confirmations.
 */
test('kiosk studio feed is no-store and strips trip money from a locked TV', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);

  const profiles = await admin.json<{ profiles: { id: string; role: string }[] }>(await admin.get('/api/profiles'));
  const adminId = profiles.profiles.find((profile) => profile.role === 'admin')!.id;

  const trip = await admin.json<{ trip: { id: string } }>(
    await admin.post('/api/trips', {
      title: 'Family Camping Trip',
      destination: 'Lake Pinecrest',
      startDate: day(10),
      endDate: day(14),
      budgetCents: 140000,
      participantIds: [],
    }),
  );
  await admin.post(`/api/trips/${trip.trip.id}/itinerary`, {
    date: day(10),
    title: 'Campsite',
    isReservation: true,
    confirmation: 'CNF-SECRET-123',
    costCents: 28000,
    budgetCategory: 'Lodging',
  });

  const web = await admin.get('/api/kiosk/studio');
  assert.equal(web.headers.get('cache-control'), 'private, no-store');
  const webBody = await admin.json<any>(web);
  assert.equal(webBody.trip.trip.budgetCents, 140000, 'an authorized web session keeps the trip budget');
  assert.equal(webBody.trip.itinerary[0].confirmation, 'CNF-SECRET-123');

  const tv = await login(server, adminId, '1234', 'tv');
  const response = await tv.client.get('/api/kiosk/studio');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const body = await tv.client.json<any>(response);
  assert.equal(body.finance.locked, true, 'the shared TV has finances locked');
  assert.equal(body.finance.dueThisMonthCents, 0);
  assert.equal(body.finance.budgetLines.length, 0);
  assert.equal(body.trip.trip.budgetCents, 0, 'trip budget is withheld');
  assert.equal(body.trip.itinerary[0].confirmation, null, 'confirmation numbers are withheld');
  assert.equal(body.trip.itinerary[0].costCents, 0, 'itinerary costs are withheld');
});

/**
 * The kiosk scrolls, so its feed must not carry the compact dashboard's caps.
 * The ordinary dashboard keeps them so its first screen stays small.
 */
test('kiosk lists are full while the ordinary dashboard stays compact', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Denver',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  for (let index = 0; index < 20; index++) {
    await admin.post('/api/groceries/items', {
      name: `Kiosk grocery ${index + 1}`,
      quantity: '1',
      unit: 'item',
    });
  }
  for (let index = 0; index < 14; index++) {
    await admin.post('/api/events', {
      title: `Kiosk appointment ${index + 1}`,
      date: today,
      startTime: `${String(8 + (index % 6)).padStart(2, '0')}:00`,
      endTime: `${String(9 + (index % 6)).padStart(2, '0')}:00`,
      participantIds: [],
    });
  }

  const dashboard = await admin.json<any>(await admin.get('/api/dashboard'));
  const kiosk = await admin.json<any>(await admin.get('/api/kiosk/studio'));
  assert.equal(dashboard.grocery.items.length, 14, 'the compact dashboard keeps its 14-row preview');
  assert.equal(kiosk.dashboard.grocery.items.length, 20, 'the kiosk receives every grocery row');
  assert.equal(dashboard.appointments.length, 12, 'the compact dashboard keeps its 12-appointment preview');
  assert.equal(kiosk.dashboard.appointments.length, 14, 'the kiosk receives every appointment row');
});

/**
 * Signing in on the TV is the same display as Kiosk Studio, but the chores and
 * the calendar belong to the person who signed in. The family display keeps the
 * whole household.
 */
test('a signed-in TV profile sees only their own chores and calendar', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Denver',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const make = async (name: string, pin: string) => (await admin.json<{ profile: { id: string } }>(
    await admin.post('/api/profiles', { displayName: name, role: 'child', avatar: '🧒', pin }),
  )).profile;
  const emma = await make('Emma', '2468');
  const liam = await make('Liam', '1357');
  for (const [owner, title] of [[emma.id, 'Emma chore'], [liam.id, 'Liam chore']] as const) {
    assert.equal((await admin.post('/api/chores', {
      title,
      points: 5,
      recurrence: { freq: 'ONCE', interval: 1, date: today, dueTime: '18:00' },
      memberIds: [owner],
      requireApproval: true,
    })).status, 201);
  }
  let sharedEventId = '';
  for (const [title, participants] of [
    ['Emma dentist', [emma.id]],
    ['Liam practice', [liam.id]],
    ['Family dinner', []],
  ] as const) {
    const created = await admin.post('/api/events', {
      title, date: today, startTime: '17:00', endTime: '18:00', participantIds: [...participants],
    });
    assert.equal(created.status, 201, await created.clone().text());
    if (title === 'Family dinner') sharedEventId = (await admin.json<any>(created)).event.id;
  }
  // The events route gives an unnamed event to its creator. An imported family
  // calendar event names nobody, so clear the list to model that shared event.
  run('DELETE FROM event_participants WHERE event_id = ?', sharedEventId);

  const tv = await login(server, body.bootstrap.me.id, '1234', 'tv');
  assert.equal((await tv.client.post('/api/tv/profile', { profileId: emma.id, secret: '2468' }, { origin: server.base })).status, 200);
  const feed = await tv.client.json<any>(await tv.client.get('/api/kiosk/studio'));
  assert.deepEqual(feed.dashboard.choresByProfile.map((group: any) => group.profileId), [emma.id]);
  assert.equal(feed.dashboard.choresDueToday, 1, 'the count is the viewer own work');
  const titles = [
    ...feed.dashboard.appointments, ...feed.dashboard.upcoming, ...feed.month.events,
  ].map((event: any) => event.title);
  assert.ok(titles.includes('Emma dentist'), 'the viewer sees their own event');
  assert.ok(titles.includes('Family dinner'), 'an event with no participants stays visible');
  assert.equal(titles.includes('Liam practice'), false, 'another person’s event is not sent');

  // The same television with nobody signed in keeps the household view.
  const family = await login(server, body.bootstrap.me.id, '1234', 'tv');
  const familyFeed = await family.client.json<any>(await family.client.get('/api/kiosk/studio'));
  assert.ok(familyFeed.dashboard.choresByProfile.length >= 2, 'the family display keeps every chore card');
  assert.ok(familyFeed.month.events.some((event: any) => event.title === 'Liam practice'));
});

/**
 * A profile edits its own pages, not the household's. The route must refuse a
 * profile whose manager has not allowed it, keep every other page set intact,
 * and validate a page set before it can reach a wall display.
 */
test('a profile may save its own kiosk pages only when a manager allows it', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);

  const profiles = await admin.json<{ profiles: { id: string; role: string }[] }>(await admin.get('/api/profiles'));
  const adminId = profiles.profiles.find((profile) => profile.role === 'admin')!.id;
  const childProfile = (await admin.json<{ profile: { id: string } }>(
    await admin.post('/api/profiles', { displayName: 'Emma', role: 'child', avatar: '👧', pin: '2468' }),
  )).profile;
  const child = (await login(server, childProfile.id, '2468')).client;

  const stored = await admin.json<{ settings: { kioskStudio?: unknown; kioskStudioRev?: number } }>(
    await admin.get('/api/settings'),
  );
  const household = normalizeKioskStudio(stored.settings.kioskStudio);
  let studio = { ...household, enabled: true };
  studio = withProfilePageSet(studio, { ...newProfilePageSet(studio, childProfile.id, 'child'), selfEditable: false });
  studio = withProfilePageSet(studio, newProfilePageSet(studio, adminId, 'admin'));
  assert.equal(kioskStudioSchema.safeParse(studio).success, true);
  assert.equal((await admin.patch('/api/settings', { settings: { kioskStudio: studio } })).status, 200);

  const adminPage = presetPage('chores', { id: 'my-chores' });
  const saved = await admin.patch('/api/kiosk/pages', {
    navigation: 'manual',
    idlePauseSeconds: 30,
    homePageId: adminPage.id,
    pages: [adminPage],
  });
  assert.equal(saved.status, 200);
  const savedBody = await admin.json<any>(saved);
  const savedAdmin = savedBody.studio.profiles.find((entry: any) => entry.profileId === adminId);
  assert.equal(savedAdmin.pages[0].id, 'my-chores');
  assert.equal(savedAdmin.navigation, 'manual');
  assert.equal(savedAdmin.selfEditable, true, 'self-edit stays as the manager left it');

  const refused = await child.patch('/api/kiosk/pages', {
    navigation: 'hybrid',
    idlePauseSeconds: 45,
    homePageId: 'kitchen',
    pages: [presetPage('kitchen')],
  });
  assert.equal(refused.status, 403);
  assert.equal((await refused.json() as any).error, 'self_edit_not_allowed');

  // The manager lets this child change its own pages.
  const after = await admin.json<any>(await admin.get('/api/settings'));
  const childEntry = after.settings.kioskStudio.profiles.find((entry: any) => entry.profileId === childProfile.id);
  const allowed = withProfilePageSet(after.settings.kioskStudio, { ...childEntry, selfEditable: true });
  assert.equal((await admin.patch('/api/settings', { settings: { kioskStudio: allowed } })).status, 200);

  const childPage = presetPage('kitchen', { id: 'my-kitchen' });
  const accepted = await child.patch('/api/kiosk/pages', {
    navigation: 'hybrid',
    idlePauseSeconds: 45,
    homePageId: childPage.id,
    pages: [childPage],
  });
  assert.equal(accepted.status, 200);

  const finalSettings = await admin.json<any>(await admin.get('/api/settings'));
  const finalStudio = finalSettings.settings.kioskStudio;
  const finalChild = finalStudio.profiles.find((entry: any) => entry.profileId === childProfile.id);
  assert.equal(finalChild.pages[0].id, 'my-kitchen');
  assert.equal(finalChild.selfEditable, true);
  assert.deepEqual(
    finalStudio.pages.map((page: any) => page.id),
    household.pages.map((page) => page.id),
    'the household pages are untouched',
  );
  assert.equal(finalStudio.displays.length, 0, 'named displays are untouched');

  const invalid = await child.patch('/api/kiosk/pages', {
    navigation: 'hybrid',
    idlePauseSeconds: 45,
    homePageId: 'missing',
    pages: [],
  });
  assert.equal(invalid.status, 400);

  // Studio is the kiosk now, so an old stored switch cannot lock a profile out
  // of its own pages.
  const off = withProfilePageSet({ ...finalStudio, enabled: false }, { ...finalChild });
  assert.equal((await admin.patch('/api/settings', { settings: { kioskStudio: off } })).status, 200);
  const stillAllowed = await child.patch('/api/kiosk/pages', {
    navigation: 'hybrid',
    idlePauseSeconds: 45,
    homePageId: 'my-kitchen',
    pages: [childPage],
  });
  assert.equal(stillAllowed.status, 200, await stillAllowed.clone().text());
});

/**
 * Two screens edited the same pages. The second save must be refused with a
 * message, not quietly undo the first screen's change.
 */
test('a stale Kiosk Studio save is refused instead of overwriting another screen', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const settings = (await admin.json<{ settings: any }>(await admin.get('/api/settings'))).settings;
  const rev = settings.kioskStudioRev ?? 0;
  const studio = normalizeKioskStudio(settings.kioskStudio);
  const page = (set: any, id: string) => set.pages.find((entry: any) => entry.id === id);

  // Tab A shortens the calendar dwell and saves.
  const tabA = JSON.parse(JSON.stringify(studio));
  page(tabA, 'calendar').dwellSeconds = 20;
  const first = await admin.patch('/api/settings', { settings: { kioskStudio: tabA, kioskStudioRev: rev } });
  assert.equal(first.status, 200, await first.clone().text());

  // Tab B still holds the old revision and only changes the kitchen page.
  const tabB = JSON.parse(JSON.stringify(studio));
  page(tabB, 'kitchen').dwellSeconds = 45;
  const second = await admin.patch('/api/settings', { settings: { kioskStudio: tabB, kioskStudioRev: rev } });
  assert.equal(second.status, 409);
  assert.equal((await second.json() as any).error, 'stale_studio');
  const afterFirst = (await admin.json<{ settings: any }>(await admin.get('/api/settings'))).settings;
  assert.equal(afterFirst.kioskStudioRev, rev + 1, 'the saved revision moved on');

  const saved = afterFirst.kioskStudio;
  assert.equal(page(saved, 'calendar').dwellSeconds, 20, 'tab A keeps its change');
  assert.equal(page(saved, 'kitchen').dwellSeconds, 30, 'tab B did not overwrite it');

  // A save that starts from the current revision goes through.
  const tabBReloaded = JSON.parse(JSON.stringify(saved));
  page(tabBReloaded, 'kitchen').dwellSeconds = 45;
  const fresh = await admin.json<{ settings: any }>(await admin.get('/api/settings'));
  const third = await admin.patch('/api/settings', {
    settings: { kioskStudio: tabBReloaded, kioskStudioRev: fresh.settings.kioskStudioRev },
  });
  assert.equal(third.status, 200, await third.clone().text());
  const final = (await admin.json<{ settings: any }>(await admin.get('/api/settings'))).settings.kioskStudio;
  assert.equal(page(final, 'calendar').dwellSeconds, 20);
  assert.equal(page(final, 'kitchen').dwellSeconds, 45);
});

test('the kiosk feed includes the six-week calendar window for week and day views', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Denver',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [year, month] = today.split('-').map(Number);
  const first = `${today.slice(0, 7)}-01`;
  const nextFirst = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const firstWeekday = new Date(`${first}T12:00:00Z`).getUTCDay();
  const lead = firstWeekday;
  const rows = Math.max(5, Math.ceil((lead + daysInMonth) / 7));
  const gridStart = new Date(`${first}T00:00:00Z`);
  gridStart.setUTCDate(gridStart.getUTCDate() - lead);
  const gridEnd = new Date(gridStart);
  gridEnd.setUTCDate(gridEnd.getUTCDate() + rows * 7);
  const boundary = nextFirst < gridEnd.toISOString().slice(0, 10)
    ? nextFirst
    : new Date(new Date(`${first}T00:00:00Z`).valueOf() - 86_400_000).toISOString().slice(0, 10);
  assert.notEqual(boundary.startsWith(today.slice(0, 7)), true, 'the boundary event is outside this month');

  for (const [title, date] of [['Today event', today], ['Boundary event', boundary]] as const) {
    const created = await admin.post('/api/events', {
      title, date, startTime: '17:00', endTime: '18:00', participantIds: [],
    });
    assert.equal(created.status, 201, await created.clone().text());
  }
  const feed = await admin.json<any>(await admin.get('/api/kiosk/studio'));
  assert.equal(feed.calendar.from, gridStart.toISOString().slice(0, 10));
  assert.equal(feed.calendar.to, new Date(gridEnd.valueOf() - 86_400_000).toISOString().slice(0, 10));
  assert.ok(feed.calendar.events.some((event: any) => event.title === 'Today event'));
  assert.ok(feed.calendar.events.some((event: any) => event.title === 'Boundary event'));
  assert.equal(feed.month.events.some((event: any) => event.title === 'Boundary event'), false, 'the month payload stays month-only');
});

test('Kitchen recipe details reach the kiosk feed only with recipe permission', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Denver',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const recipe = (await admin.json<any>(await admin.post('/api/recipes', {
    title: 'Kiosk soup',
    ingredients: [{ name: 'carrots', quantity: '2', unit: 'g' }],
    instructions: ['Simmer gently'],
    servings: '4',
  }))).recipe;
  const planned = await admin.json<any>(await admin.put('/api/meals', {
    date: today,
    mealType: 'dinner',
    title: recipe.title,
    recipe: { id: recipe.id, version: recipe.version },
    baseServings: 4,
    servings: 4,
    assignedTo: body.bootstrap.me.id,
  }));
  const entry = planned.plan.entries.find((item: any) => item.title === 'Kiosk soup');
  assert.ok(entry);
  assert.equal(entry.hasRecipe, true);

  const feed = await admin.json<any>(await admin.get('/api/kiosk/studio'));
  const shown = feed.meals.entries.find((item: any) => item.id === entry.id);
  assert.equal(shown.recipe.title, 'Kiosk soup');
  assert.equal(shown.recipe.ingredients[0].name, 'carrots');
  assert.deepEqual(shown.recipe.instructions, ['Simmer gently']);

  const child = (await admin.json<any>(await admin.post('/api/profiles', {
    displayName: 'Kitchen viewer', role: 'child', avatar: '🧒', pin: '2468',
  }))).profile;
  await admin.put(`/api/profiles/${child.id}/permissions`, { permissions: { view_recipes: false } });
  const childClient = (await login(server, child.id, '2468')).client;
  const hiddenFeed = await childClient.json<any>(await childClient.get('/api/kiosk/studio'));
  const hidden = hiddenFeed.meals.entries.find((item: any) => item.id === entry.id);
  assert.equal(hidden.title, 'Kiosk soup');
  assert.equal(hidden.hasRecipe, true);
  assert.equal(hidden.recipe, undefined, 'recipe snapshot content is withheld without recipe access');
});
