import { test } from 'node:test';
import assert from 'node:assert/strict';
import { client, login, setupHousehold, startServer } from './helpers.js';

/**
 * The review's December example: $54.00 + $245.60 + $82.00 = $381.60 spent
 * against $1,030.00 planned leaves $648.40, which is 37% used. Every surface
 * (desktop/phone Bills, the dashboard summary and the kiosk) must agree.
 */
test('one spending-versus-plan calculation matches on Bills, dashboard and kiosk', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);
  const initial = await admin.json<any>(await admin.get('/api/bills'));
  const today: string = initial.today;
  const month: string = initial.month;

  await admin.put('/api/budgets', {
    budgets: [
      { category: 'Family fun', monthlyLimitCents: 18000 },
      { category: 'Groceries', monthlyLimitCents: 65000 },
      { category: 'Transport', monthlyLimitCents: 20000 },
    ],
  });
  for (const [category, amountCents] of [
    ['Family fun', 5400],
    ['Groceries', 24560],
    ['Transport', 8200],
  ] as const) {
    const res = await admin.post('/api/expenses', { category, amountCents, spentOn: today });
    assert.equal(res.status, 201);
  }
  const [todayYear, todayMonth, todayDay] = today.split('-').map(Number);
  const lastDay = new Date(Date.UTC(todayYear, todayMonth, 0)).getUTCDate();
  for (const [name, amountCents, dayOffset, autopay] of [
    ['Home internet', 6500, 2, true],
    ['Electricity', 11800, 5, false],
    ['Music lessons', 8000, 8, false],
    ['Family streaming', 1599, 12, true],
  ] as const) {
    const due = new Date(Date.UTC(todayYear, todayMonth - 1, Math.min(lastDay, todayDay + dayOffset)))
      .toISOString()
      .slice(0, 10);
    const res = await admin.post('/api/bills', {
      name,
      amountCents,
      category: 'Household',
      recurrence: 'MONTHLY',
      dueDate: due,
      autopay,
    });
    assert.equal(res.status, 201);
  }

  const bills = await admin.json<any>(await admin.get(`/api/bills?month=${month}`));
  assert.equal(bills.summary.spentThisMonthCents, 38160);
  assert.equal(bills.summary.budgetRemainingCents, 64840);
  assert.equal(bills.summary.budgetPercentUsed, 37);
  assert.equal(bills.summary.totalBudgetCents, 103000);
  assert.equal(bills.summary.dueThisMonthCents, 27899, 'four upcoming bills stay separate from budget spending');
  assert.equal(bills.summary.confirmedThisMonthCents, 0);
  assert.deepEqual(
    bills.summary.budgetLines.map((line: any) => [line.category, line.spentCents, line.limitCents]),
    [
      ['Family fun', 5400, 18000],
      ['Groceries', 24560, 65000],
      ['Transport', 8200, 20000],
    ],
  );

  const dashboard = await admin.json<any>(await admin.get('/api/dashboard'));
  assert.equal(dashboard.bills.monthTotalCents, 27899);
  assert.equal(dashboard.bills.budgetRemainingCents, 64840);

  const kiosk = await admin.json<any>(await admin.get('/api/kiosk/studio'));
  assert.equal(kiosk.finance.spentThisMonthCents, 38160);
  assert.equal(kiosk.finance.totalBudgetCents, 103000);
  assert.equal(kiosk.finance.budgetRemainingCents, 64840);
  assert.equal(kiosk.finance.budgetPercentUsed, 37);
  assert.equal(kiosk.finance.dueThisMonthCents, 27899);
  assert.equal(kiosk.finance.budgetLines.reduce((sum: number, line: any) => sum + line.spentCents, 0), 38160);
});

