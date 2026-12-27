import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { startServer, setupHousehold, login, client, restartableServer, type TestServer } from './helpers.js';
import { get } from '../server/db.js';

const TZ = 'America/Denver';
const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(),
  );

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

test('household setup, sign-in and bootstrap', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());

  const anon = client(server);
  const bootstrap = await anon.json<any>(await anon.get('/api/bootstrap'));
  assert.equal(bootstrap.setupRequired, true);
  assert.equal(bootstrap.household, null);

  const { admin, body } = await setupHousehold(server);
  assert.equal(body.bootstrap.household.name, 'Test Household');
  assert.equal(body.bootstrap.me.role, 'admin');

  const me = await admin.json<any>(await admin.get('/api/bootstrap'));
  assert.equal(me.setupRequired, false);
  assert.equal(me.me.displayName, 'Derrick');
  assert.equal(me.permissions.view_finances, true);
  assert.equal(me.profiles.length, 1);

  // A second setup attempt must be refused.
  const again = await anon.post('/api/setup', {
    householdName: 'Hijack',
    timezone: TZ,
    adminName: 'Nobody',
    password: 'another-long-password',
  });
  assert.equal(again.status, 409);
});

test('permissions are enforced on the server, not just hidden in the UI', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);

  const created = await admin.json<any>(
    await admin.post('/api/profiles', {
      displayName: 'Emma',
      role: 'child',
      color: '#22c55e',
      avatar: '👧',
      pin: '2468',
    }),
  );
  const childId = created.profile.id;
  const child = await login(server, childId, '2468');

  // Children can read the calendar but not money or chore administration.
  assert.equal((await child.client.get('/api/events?from=2026-01-01&to=2026-01-31')).status, 200);
  assert.equal((await child.client.get('/api/bills')).status, 403);
  assert.equal(
    (
      await child.client.post('/api/chores', {
        title: 'Sneaky chore',
        memberIds: [childId],
        recurrence: { freq: 'DAILY', interval: 1, dueTime: '18:00' },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await child.client.post('/api/bills', {
        name: 'Nope',
        amountCents: 100,
        dueDate: today(),
      })
    ).status,
    403,
  );
  assert.equal((await child.client.post('/api/profiles', { displayName: 'Ghost', pin: '1111' })).status, 403);
  assert.equal((await child.client.get('/api/settings')).status, 403);

  // Unauthenticated requests never reach data.
  const anon = client(server);
  assert.equal((await anon.get('/api/bills')).status, 401);
  assert.equal((await anon.get('/api/dashboard')).status, 401);
});

test('groceries sync between two devices and reject stale writes', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);
  const phone = client(server, admin.cookie);

  const created = await admin.json<any>(
    await admin.post('/api/groceries/items', { name: 'Milk', category: 'Dairy & Refrigerated', quantity: '1 gal' }),
  );
  assert.equal(created.merged, false);

  const onPhone = await phone.json<any>(await phone.get('/api/groceries'));
  assert.equal(onPhone.items.length, 1);
  assert.equal(onPhone.items[0].name, 'Milk');

  // Same item again merges instead of duplicating.
  const merged = await admin.json<any>(await admin.post('/api/groceries/items', { name: 'milk', quantity: '2 gal' }));
  assert.equal(merged.merged, true);
  assert.equal(merged.item.quantity, '2 gal');

  const toggled = await phone.json<any>(
    await phone.post(`/api/groceries/items/${created.item.id}/toggle`, { done: true }),
  );
  assert.equal(toggled.item.done, true);

  const onTablet = await admin.json<any>(await admin.get('/api/groceries'));
  assert.equal(onTablet.items[0].done, true);
  assert.equal(onTablet.totals.done, 1);

  // A stale version (from before the toggle) cannot overwrite the newer state.
  const stale = await admin.patch(`/api/groceries/items/${created.item.id}`, { name: 'Milk', version: 1 });
  assert.equal(stale.status, 409);
  const conflict = (await stale.json()) as any;
  assert.equal(conflict.error, 'conflict');
  assert.equal(conflict.current.done, true);
});

test('chore lifecycle: child completes, parent approves', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);
  const childProfile = await admin.json<any>(
    await admin.post('/api/profiles', { displayName: 'Liam', role: 'child', pin: '1357', avatar: '👦' }),
  );
  const childId = childProfile.profile.id;
  const child = await login(server, childId, '1357');

  const chore = await admin.json<any>(
    await admin.post('/api/chores', {
      title: 'Feed the Pets',
      category: 'Pets',
      points: 3,
      requireApproval: true,
      memberIds: [childId],
      recurrence: { freq: 'DAILY', interval: 1, dueTime: '18:00' },
    }),
  );
  assert.ok(chore.chore.id);

  const day = today();
  const list = await child.client.json<any>(await child.client.get(`/api/chores?from=${day}&to=${day}`));
  const assignment = list.assignments.find((a: any) => a.choreId === chore.chore.id);
  assert.ok(assignment, 'child should see the generated assignment');
  assert.equal(assignment.status, 'todo');
  assert.equal(list.canApprove, false);

  const awaiting = await child.client.json<any>(
    await child.client.post(`/api/assignments/${assignment.id}/status`, { status: 'awaiting_approval' }),
  );
  assert.equal(awaiting.assignment.status, 'awaiting_approval');

  // The child may not approve their own work.
  const selfApprove = await child.client.post(`/api/assignments/${assignment.id}/status`, { status: 'done' });
  assert.equal(selfApprove.status, 403);

  const approved = await admin.json<any>(
    await admin.post(`/api/assignments/${assignment.id}/status`, { status: 'done' }),
  );
  assert.equal(approved.assignment.status, 'done');
  assert.equal(approved.assignment.approvedBy, (await admin.json<any>(await admin.get('/api/bootstrap'))).me.id);

  // Re-running generation (as every dashboard load does) must not duplicate it.
  await admin.get('/api/dashboard');
  await admin.get(`/api/chores?from=${day}&to=${day}`);
  const again = await admin.json<any>(await admin.get(`/api/chores?from=${day}&to=${day}`));
  const matching = again.assignments.filter((a: any) => a.choreId === chore.chore.id);
  assert.equal(matching.length, 1, 'assignments must be idempotent');
  assert.equal(matching[0].status, 'done');
});

