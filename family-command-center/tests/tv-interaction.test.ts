import test from 'node:test';
import assert from 'node:assert/strict';
import { login, setupHousehold, startServer } from './helpers.js';
import { localDate, nowIso } from '../server/lib/time.js';

const TV_KEY = 'tv-living-room';
const OTHER_KEY = 'tv-kitchen';

/**
 * The mode belongs to the paired TV session. A header from a browser cannot
 * move that session to another screen's settings. An interactive TV may tick
 * groceries, complete its own chores and approve a waiting chore; a child may
 * not approve, and a display-only screen closes every action.
 */
test('an interactive TV acts on its paired session, and a header cannot change it', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const adminId = body.bootstrap.me.id;
  const child = (await admin.json<{ profile: { id: string } }>(
    await admin.post('/api/profiles', {
      displayName: 'TV Child',
      role: 'child',
      avatar: '🐢',
      color: '#22c55e',
      pin: '2468',
    }),
  )).profile;

  // A phone administrator configures both screens before they act.
  const saved = await admin.put('/api/frame/device', {
    key: TV_KEY,
    name: 'Living room TV',
    interactionMode: 'remote',
    pinInput: 'physical',
  });
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.equal((await admin.put('/api/frame/device', {
    key: OTHER_KEY,
    name: 'Kitchen TV',
    interactionMode: 'remote',
    pinInput: 'keypad',
  })).status, 200);

  // Before sign-in the key only chooses how the PIN pad looks. It cannot turn
  // on the interactive mode.
  const beforeSignIn = await fetch(`${server.base}/api/bootstrap`, {
    headers: { 'x-fcc-tv-key': TV_KEY },
  }).then((response) => response.json()) as {
    tvInteractionMode: string;
    tvPinInput: string;
  };
  assert.equal(beforeSignIn.tvInteractionMode, 'display');
  assert.equal(beforeSignIn.tvPinInput, 'physical');

  // The TV session is created with the screen key, so later requests need no
  // header of their own.
  const tv = await login(server, adminId, '1234', 'tv', { 'x-fcc-tv-key': TV_KEY });
  const locked = await tv.client.post('/api/tv/lock', {}, { origin: server.base });
  assert.equal(locked.status, 200, await locked.clone().text());
  const chosen = await tv.client.post('/api/tv/profile', { profileId: child.id, secret: '2468' }, { origin: server.base });
  assert.equal(chosen.status, 200, await chosen.clone().text());

  const configured = await tv.client.get('/api/bootstrap').then((response) => response.json()) as {
    readOnly: boolean;
    tvViewerMode: boolean;
    tvInteractionMode: string;
    tvPinInput: string;
    permissions: { edit_groceries: boolean; approve_chores: boolean };
  };
  assert.equal(configured.readOnly, true, 'the general TV edit lock stays on');
  assert.equal(configured.tvViewerMode, true);
  assert.equal(configured.tvInteractionMode, 'remote', 'the session keeps the screen mode without a header');
  assert.equal(configured.tvPinInput, 'physical');
  assert.equal(configured.permissions.edit_groceries, true, 'the grocery action keeps its permission');
  assert.equal(configured.permissions.approve_chores, false, 'a child cannot approve chores');

  const milk = await admin.json<{ item: { id: string } }>(
    await admin.post('/api/groceries/items', { name: 'Milk' }),
  );
  const checked = await tv.client.post(`/api/groceries/items/${milk.item.id}/toggle`, { done: true });
  assert.equal(checked.status, 200, await checked.clone().text(), 'the bound session needs no header');

  // The kitchen is also interactive. Sending its key must not change this
  // living-room session, even after the living room is set back to display.
  const displayOnly = await admin.put('/api/frame/device', {
    key: TV_KEY,
    interactionMode: 'display',
  });
  assert.equal(displayOnly.status, 200, await displayOnly.clone().text());
  const spoofed = await tv.client.post(
    `/api/groceries/items/${milk.item.id}/toggle`,
    { done: false },
    { 'x-fcc-tv-key': OTHER_KEY },
  );
  assert.equal(spoofed.status, 403, 'another screen’s key is ignored');
  assert.equal((await spoofed.json() as { error: string }).error, 'tv_read_only');
  const spoofedBootstrap = await tv.client.get('/api/bootstrap').then((response) => response.json()) as {
    tvInteractionMode: string;
  };
  assert.equal(spoofedBootstrap.tvInteractionMode, 'display');

  // Turn the living room back on for the rest of the test.
  assert.equal((await admin.put('/api/frame/device', {
    key: TV_KEY,
    interactionMode: 'remote',
  })).status, 200);

  // The child's own chore can be completed from the remote.
  const today = localDate(nowIso(), 'America/Denver');
  const created = await admin.post('/api/chores', {
    title: 'Feed the TV pets',
    points: 3,
    requireApproval: true,
    memberIds: [child.id],
    recurrence: { freq: 'ONCE', interval: 1, date: today, dueTime: '18:00' },
  });
  assert.equal(created.status, 201, await created.clone().text());
  const choreId = (await created.json() as { chore: { id: string } }).chore.id;
  const list = await admin.json<{ assignments: { id: string; choreId: string }[] }>(
    await admin.get(`/api/chores?from=${today}&to=${today}`),
  );
  const assignment = list.assignments.find((row) => row.choreId === choreId);
  assert.ok(assignment, 'the chore generated an assignment');

  const completed = await tv.client.post(
    `/api/assignments/${assignment.id}/status`,
    { status: 'awaiting_approval' },
  );
  assert.equal(completed.status, 200, await completed.clone().text());
  assert.equal((await completed.json() as { assignment: { status: string } }).assignment.status, 'awaiting_approval');

  // Even a display-only TV lets the signed-in child reopen and finish their own
  // chore. Ownership is checked by the chore service.
  assert.equal((await admin.put('/api/frame/device', {
    key: TV_KEY,
    interactionMode: 'display',
  })).status, 200);
  const reopened = await tv.client.post(`/api/assignments/${assignment.id}/status`, { status: 'todo' });
  assert.equal(reopened.status, 200, await reopened.clone().text());
  const finished = await tv.client.post(`/api/assignments/${assignment.id}/status`, { status: 'awaiting_approval' });
  assert.equal(finished.status, 200, await finished.clone().text());
  assert.equal((await admin.put('/api/frame/device', {
    key: TV_KEY,
    interactionMode: 'remote',
  })).status, 200);

  // A parent signed into the same screen gets the waiting chore in the kiosk
  // feed and can approve it. The approved row disappears from the feed.
  const parentTv = await login(server, adminId, '1234', 'tv', { 'x-fcc-tv-key': TV_KEY });
  assert.equal((await parentTv.client.post('/api/tv/lock', {}, { origin: server.base })).status, 200);
  assert.equal((await parentTv.client.post(
    '/api/tv/profile',
    { profileId: adminId, secret: '1234' },
    { origin: server.base },
  )).status, 200);
  const parentSession = await parentTv.client.get('/api/bootstrap').then((response) => response.json()) as {
    tvInteractionMode: string;
    permissions: { approve_chores: boolean };
  };
  assert.equal(parentSession.tvInteractionMode, 'remote');
  assert.equal(parentSession.permissions.approve_chores, true);

  // The TV may rename itself and choose its album, but the household decides
  // whether the screen is interactive. A TV session cannot unlock itself.
  const selfMode = await parentTv.client.put('/api/frame/device', {
    key: TV_KEY,
    interactionMode: 'touch',
    pinInput: 'physical',
  });
  assert.equal(selfMode.status, 403, await selfMode.clone().text());
  assert.equal((await selfMode.json() as { error: string }).error, 'tv_mode_locked');
  const selfName = await parentTv.client.put('/api/frame/device', {
    key: TV_KEY,
    name: 'Living room TV',
    interactionMode: 'remote',
    pinInput: 'physical',
  });
  assert.equal(selfName.status, 200, await selfName.clone().text());

  // A parent in display-only mode has no approval action and no approval call.
  assert.equal((await admin.put('/api/frame/device', {
    key: TV_KEY,
    interactionMode: 'display',
  })).status, 200);
  const displayBootstrap = await parentTv.client.get('/api/bootstrap').then((response) => response.json()) as {
    tvInteractionMode: string;
    permissions: { approve_chores: boolean };
  };
  assert.equal(displayBootstrap.tvInteractionMode, 'display');
  assert.equal(displayBootstrap.permissions.approve_chores, false);
  const displayFeed = await parentTv.client.json<{ approvals: unknown[] }>(
    await parentTv.client.get('/api/kiosk/studio'),
  );
  assert.deepEqual(displayFeed.approvals, []);
  const displayApprove = await parentTv.client.post(
    `/api/assignments/${assignment.id}/status`,
    { status: 'done' },
  );
  assert.equal(displayApprove.status, 403, await displayApprove.clone().text());
  assert.equal((await admin.put('/api/frame/device', {
    key: TV_KEY,
    interactionMode: 'remote',
  })).status, 200);

  // A TV with nobody signed in has no actions, even when the screen is
  // interactive. The grant needs both a person and an action.
  const householdTv = await login(server, adminId, '1234', 'tv', { 'x-fcc-tv-key': TV_KEY });
  const householdBootstrap = await householdTv.client.get('/api/bootstrap').then((response) => response.json()) as {
    tvViewerMode: boolean;
    tvInteractionMode: string;
    permissions: { approve_chores: boolean; edit_groceries: boolean };
  };
  assert.equal(householdBootstrap.tvViewerMode, false);
  assert.equal(householdBootstrap.tvInteractionMode, 'remote');
  assert.equal(householdBootstrap.permissions.approve_chores, false);
  assert.equal(householdBootstrap.permissions.edit_groceries, false);
  const householdGrocery = await householdTv.client.post(
    `/api/groceries/items/${milk.item.id}/toggle`,
    { done: true },
  );
  assert.equal(householdGrocery.status, 403, await householdGrocery.clone().text());
  const householdApprove = await householdTv.client.post(
    `/api/assignments/${assignment.id}/status`,
    { status: 'done' },
  );
  assert.equal(householdApprove.status, 403, await householdApprove.clone().text());

  // A child cannot use the approval route on their own waiting chore.
  const childSelfApprove = await tv.client.post(
    `/api/assignments/${assignment.id}/status`,
    { status: 'done' },
  );
  assert.equal(childSelfApprove.status, 403, await childSelfApprove.clone().text());
  assert.equal((await childSelfApprove.json() as { error: string }).error, 'approval_required');

  // A child cannot approve another member's waiting chore either.
  const parentChoreRes = await admin.post('/api/chores', {
    title: 'Parent paperwork',
    points: 2,
    requireApproval: true,
    memberIds: [adminId],
    recurrence: { freq: 'ONCE', interval: 1, date: today, dueTime: '18:00' },
  });
  assert.equal(parentChoreRes.status, 201, await parentChoreRes.clone().text());
  const parentChoreId = (await parentChoreRes.json() as { chore: { id: string } }).chore.id;
  const parentList = await admin.json<{ assignments: { id: string; choreId: string }[] }>(
    await admin.get(`/api/chores?from=${today}&to=${today}`),
  );
  const parentAssignment = parentList.assignments.find((row) => row.choreId === parentChoreId);
  assert.ok(parentAssignment, 'the parent chore generated an assignment');
  assert.equal((await admin.post(
    `/api/assignments/${parentAssignment.id}/status`,
    { status: 'awaiting_approval' },
  )).status, 200);
  const childOtherApprove = await tv.client.post(
    `/api/assignments/${parentAssignment.id}/status`,
    { status: 'done' },
  );
  assert.equal(childOtherApprove.status, 403, await childOtherApprove.clone().text());

  const parentFeed = await parentTv.client.json<{
    approvals: { id: string; profileId: string; choreTitle: string }[];
  }>(await parentTv.client.get('/api/kiosk/studio'));
  assert.ok(
    parentFeed.approvals.some((item) =>
      item.id === assignment.id && item.profileId === child.id && item.choreTitle === 'Feed the TV pets'),
    'the parent kiosk has a named approval action for the child chore',
  );

  const approved = await parentTv.client.post(
    `/api/assignments/${assignment.id}/status`,
    { status: 'done' },
  );
  assert.equal(approved.status, 200, await approved.clone().text());
  assert.equal((await approved.json() as { assignment: { status: string } }).assignment.status, 'done');
  const afterApproval = await parentTv.client.json<{ approvals: { id: string }[] }>(
    await parentTv.client.get('/api/kiosk/studio'),
  );
  assert.equal(afterApproval.approvals.some((item) => item.id === assignment.id), false);

  // A child on the same screen never receives the approval list and cannot
  // approve somebody else's chore.
  const childFeed = await tv.client.json<{ approvals: unknown[] }>(await tv.client.get('/api/kiosk/studio'));
  assert.deepEqual(childFeed.approvals, []);

  // A TV session from before this release has no key. It stays display-only;
  // a header after sign-in cannot claim a screen for it.
  const legacy = await login(server, adminId, '1234', 'tv');
  assert.equal((await legacy.client.get('/api/bootstrap').then((response) => response.json()) as {
    tvInteractionMode: string;
  }).tvInteractionMode, 'display');
  const legacyWithHeader = await legacy.client.get('/api/bootstrap', { 'x-fcc-tv-key': TV_KEY }).then((response) => response.json()) as {
    tvInteractionMode: string;
    permissions: { approve_chores: boolean };
  };
  assert.equal(legacyWithHeader.tvInteractionMode, 'display');
  assert.equal(legacyWithHeader.permissions.approve_chores, false);
  assert.equal((await legacy.client.post(
    `/api/groceries/items/${milk.item.id}/toggle`,
    { done: true },
    { 'x-fcc-tv-key': TV_KEY },
  )).status, 403);
  assert.equal((await legacy.client.get('/api/bootstrap').then((response) => response.json()) as {
    tvInteractionMode: string;
  }).tvInteractionMode, 'display', 'an unbound session never takes a screen from a header');
});