test('no spending, overspend and month rollover keep the same shared calculation', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);
  const initial = await admin.json<any>(await admin.get('/api/bills'));
  const today: string = initial.today;
  const month: string = initial.month;
  const [year, monthNumber] = month.split('-').map(Number);
  const previous = new Date(Date.UTC(year, monthNumber - 2, 15)).toISOString().slice(0, 10);
  const next = new Date(Date.UTC(year, monthNumber + 1, 15)).toISOString().slice(0, 10);

  await admin.put('/api/budgets', { budgets: [{ category: 'Groceries', monthlyLimitCents: 30000 }] });

  // No spending: the full plan remains.
  const empty = await admin.json<any>(await admin.get(`/api/bills?month=${month}`));
  assert.equal(empty.summary.spentThisMonthCents, 0);
  assert.equal(empty.summary.budgetRemainingCents, 30000);
  assert.equal(empty.summary.budgetPercentUsed, 0);

  // Overspend: remaining is negative and the used percentage is not capped.
  const overspendId = (await admin.json<{ id: string }>(
    await admin.post('/api/expenses', { category: 'Groceries', amountCents: 45000, spentOn: today }),
  )).id;
  const over = await admin.json<any>(await admin.get(`/api/bills?month=${month}`));
  assert.equal(over.summary.spentThisMonthCents, 45000);
  assert.equal(over.summary.budgetRemainingCents, -15000);
  assert.equal(over.summary.budgetPercentUsed, 150);
  assert.equal(over.summary.budgetLines[0].percent, 100, 'the bar stays inside its track');

  // Another month's expenses do not touch this month.
  await admin.del(`/api/expenses/${overspendId}`);
  await admin.post('/api/expenses', { category: 'Groceries', amountCents: 9000, spentOn: previous });
  await admin.post('/api/expenses', { category: 'Groceries', amountCents: 7000, spentOn: next });
  const clear = await admin.json<any>(await admin.get(`/api/bills?month=${month}`));
  assert.equal(clear.summary.spentThisMonthCents, 0);
  assert.equal(clear.summary.budgetRemainingCents, 30000);
  const earlier = await admin.json<any>(await admin.get(`/api/bills?month=${previous.slice(0, 7)}`));
  assert.equal(earlier.summary.spentThisMonthCents, 9000);
  assert.equal(earlier.summary.budgetRemainingCents, 21000);
  assert.equal(earlier.summary.budgetPercentUsed, 30);
  const later = await admin.json<any>(await admin.get(`/api/bills?month=${next.slice(0, 7)}`));
  assert.equal(later.summary.spentThisMonthCents, 7000);
});

test('a confirmed bill counts once against its category budget', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);
  const initial = await admin.json<any>(await admin.get('/api/bills'));
  const today: string = initial.today;
  const month: string = initial.month;
  await admin.put('/api/budgets', { budgets: [{ category: 'Utilities', monthlyLimitCents: 40000 }] });
  const bill = await admin.json<{ id: string }>(
    await admin.post('/api/bills', {
      name: 'Power',
      amountCents: 5000,
      category: 'Utilities',
      recurrence: 'MONTHLY',
      dueDate: today,
      autopay: false,
    }),
  );
  let view = await admin.json<any>(await admin.get(`/api/bills?month=${month}`));
  assert.equal(view.summary.spentThisMonthCents, 0, 'an unpaid bill is not spending yet');
  const occurrence = view.monthOccurrences.find((item: any) => item.bill.id === bill.id);
  assert.ok(occurrence);
  await admin.post(`/api/bills/${bill.id}/payments`, { periodKey: occurrence.periodKey, status: 'confirmed' });
  view = await admin.json<any>(await admin.get(`/api/bills?month=${month}`));
  assert.equal(view.summary.spentThisMonthCents, 5000);
  assert.equal(view.summary.budgetRemainingCents, 35000);
  assert.equal(view.summary.budgetPercentUsed, 13);
  assert.equal(view.summary.budgetLines[0].spentCents, 5000, 'the confirmed bill is counted once');
  assert.equal(view.summary.confirmedThisMonthCents, 5000, 'paid bills remain visible separately');
  await admin.post('/api/expenses', { category: 'Utilities', amountCents: 2000, spentOn: today });
  view = await admin.json<any>(await admin.get(`/api/bills?month=${month}`));
  assert.equal(view.summary.spentThisMonthCents, 7000);
  assert.equal(view.summary.budgetLines[0].spentCents, 7000);
});