test('chore rotations assign each occurrence once and advance fairly', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);
  const a = (await admin.json<any>(await admin.post('/api/profiles', { displayName: 'A', role: 'child', pin: '1111' }))).profile.id;
  const b = (await admin.json<any>(await admin.post('/api/profiles', { displayName: 'B', role: 'child', pin: '2222' }))).profile.id;

  await admin.post('/api/chores', {
    title: 'Bathrooms',
    points: 5,
    rotationEnabled: true,
    memberIds: [a, b],
    requireApproval: false,
    recurrence: { freq: 'DAILY', interval: 1, dueTime: '10:00' },
  });

  const from = today();
  const to = addDays(from, 3);
  const first = await admin.json<any>(await admin.get(`/api/chores?from=${from}&to=${to}`));
  const second = await admin.json<any>(await admin.get(`/api/chores?from=${from}&to=${to}`));

  const rotate = (payload: any) =>
    payload.assignments.filter((x: any) => x.choreId === first.chores[0].id).map((x: any) => `${x.occurrenceKey}`);
  assert.deepEqual(rotate(first), rotate(second), 'rotation must be stable across reads');
  assert.equal(rotate(first).length, 4, 'one assignment per day, not one per member');

  // The four days alternate between the two members.
  const owners = first.assignments
    .filter((x: any) => x.choreId === first.chores[0].id)
    .sort((x: any, y: any) => (x.dueAt < y.dueAt ? -1 : 1))
    .map((x: any) => x.profileId);
  assert.deepEqual(owners, [a, b, a, b]);
});

test('bills: recurring occurrence, paid vs autopay, budgets', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);

  const bill = await admin.json<any>(
    await admin.post('/api/bills', {
      name: 'Internet',
      amountCents: 7999,
      category: 'Utilities',
      recurrence: 'MONTHLY',
      dueDate: `${today().slice(0, 7)}-28`,
      autopay: true,
    }),
  );
  assert.ok(bill.id);

  const view = await admin.json<any>(await admin.get('/api/bills'));
  assert.equal(view.bills.length, 1);
  const occurrence = view.monthOccurrences.find((o: any) => o.bill.id === bill.id);
  assert.ok(occurrence);
  assert.equal(occurrence.payment, null, 'autopay is not proof of payment');
  assert.equal(occurrence.bill.autopay, true);

  await admin.post(`/api/bills/${bill.id}/payments`, {
    periodKey: occurrence.periodKey,
    status: 'confirmed',
    method: 'Family Credit Card',
  });
  const after = await admin.json<any>(await admin.get('/api/bills'));
  const paid = after.monthOccurrences.find((o: any) => o.bill.id === bill.id);
  assert.equal(paid.payment.status, 'confirmed');
  assert.ok(paid.payment.paidAt);
  assert.equal(after.summary.confirmedThisMonthCents, 7999);

  await admin.put('/api/budgets', { budgets: [{ category: 'Utilities', monthlyLimitCents: 40000 }] });
  const budgeted = await admin.json<any>(await admin.get('/api/bills'));
  assert.equal(budgeted.summary.totalBudgetCents, 40000);
  assert.equal(budgeted.summary.budgetLines[0].spentCents, 7999);

  assert.equal((await admin.del(`/api/bills/${bill.id}/payments/${occurrence.periodKey}`)).status, 200);
  const unpaidAgain = await admin.json<any>(await admin.get('/api/bills'));
  assert.equal(unpaidAgain.monthOccurrences.find((o: any) => o.bill.id === bill.id).payment, null);
  await admin.post(`/api/bills/${bill.id}/payments`, { periodKey: occurrence.periodKey, status: 'confirmed' });
  assert.equal((await admin.del(`/api/bills/${bill.id}`)).status, 200);
  const removedBill = await admin.json<any>(await admin.get('/api/bills'));
  assert.equal(removedBill.bills.length, 0);
  assert.equal(removedBill.monthOccurrences.filter((o: any) => o.bill.id === bill.id).length, 0);
  assert.equal(get<{ count: number }>('SELECT COUNT(*) AS count FROM bill_payments WHERE bill_id = ?', bill.id)!.count, 0);
});

test('trips connect to the calendar, shopping list and chore list', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);
  const child = await admin.json<any>(await admin.post('/api/profiles', { displayName: 'Emma', role: 'child', pin: '8642' }));
  const childId = child.profile.id;

  const trip = await admin.json<any>(
    await admin.post('/api/trips', {
      title: 'Family Camping Trip',
      destination: 'Lake Pinecrest',
      startDate: addDays(today(), 10),
      endDate: addDays(today(), 14),
      budgetCents: 140000,
      participantIds: [childId],
    }),
  );
  const tripId = trip.trip.id;

  // The trip appears on the calendar.
  const events = await admin.json<any>(
    await admin.get(`/api/events?from=${addDays(today(), 9)}&to=${addDays(today(), 15)}`),
  );
  assert.ok(events.occurrences.some((o: any) => o.tripId === tripId), 'trip should create a calendar event');

  // Template packing list.
  const templates = await admin.json<any>(await admin.get('/api/packing-templates'));
  const camping = templates.templates.find((tp: any) => tp.name === 'Camping trip');
  const applied = await admin.json<any>(await admin.post(`/api/trips/${tripId}/template`, { templateId: camping.id }));
  assert.ok(applied.added > 10);

  const detail = await admin.json<any>(await admin.get(`/api/trips/${tripId}`));
  const batteries = detail.packing.find((p: any) => p.name === 'Batteries');

  // Packing need → grocery list.
  const toShopping = await admin.json<any>(await admin.post(`/api/trips/packing/${batteries.id}/to-shopping`));
  assert.ok(toShopping.groceryItemId);
  const groceries = await admin.json<any>(await admin.get('/api/groceries'));
  assert.ok(groceries.items.some((i: any) => i.name === 'Batteries'));
  // Adding it twice does not duplicate.
  const again = await admin.json<any>(await admin.post(`/api/trips/packing/${batteries.id}/to-shopping`));
  assert.equal(again.alreadyAdded, true);
  const groceriesAgain = await admin.json<any>(await admin.get('/api/groceries'));
  assert.equal(groceriesAgain.items.filter((i: any) => i.name === 'Batteries').length, 1);

  // Deleting the shopping item clears the trip's back-reference.
  assert.equal((await admin.del(`/api/groceries/items/${toShopping.groceryItemId}`)).status, 200);
  const unlinked = await admin.json<any>(await admin.get(`/api/trips/${tripId}`));
  assert.equal(unlinked.packing.find((p: any) => p.id === batteries.id).groceryItemId, null);
  assert.equal(unlinked.packing.find((p: any) => p.id === batteries.id).needToBuy, true);
  // Clearing completed shopping items also clears the back-reference.
  const reAdded = await admin.json<any>(await admin.post(`/api/trips/packing/${batteries.id}/to-shopping`));
  assert.equal(reAdded.alreadyAdded, false);
  await admin.post(`/api/groceries/items/${reAdded.groceryItemId}/toggle`, { done: true });
  await admin.post('/api/groceries/clear-completed', {});
  const cleared = await admin.json<any>(await admin.get(`/api/trips/${tripId}`));
  assert.equal(cleared.packing.find((p: any) => p.id === batteries.id).groceryItemId, null);

  // Packing responsibility → assignee's chore list.
  await admin.patch(`/api/trips/packing/${batteries.id}`, { assignedTo: childId });
  const childChores = await admin.json<any>(
    await admin.get(`/api/chores?from=${today()}&to=${addDays(today(), 14)}&profileId=${childId}`),
  );
  assert.ok(
    childChores.assignments.some((a: any) => a.tripTaskId === batteries.id),
    'assigned packing should appear as a chore',
  );
  assert.equal((await admin.del(`/api/trips/packing/${batteries.id}`)).status, 200);
  const afterPackingDelete = await admin.json<any>(
    await admin.get(`/api/chores?from=${today()}&to=${addDays(today(), 14)}&profileId=${childId}`),
  );
  assert.ok(!afterPackingDelete.assignments.some((a: any) => a.tripTaskId === batteries.id));
  assert.equal(get<{ count: number }>("SELECT COUNT(*) AS count FROM chores WHERE title = 'Pack: Batteries'")!.count, 0);

  // Budget lines come from itinerary costs and trip expenses.
  await admin.post(`/api/trips/${tripId}/itinerary`, {
    date: addDays(today(), 10),
    title: 'Campsite',
    isReservation: true,
    costCents: 28000,
    budgetCategory: 'Lodging',
  });
  const budgeted = await admin.json<any>(await admin.get(`/api/trips/${tripId}`));
  assert.equal(budgeted.budget.lines.find((l: any) => l.category === 'Lodging').amountCents, 28000);

  const itinerary = await admin.json<any>(await admin.post(`/api/trips/${tripId}/itinerary`, {
    date: addDays(today(), 11), title: 'Temporary stop',
  }));
  assert.equal((await admin.del(`/api/trips/itinerary/${itinerary.id}`)).status, 200);
  const extraPacking = await admin.json<any>(await admin.post(`/api/trips/${tripId}/packing`, { name: 'Delete me' }));
  assert.equal((await admin.del(`/api/trips/packing/${extraPacking.id}`)).status, 200);
  const task = await admin.json<any>(await admin.post(`/api/trips/${tripId}/tasks`, { title: 'Delete task' }));
  assert.equal((await admin.del(`/api/trips/tasks/${task.id}`)).status, 200);
  const meal = await admin.json<any>(await admin.post(`/api/trips/${tripId}/meals`, {
    date: addDays(today(), 10), mealType: 'dinner', title: 'Delete meal',
  }));
  assert.equal((await admin.del(`/api/trips/meals/${meal.id}`)).status, 200);
  const trimmed = await admin.json<any>(await admin.get(`/api/trips/${tripId}`));
  assert.ok(!trimmed.itinerary.some((item: any) => item.title === 'Temporary stop'));
  assert.ok(!trimmed.packing.some((item: any) => item.name === 'Delete me'));
  assert.ok(!trimmed.tasks.some((item: any) => item.title === 'Delete task'));
  assert.ok(!trimmed.meals.some((item: any) => item.title === 'Delete meal'));

  const tent = trimmed.packing.find((item: any) => item.name === 'Tent') ?? trimmed.packing[0];
  assert.ok(tent);
  await admin.patch(`/api/trips/packing/${tent.id}`, { assignedTo: childId });
  const beforeTripDelete = await admin.json<any>(
    await admin.get(`/api/chores?from=${today()}&to=${addDays(today(), 14)}&profileId=${childId}`),
  );
  assert.ok(beforeTripDelete.assignments.some((a: any) => a.tripTaskId === tent.id));

  assert.equal((await admin.del(`/api/trips/${tripId}`)).status, 200);
  assert.equal((await admin.get(`/api/trips/${tripId}`)).status, 404);
  const afterTripDelete = await admin.json<any>(
    await admin.get(`/api/chores?from=${today()}&to=${addDays(today(), 14)}&profileId=${childId}`),
  );
  assert.ok(!afterTripDelete.assignments.some((a: any) => a.tripTaskId === tent.id));
  const tripChore = get<{ count: number }>(
    'SELECT COUNT(*) AS count FROM chores WHERE title = ?', `Pack: ${tent.name}`,
  )!.count;
  assert.equal(tripChore, 0, 'deleting a trip removes packing-generated chores');
  const eventsAfterDelete = await admin.json<any>(await admin.get(`/api/events?from=${addDays(today(), 9)}&to=${addDays(today(), 15)}`));
  assert.ok(!eventsAfterDelete.occurrences.some((o: any) => o.tripId === tripId));
});