test('bill notifications and trip money follow finance access', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin, body } = await setupHousehold(server);
  const today: string = (await admin.json<any>(await admin.get('/api/bills'))).today;

  const childProfile = (await admin.json<any>(await admin.post('/api/profiles', {
    displayName: 'Emma', role: 'child', pin: '2468',
  }))).profile;
  const child = await login(server, childProfile.id, '2468');

  await admin.post('/api/bills', {
    name: 'Secret Mortgage',
    amountCents: 187200,
    category: 'Housing',
    recurrence: 'MONTHLY',
    dueDate: today,
    autopay: false,
  });
  const adminNotes = await admin.json<any>(await admin.get('/api/notifications'));
  assert.ok(adminNotes.notifications.some((note: any) => note.kind === 'bill_due'), 'a finance profile sees bill reminders');
  const childNotes = await child.client.json<any>(await child.client.get('/api/notifications'));
  assert.equal(childNotes.notifications.some((note: any) => note.kind === 'bill_due'), false);
  assert.equal(JSON.stringify(childNotes).includes('1872.00'), false, 'a child inbox carries no bill amount');

  const trip = await admin.json<{ trip: { id: string } }>(await admin.post('/api/trips', {
    title: 'Summer trip',
    destination: 'Lake Pinecrest',
    startDate: today,
    endDate: today,
    budgetCents: 140000,
    participantIds: [childProfile.id],
  }));
  await admin.post(`/api/trips/${trip.trip.id}/itinerary`, {
    date: today,
    title: 'Campsite',
    isReservation: true,
    confirmation: 'CNF-SECRET-123',
    costCents: 28000,
    budgetCategory: 'Lodging',
  });
  const task = await admin.json<{ id: string }>(await admin.post(`/api/trips/${trip.trip.id}/tasks`, {
    title: 'Book the site',
  }));
  assert.equal((await admin.put(`/api/profiles/${childProfile.id}/permissions`, {
    permissions: { create_events: false },
  })).status, 200);

  const childList = await child.client.json<any>(await child.client.get('/api/trips'));
  assert.equal(childList.trips[0].trip.budgetCents, 0);
  assert.equal(childList.trips[0].plannedCents, 0);
  assert.deepEqual(childList.trips[0].reservations, { total: 0, confirmed: 0 });
  const childDetail = await child.client.json<any>(await child.client.get(`/api/trips/${trip.trip.id}`));
  assert.equal(childDetail.trip.budgetCents, 0);
  assert.deepEqual(childDetail.budget, { plannedCents: 0, limitCents: 0, lines: [] });
  assert.equal(childDetail.itinerary[0].confirmation, null);
  assert.equal(childDetail.itinerary[0].costCents, 0);
  assert.deepEqual(childDetail.reservations, { total: 0, confirmed: 0 });
  assert.equal(JSON.stringify(childDetail).includes('CNF-SECRET-123'), false);

  assert.equal((await child.client.patch(`/api/trips/tasks/${task.id}`, { done: true })).status, 403,
    'a profile without create_events cannot change trip planning tasks');
  assert.equal((await admin.patch(`/api/trips/tasks/${task.id}`, { done: true })).status, 200);
  const adminDetail = await admin.json<any>(await admin.get(`/api/trips/${trip.trip.id}`));
  assert.equal(adminDetail.trip.budgetCents, 140000);
  assert.equal(adminDetail.itinerary[0].confirmation, 'CNF-SECRET-123');
  assert.equal(adminDetail.itinerary[0].costCents, 28000);
  assert.equal(body.bootstrap.me.id, (await admin.json<any>(await admin.get('/api/bootstrap'))).me.id);
});

test('a locked TV session never receives budget totals', async (t) => {
  const server = await startServer();
  t.after(async () => server.close());
  const { admin } = await setupHousehold(server);
  const today: string = (await admin.json<any>(await admin.get('/api/bills'))).today;
  await admin.put('/api/budgets', { budgets: [{ category: 'Groceries', monthlyLimitCents: 30000 }] });
  await admin.post('/api/expenses', { category: 'Groceries', amountCents: 4500, spentOn: today });
  const profiles = await admin.json<any>(await admin.get('/api/profiles'));
  const adminId = profiles.profiles.find((profile: any) => profile.role === 'admin')!.id;
  const tv = await client(server).post('/api/auth/login', { profileId: adminId, secret: 'correct-horse-battery', device: 'tv' });
  assert.equal(tv.status, 200);
  const cookie = (tv.headers.getSetCookie?.()[0] ?? tv.headers.get('set-cookie') ?? '').split(';')[0];
  const tvClient = client(server, cookie);
  const locked = await tvClient.json<any>(await tvClient.get('/api/bills'));
  assert.equal(locked.locked, true);
  assert.equal(locked.summary.spentThisMonthCents, 0);
  assert.equal(locked.summary.budgetRemainingCents, null);
  assert.equal(locked.summary.budgetPercentUsed, 0);
  assert.deepEqual(locked.summary.budgetLines, []);
});