test('calendar events expand series and survive a single-occurrence edit', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);
  const day = addDays(today(), 3);

  const created = await admin.json<any>(
    await admin.post('/api/events', {
      title: 'Soccer Practice',
      date: day,
      startTime: '17:30',
      endTime: '19:00',
      category: 'sports',
      recurrence: { freq: 'WEEKLY', interval: 1, byweekday: [new Date(`${day}T00:00:00Z`).getUTCDay()] },
      reminders: [60],
    }),
  );
  const eventId = created.event.id;

  const window = `${addDays(today(), 1)}&to=${addDays(today(), 24)}`;
  const series = await admin.json<any>(await admin.get(`/api/events?from=${window}`));
  const occurrences = series.occurrences.filter((o: any) => o.id === eventId);
  assert.ok(occurrences.length >= 3, 'weekly series should expand');

  // Cancel one occurrence only.
  const target = occurrences[0];
  const del = await admin.del(
    `/api/events/${eventId}?scope=occurrence&occurrenceDate=${target.occurrenceDate}`,
  );
  assert.equal(del.status, 200);
  const afterCancel = await admin.json<any>(await admin.get(`/api/events?from=${window}`));
  const remaining = afterCancel.occurrences.filter((o: any) => o.id === eventId);
  assert.equal(remaining.length, occurrences.length - 1);

  // Edit another occurrence only.
  await admin.patch(`/api/events/${eventId}?scope=occurrence&occurrenceDate=${remaining[0].occurrenceDate}`, {
    title: 'Soccer (rained out)',
  });
  const afterEdit = await admin.json<any>(await admin.get(`/api/events?from=${window}`));
  const edited = afterEdit.occurrences.find((o: any) => o.id === eventId && o.occurrenceDate === remaining[0].occurrenceDate);
  assert.equal(edited.title, 'Soccer (rained out)');
  assert.equal(edited.overridden, true);
  const untouched = afterEdit.occurrences.find((o: any) => o.id === eventId && o.occurrenceDate === remaining[1].occurrenceDate);
  assert.equal(untouched.title, 'Soccer Practice');
});

test('TV sessions keep finances private until a parent unlocks them', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin, body } = await setupHousehold(server);
  const profileId = body.bootstrap.me.id;

  await admin.post('/api/bills', {
    name: 'Mortgage',
    amountCents: 187200,
    category: 'Housing',
    recurrence: 'MONTHLY',
    dueDate: today(),
  });

  const tv = await login(server, profileId, '1234', 'tv');
  const locked = await tv.client.json<any>(await tv.client.get('/api/dashboard'));
  assert.equal(locked.bills.locked, true);
  assert.ok(locked.bills.count >= 1, 'the TV may know a bill exists, but not its details');
  assert.equal(locked.bills.items.length, 0, 'no amounts or names on a locked TV dashboard');

  const unlock = await tv.client.post('/api/auth/tv-unlock', { secret: '1234' });
  assert.equal(unlock.status, 200, await unlock.text());
  const unlocked = await tv.client.json<any>(await tv.client.get('/api/dashboard'));
  assert.equal(unlocked.bills.locked, false);
  assert.ok(unlocked.bills.items[0]);
});

test('TV unlock attempts stay limited across new sign-ins and a restart', async (t) => {
  const { first, restart } = await restartableServer(t, 'fcc-tv-unlock-');
  const { body } = await setupHousehold(first);
  const profileId = body.bootstrap.me.id;
  const tv = await login(first, profileId, '1234', 'tv');

  for (let index = 0; index < 8; index++) {
    assert.equal((await tv.client.post('/api/auth/tv-unlock', { secret: '0000' })).status, 401, `failed try ${index + 1} is checked`);
  }
  assert.equal((await tv.client.post('/api/auth/tv-unlock', { secret: '0000' })).status, 429, 'the ninth try waits');

  // Signing in again creates a new session but must keep the same limit.
  const again = await login(first, profileId, '1234', 'tv');
  assert.equal((await again.client.post('/api/auth/tv-unlock', { secret: '0000' })).status, 429, 'a new session does not reset the limit');

  const second = await restart();
  const restarted = await login(second, profileId, '1234', 'tv');
  assert.equal((await restarted.client.post('/api/auth/tv-unlock', { secret: '0000' })).status, 429, 'a restart does not clear the count');
});

test('TV sessions are view-only by default, and the household can opt out', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin, body } = await setupHousehold(server);
  const profileId = body.bootstrap.me.id;
  const tv = await login(server, profileId, '1234', 'tv');

  const bootstrap = await tv.client.json<any>(await tv.client.get('/api/bootstrap'));
  assert.equal(bootstrap.readOnly, true);
  assert.equal(bootstrap.permissions.create_events, false);
  assert.equal(bootstrap.permissions.edit_groceries, false);
  assert.equal(bootstrap.permissions.view_finances, true, 'the finance privacy lock stays independent');

  const eventBody = {
    title: 'Attempted from the TV',
    date: today(),
    startTime: '10:00',
    endTime: '11:00',
    category: 'family',
    participantIds: [profileId],
  };
  const event = await tv.client.post('/api/events', eventBody);
  const eventText = await event.text();
  assert.equal(event.status, 403, eventText);
  assert.equal(JSON.parse(eventText).error, 'tv_read_only');

  const groceries = await tv.client.post('/api/groceries/items', { name: 'TV milk' });
  assert.equal(groceries.status, 403, await groceries.text());
  const settings = await tv.client.patch('/api/settings', { settings: { tvReadOnly: false } });
  assert.equal(settings.status, 403, await settings.text());

  // Revealing money on the shared screen must not turn the TV into an editor.
  const unlock = await tv.client.post('/api/auth/tv-unlock', { secret: '1234' });
  assert.equal(unlock.status, 200, await unlock.text());
  const afterUnlock = await tv.client.post('/api/events', eventBody);
  assert.equal(afterUnlock.status, 403, await afterUnlock.text());

  // The lock is a household choice, not a hard-coded device limitation.
  const optedOut = await admin.patch('/api/settings', { settings: { tvReadOnly: false } });
  assert.equal(optedOut.status, 200, await optedOut.text());
  const relaxed = await tv.client.json<any>(await tv.client.get('/api/bootstrap'));
  assert.equal(relaxed.readOnly, false);
  assert.equal(relaxed.permissions.create_events, true);
  const allowed = await tv.client.post('/api/events', { ...eventBody, title: 'Allowed after opt-out' });
  assert.equal(allowed.status, 201, await allowed.text());
});

test('kiosk display protection settings are household-wide and validated', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);

  const defaults = await admin.json<any>(await admin.get('/api/settings'));
  assert.equal(defaults.settings.kioskDisplayProtection, true);
  assert.equal(defaults.settings.kioskRotationMinutes, 5);
  assert.equal(defaults.settings.kioskTransition, 'slide');
  assert.equal(defaults.settings.kioskPixelShift, true);
  assert.equal(defaults.settings.kioskDimEnabled, false);
  assert.equal(defaults.settings.kioskScreenOffEnabled, false);

  const saved = await admin.patch('/api/settings', {
    settings: {
      kioskRotationMinutes: 10,
      kioskTransition: 'fade',
      kioskPixelShift: false,
      kioskDimEnabled: true,
      kioskDimStart: '22:15',
      kioskDimEnd: '06:45',
      kioskScreenOffEnabled: true,
      kioskScreenOffStart: '23:30',
      kioskScreenOffEnd: '05:30',
    },
  });
  assert.equal(saved.status, 200, await saved.text());
  const updated = await admin.json<any>(await admin.get('/api/settings'));
  assert.equal(updated.settings.kioskRotationMinutes, 10);
  assert.equal(updated.settings.kioskTransition, 'fade');
  assert.equal(updated.settings.kioskPixelShift, false);
  assert.equal(updated.settings.kioskDimStart, '22:15');
  assert.equal(updated.settings.kioskScreenOffEnd, '05:30');

  const badInterval = await admin.patch('/api/settings', { settings: { kioskRotationMinutes: 3 } });
  assert.equal(badInterval.status, 400, await badInterval.text());
  const badTime = await admin.patch('/api/settings', { settings: { kioskDimStart: '25:00' } });
  assert.equal(badTime.status, 400, await badTime.text());
});

test('server-sent events notify connected screens of changes', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);

  const controller = new AbortController();
  const response = await fetch(`${server.base}/api/sync/stream`, {
    headers: { cookie: admin.cookie, accept: 'text/event-stream' },
    signal: controller.signal,
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();

  const readUntil = async (needle: string, timeoutMs = 4000): Promise<string> => {
    let buffer = '';
    const started = Date.now();
    while (!buffer.includes(needle)) {
      if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${needle}; got: ${buffer}`);
      const chunk = await Promise.race([
        reader.read(),
        new Promise<{ done: true; value: undefined }>((resolve) =>
          setTimeout(() => resolve({ done: true, value: undefined }), timeoutMs),
        ),
      ]);
      if (chunk.value) buffer += decoder.decode(chunk.value, { stream: true });
      else break;
    }
    return buffer;
  };

  await readUntil('event: ready');
  await admin.post('/api/groceries/items', { name: 'Bread' });
  const change = await readUntil('event: change');
  assert.match(change, /"scopes":\["groceries"/);
  controller.abort();
  await reader.cancel().catch(() => undefined);
});

test('offline retries are idempotent through the idempotency key', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);
  const key = 'offline-test-key-0001';

  const first = await admin.post('/api/groceries/items', { name: 'Eggs' }, { 'idempotency-key': key });
  assert.equal(first.status, 201);
  const replay = await admin.post('/api/groceries/items', { name: 'Eggs' }, { 'idempotency-key': key });
  assert.equal(replay.status, 201);
  assert.equal(replay.headers.get('x-idempotent-replay'), '1');

  const groceries = await admin.json<any>(await admin.get('/api/groceries'));
  assert.equal(groceries.items.filter((i: any) => i.name === 'Eggs').length, 1);
});

test('the QR connection start limit is kept in the database, so a restart still counts', async (t) => {
  const { first, restart } = await restartableServer(t, 'fcc-qr-start-');
  await setupHousehold(first);
  const start = (server: TestServer) => client(server).post('/api/device-connect/start', {}, { origin: server.base });

  for (let index = 0; index < 12; index++) {
    assert.equal((await start(first)).status, 200, `start ${index + 1} shows a QR code`);
  }
  assert.equal((await start(first)).status, 429, 'the thirteenth start waits');

  const second = await restart();
  assert.equal((await start(second)).status, 429, 'a restart does not clear the count');
});

test('the sign-in attempt limit is kept in the database, so a restart still counts', async (t) => {
  const { first, restart } = await restartableServer(t, 'fcc-sign-in-');
  const { body } = await setupHousehold(first);
  const profileId = body.bootstrap.me.id;
  const wrong = (server: TestServer) => client(server).post('/api/auth/login', { profileId, secret: 'not-the-password' });

  for (let index = 0; index < 8; index++) {
    assert.equal((await wrong(first)).status, 401, `failed try ${index + 1} is checked`);
  }
  assert.equal((await wrong(first)).status, 429, 'the ninth try waits');

  const second = await restart();
  assert.equal((await wrong(second)).status, 429, 'a restart does not clear the count');
});

test('credential changes are rate limited and a correct secret clears the count', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const wrong = (who: typeof admin) => who.post('/api/auth/credentials', {
    currentSecret: 'not-the-pin-or-password', pin: '2468',
  });
  assert.equal((await wrong(admin)).status, 401);
  const correct = await admin.post('/api/auth/credentials', {
    currentSecret: 'correct-horse-battery', pin: '2468',
  });
  assert.equal(correct.status, 200, await correct.clone().text());
  const next = await login(server, body.bootstrap.me.id, '2468');
  for (let index = 0; index < 8; index += 1) {
    assert.equal((await wrong(next.client)).status, 401, `wrong credential try ${index + 1} is checked`);
  }
  assert.equal((await wrong(next.client)).status, 429, 'the ninth wrong credential try waits');
});

test('the invite request limit is kept in the database, so a restart still counts', async (t) => {
  const { first, restart } = await restartableServer(t, 'fcc-invite-');
  await setupHousehold(first);
  const open = (server: TestServer) => client(server).get('/api/invite/not-a-real-token');

  for (let index = 0; index < 90; index++) {
    assert.notEqual((await open(first)).status, 429, `request ${index + 1} is checked`);
  }
  assert.equal((await open(first)).status, 429, 'the ninety-first request waits');

  const second = await restart();
  assert.equal((await open(second)).status, 429, 'a restart does not clear the count');
});

test('the recipe import limit is kept in the database, so a restart still counts', async (t) => {
  const { first, restart } = await restartableServer(t, 'fcc-import-');
  const { admin, body } = await setupHousehold(first);
  const attempt = () => admin.post('/api/recipes/import', { url: 'http://127.0.0.1:1/recipe' });

  for (let index = 0; index < 8; index++) {
    assert.notEqual((await attempt()).status, 429, `import ${index + 1} is checked`);
  }
  assert.equal((await attempt()).status, 429, 'the ninth import waits');

  const second = await restart();
  const again = await login(second, body.bootstrap.me.id, 'correct-horse-battery');
  assert.equal((await again.client.post('/api/recipes/import', { url: 'http://127.0.0.1:1/recipe' })).status, 429,
    'a restart does not clear the count');
});

test('the TV pairing start limit is kept in the database, so a restart still counts', async (t) => {
  const { first, restart } = await restartableServer(t, 'fcc-tv-pair-');
  await setupHousehold(first);
  const tv = client(first);

  for (let index = 0; index < 12; index++) {
    const started = await tv.post('/api/pair/start', {});
    assert.equal(started.status, 200, `start ${index + 1} shows a code`);
  }
  const blocked = await tv.post('/api/pair/start', {});
  assert.equal(blocked.status, 429, 'the thirteenth start waits');

  // The count is on disk, so a fresh process on the same file starts blocked.
  const second = await restart();
  assert.equal((await client(second).post('/api/pair/start', {})).status, 429, 'a restart does not clear the count');
});

test('a television pairs from a phone and receives a locked TV session', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin, body } = await setupHousehold(server);

  // The TV asks for a code before anyone is signed in on it.
  const tv = client(server);
  const start = await tv.json<any>(await tv.post('/api/pair/start', {}));
  assert.match(start.code, /^\d{6}$/, 'the TV shows a six-digit code');
  assert.ok(start.token.length >= 20, 'the TV keeps a private polling token');

  const pending = await tv.json<any>(await tv.post('/api/pair/status', { token: start.token }));
  assert.equal(pending.status, 'pending');

  const early = await tv.post('/api/pair/redeem', { token: start.token });
  assert.equal(early.status, 409, 'a TV cannot sign in before approval');

  // Children cannot pair a television; parents and admins can.
  const childRow = await admin.json<any>(
    await admin.post('/api/profiles', { displayName: 'Kid', role: 'child', pin: '4321' }),
  );
  const child = await login(server, childRow.profile.id, '4321');
  const denied = await child.client.post('/api/pair/approve', { code: start.code });
  assert.equal(denied.status, 403);

  const approved = await admin.post('/api/pair/approve', { code: start.code });
  assert.equal(approved.status, 200, await approved.text());
  const status = await tv.json<any>(await tv.post('/api/pair/status', { token: start.token }));
  assert.equal(status.status, 'approved');
  assert.equal(status.profileName, body.bootstrap.me.displayName);

  const redeem = await tv.post('/api/pair/redeem', { token: start.token });
  assert.equal(redeem.status, 200, await redeem.text());
  const cookie = (redeem.headers.get('set-cookie') ?? '').split(';')[0];
  assert.ok(cookie.startsWith('fcc_session='));

  const paired = client(server, cookie);
  const bootstrap = await paired.json<any>(await paired.get('/api/bootstrap'));
  assert.equal(bootstrap.me.displayName, body.bootstrap.me.displayName);
  const dashboard = await paired.json<any>(await paired.get('/api/dashboard'));
  assert.equal(dashboard.bills.locked, true, 'a paired TV starts with finances hidden');

  const again = await tv.post('/api/pair/redeem', { token: start.token });
  assert.equal(again.status, 409, 'a pairing token is single use');

  const devices = await admin.json<any>(await admin.get('/api/devices'));
  const television = devices.devices.find((device: any) => device.device === 'tv');
  assert.ok(television, 'the television is listed for the household');
  assert.equal(television.kind, 'tv');

  const revoke = await admin.del(`/api/devices/${television.id}`);
  assert.equal(revoke.status, 200);
  const afterRevoke = await paired.get('/api/dashboard');
  assert.equal(afterRevoke.status, 401, 'revoking a device ends its session immediately');
  const remaining = await admin.json<any>(await admin.get('/api/devices'));
  assert.ok(!remaining.devices.some((device: any) => device.id === television.id));
});

test('a subscribed calendar is imported read-only and survives an outage', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);

  const day = addDays(today(), 1);
  const allDay = addDays(today(), 2);
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Example School//Calendar//EN',
    'X-WR-CALNAME:Lincoln Elementary',
    'BEGIN:VEVENT',
    'UID:practice@example.com',
    `DTSTART:${day.replace(/-/g, '')}T230000Z`,
    `DTEND:${day.replace(/-/g, '')}T233000Z`,
    'SUMMARY:Swim practice',
    'LOCATION:Aquatic Center',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:inset@example.com',
    `DTSTART;VALUE=DATE:${allDay.replace(/-/g, '')}`,
    'SUMMARY:School closed',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  let down = false;
  const feedServer = createServer((_request, response) => {
    if (down) {
      response.writeHead(503);
      response.end('unavailable');
      return;
    }
    response.writeHead(200, { 'content-type': 'text/calendar; charset=utf-8' });
    response.end(ics);
  });
  await new Promise<void>((resolve) => feedServer.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => feedServer.close(() => resolve())));
  const port = (feedServer.address() as AddressInfo).port;
  const address = `http://127.0.0.1:${port}/family.ics`;
  const range = `from=${today()}&to=${addDays(today(), 7)}`;

  // One paste: no name typed, the feed names itself from X-WR-CALNAME.
  const created = await admin.post('/api/calendar/feeds', { url: address });
  assert.equal(created.status, 201);
  const createdBody = await admin.json<any>(created);
  assert.equal(createdBody.sync.ok, true);
  assert.equal(createdBody.feed.lastStatus, 'ok');
  assert.equal(createdBody.feed.name, 'Lincoln Elementary');
  const feedId = createdBody.feed.id;

  const calendar = await admin.json<any>(await admin.get(`/api/events?${range}`));
  assert.equal(calendar.feeds.length, 1);
  assert.deepEqual(
    calendar.imported.map((item: any) => item.title).sort(),
    ['School closed', 'Swim practice'],
  );
  const practice = calendar.imported.find((item: any) => item.title === 'Swim practice');
  assert.equal(practice.feedName, 'Lincoln Elementary');
  assert.equal(practice.allDay, false);
  assert.equal(practice.location, 'Aquatic Center');
  assert.equal(practice.occurrenceDate, day);

  // Children can read the shared schedule but cannot hand household data to a new address.
  const childProfile = await admin.json<any>(
    await admin.post('/api/profiles', {
      displayName: 'Emma',
      role: 'child',
      color: '#22c55e',
      avatar: '👧',
      pin: '2468',
    }),
  );
  const child = await login(server, childProfile.profile.id, '2468');
  assert.equal((await child.client.get(`/api/events?${range}`)).status, 200);
  assert.equal((await child.client.post('/api/calendar/feeds', { name: 'Mine', url: address })).status, 403);
  const childFeeds = await child.client.json<any>(await child.client.get('/api/calendar/feeds'));
  assert.equal(childFeeds.feeds.length, 1);
  assert.equal(childFeeds.feeds[0].url, '', 'a calendar feed address stays with calendar managers');
  assert.equal(JSON.stringify(childFeeds).includes(address), false);
  const adminFeeds = await admin.json<any>(await admin.get('/api/calendar/feeds'));
  assert.equal(adminFeeds.feeds[0].url, address);

  // Only http(s) addresses are accepted.
  assert.equal((await admin.post('/api/calendar/feeds', { name: 'Local file', url: 'file:///etc/passwd' })).status, 400);

  // An unreachable feed records the problem but keeps its last good events.
  down = true;
  const resync = await admin.json<any>(await admin.post(`/api/calendar/feeds/${feedId}/sync`));
  assert.equal(resync.sync.ok, false);
  const afterOutage = await admin.json<any>(await admin.get(`/api/events?${range}`));
  assert.equal(afterOutage.imported.length, 2);
  const feeds = await admin.json<any>(await admin.get('/api/calendar/feeds'));
  assert.equal(feeds.feeds[0].lastStatus, 'error');
  assert.match(feeds.feeds[0].lastError, /503/);

  // Removing the subscription removes its events everywhere.
  assert.equal((await admin.del(`/api/calendar/feeds/${feedId}`)).status, 200);
  const cleaned = await admin.json<any>(await admin.get(`/api/events?${range}`));
  assert.equal(cleaned.imported.length, 0);
});

test('a guest link shows one event, records the answer, and can be revoked', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);

  const date = addDays(today(), 1);
  const created = await admin.json<any>(
    await admin.post('/api/events', {
      title: 'Neighbourhood barbecue',
      date,
      startTime: '16:00',
      endTime: '19:00',
      category: 'family',
      location: 'Back garden',
      description: 'Bring something for the grill.',
      participantIds: [],
    }),
  );
  const eventId = created.event.id;

  // Inviting outside the household needs the permission, so a child cannot.
  const childProfile = await admin.json<any>(
    await admin.post('/api/profiles', {
      displayName: 'Emma',
      role: 'child',
      color: '#22c55e',
      avatar: '👧',
      pin: '2468',
    }),
  );
  const child = await login(server, childProfile.profile.id, '2468');
  assert.equal(
    (await child.client.post(`/api/events/${eventId}/invites`, { guestName: 'Gonzalez family' })).status,
    403,
  );
  assert.equal((await child.client.get(`/api/events/${eventId}/invites`)).status, 403,
    'a child cannot list guest names or RSVP answers');

  const invite = await admin.json<any>(
    await admin.post(`/api/events/${eventId}/invites`, {
      guestName: 'Gonzalez family',
      occurrenceDate: date,
    }),
  );
  assert.match(invite.path, /^\/invite\//);

  // The guest has no session at all.
  const guest = client(server);
  const view = await guest.json<any>(await guest.get(`/api/invite/${invite.token}`));
  assert.equal(view.event.title, 'Neighbourhood barbecue');
  assert.equal(view.event.location, 'Back garden');
  assert.equal(view.event.description, 'Bring something for the grill.');
  assert.equal(view.invite.guestName, 'Gonzalez family');
  assert.equal(view.invite.rsvp, 'pending');
  assert.equal(view.household.name, 'Test Household');

  // A guest link is not a back door into the household.
  assert.equal((await guest.get('/api/events')).status, 401);
  assert.equal((await guest.get('/api/bills')).status, 401);
  assert.equal((await guest.get('/api/dashboard')).status, 401);

  const answered = await guest.json<any>(
    await guest.post(`/api/invite/${invite.token}/rsvp`, { rsvp: 'accepted', note: 'Bringing a salad' }),
  );
  assert.equal(answered.invite.rsvp, 'accepted');

  const listed = await admin.json<any>(await admin.get(`/api/events/${eventId}/invites`));
  assert.equal(listed.invites.length, 1);
  assert.equal(listed.invites[0].rsvp, 'accepted');
  assert.equal(listed.invites[0].note, 'Bringing a salad');
  // The link itself is never handed back to the household after creation.
  assert.equal(listed.invites[0].token, undefined);

  // An unknown or revoked token looks the same as one that never existed.
  assert.equal((await client(server).get('/api/invite/not-a-real-token-at-all')).status, 404);
  assert.equal((await admin.del(`/api/invites/${listed.invites[0].id}`)).status, 200);
  assert.equal((await guest.get(`/api/invite/${invite.token}`)).status, 404);
});
