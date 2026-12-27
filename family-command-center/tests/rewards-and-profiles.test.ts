import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer, setupHousehold, login, client, type TestServer } from './helpers.js';
import { get } from '../server/db.js';
import { localDate } from '../server/lib/time.js';
import { downgradeRewardRequestsToPre30, rewardRequestState } from './reward-migration-fixture.js';

async function household(existingServer?: TestServer) {
  const server = existingServer ?? await startServer();
  const setup = await setupHousehold(server);
  const created = await setup.admin.json<any>(await setup.admin.post('/api/profiles', {
    displayName: 'Reward Child', role: 'child', avatar: '🐼', color: '#22c55e', pin: '2468',
  }));
  const childProfile = created.profile;
  const signedIn = await login(server, childProfile.id, '2468');
  const child = signedIn.client;
  const create = await setup.admin.json<any>(await setup.admin.post('/api/chores', {
    title: 'Reward test chore', points: 30, requireApproval: true,
    memberIds: [childProfile.id], recurrence: { freq: 'ONCE', interval: 1, dueTime: '18:00', date: localDate(new Date().toISOString(), 'America/Denver') },
  }));
  const assignment = get<{ id: string }>('SELECT id FROM chore_assignments WHERE chore_id = ? AND profile_id = ?',
    create.chore.id, childProfile.id)!;
  return { server, ...setup, childProfile, childCookie: signedIn.cookie, child, assignment, chore: create.chore };
}

test('approved chore points fund goals and reward requests without earning points twice or overspending', async (t) => {
  const f = await household();
  t.after(() => f.server.close());
  assert.ok(f.assignment?.id);
  const rewardResponse = await f.admin.post('/api/rewards', { title: 'Choose movie night', cost: 20, description: 'Choose this week’s family movie.' });
  assert.equal(rewardResponse.status, 201, await rewardResponse.clone().text());
  const reward = (await f.admin.json<any>(rewardResponse)).reward;
  assert.equal((await f.child.put('/api/rewards/goals/' + f.childProfile.id, { rewardId: reward.id })).status, 200);
  let data = await f.child.json<any>(await f.child.get('/api/rewards'));
  assert.equal(data.members.length, 1);
  assert.equal(data.members[0].goal.title, reward.title);
  assert.equal(data.members[0].earned, 0);

  await f.child.post('/api/assignments/' + f.assignment.id + '/status', { status: 'awaiting_approval' });
  data = await f.child.json<any>(await f.child.get('/api/rewards'));
  assert.equal(data.members[0].earned, 0, 'pending parent approval earns no points');
  assert.equal((await f.child.post('/api/rewards/requests', {
    rewardId: reward.id, version: reward.version, requestKey: 'not-enough-points-001',
  })).status, 400);
  await f.admin.post('/api/assignments/' + f.assignment.id + '/status', { status: 'done' });
  await f.admin.post('/api/assignments/' + f.assignment.id + '/status', { status: 'done' });
  data = await f.child.json<any>(await f.child.get('/api/rewards'));
  assert.equal(data.members[0].earned, 30, 'repeated approval never creates more earnings');

  const requests = await Promise.all(['concurrent-reward-01', 'concurrent-reward-02'].map((requestKey) =>
    f.child.post('/api/rewards/requests', { rewardId: reward.id, version: reward.version, requestKey })));
  assert.deepEqual(requests.map((response) => response.status).sort(), [201, 400]);
  const request = (await f.child.json<any>(requests.find((response) => response.status === 201)!)).request;
  data = await f.child.json<any>(await f.child.get('/api/rewards'));
  assert.equal(data.members[0].available, 10);
  assert.equal(data.members[0].reserved, 20);
  const replay = await f.child.post('/api/rewards/requests', {
    rewardId: reward.id, version: reward.version,
    requestKey: get<{ request_key: string }>('SELECT request_key FROM reward_requests WHERE id = ?', request.id)!.request_key,
  });
  assert.equal((await f.child.json<any>(replay)).request.id, request.id);
  assert.equal((await f.child.post('/api/rewards/requests/' + request.id + '/review', { status: 'approved', version: 1 })).status, 403);
  const approved = await f.admin.post('/api/rewards/requests/' + request.id + '/review', { status: 'approved', version: 1 });
  assert.equal(approved.status, 200);
  assert.equal((await f.admin.post('/api/rewards/requests/' + request.id + '/review', { status: 'approved', version: 1 })).status, 200);
  data = await f.child.json<any>(await f.child.get('/api/rewards'));
  assert.equal(data.members[0].spent, 20);
  assert.equal(data.members[0].reserved, 0);
  assert.equal(data.members[0].available, 10);
});

test('decline and cancellation release reservations, snapshots survive reward edits and archival', async (t) => {
  const f = await household();
  t.after(() => f.server.close());
  await f.admin.post('/api/assignments/' + f.assignment.id + '/status', { status: 'done' });
  const reward = (await f.admin.json<any>(await f.admin.post('/api/rewards', { title: 'Game time', cost: 10 }))).reward;
  const request = (await f.child.json<any>(await f.child.post('/api/rewards/requests', {
    rewardId: reward.id, version: 1, requestKey: 'request-game-time-001',
  }))).request;
  const edit = await f.admin.put('/api/rewards/' + reward.id, { title: 'Changed reward', cost: 50, active: false, version: 1 });
  assert.equal(edit.status, 200);
  let data = await f.child.json<any>(await f.child.get('/api/rewards'));
  assert.equal(data.members[0].requests[0].cost, 10);
  assert.equal(data.members[0].requests[0].title, 'Game time');
  assert.equal((await f.child.post('/api/rewards/requests', {
    rewardId: reward.id, version: 1, requestKey: 'archived-game-time-01',
  })).status, 404);
  assert.equal((await f.admin.post('/api/rewards/requests/' + request.id + '/review', { status: 'declined', version: 1 })).status, 200);
  data = await f.child.json<any>(await f.child.get('/api/rewards'));
  assert.equal(data.members[0].available, 30);
  const cheaper = (await f.admin.json<any>(await f.admin.post('/api/rewards', { title: 'Choose dessert', cost: 5 }))).reward;
  const next = (await f.child.json<any>(await f.child.post('/api/rewards/requests', {
    rewardId: cheaper.id, version: 1, requestKey: 'request-dessert-0001',
  }))).request;
  assert.equal((await f.child.post('/api/rewards/requests/' + next.id + '/review', { status: 'cancelled', version: 1 })).status, 200);
  assert.equal((await f.child.json<any>(await f.child.get('/api/rewards'))).members[0].available, 30);
  const exported = await f.admin.json<any>(await f.admin.get('/api/admin/export'));
  assert.equal(exported.chore_rewards.length, 2);
  assert.equal(exported.reward_requests.length, 2);
});

test('deleting a reward clears goals and keeps request history with a parent check', async (t) => {
  const f = await household();
  t.after(() => f.server.close());
  await f.child.post('/api/assignments/' + f.assignment.id + '/status', { status: 'awaiting_approval' });
  await f.admin.post('/api/assignments/' + f.assignment.id + '/status', { status: 'done' });
  const reward = (await f.admin.json<any>(await f.admin.post('/api/rewards', {
    title: 'Pizza night', description: 'Choose the toppings', cost: 10,
  }))).reward;
  assert.equal((await f.child.put('/api/rewards/goals/' + f.childProfile.id, { rewardId: reward.id })).status, 200);
  const request = (await f.child.json<any>(await f.child.post('/api/rewards/requests', {
    rewardId: reward.id, version: reward.version, requestKey: 'delete-reward-request-1',
  }))).request;
  assert.equal((await f.admin.post('/api/rewards/requests/' + request.id + '/review', {
    status: 'approved', version: request.version,
  })).status, 200);

  assert.equal((await f.child.del('/api/rewards/' + reward.id + '?version=' + reward.version)).status, 403);
  const tv = (await login(f.server, f.body.bootstrap.me.id, 'correct-horse-battery', 'tv')).client;
  assert.equal((await tv.del('/api/rewards/' + reward.id + '?version=' + reward.version)).status, 403);
  assert.equal((await f.admin.del('/api/rewards/' + reward.id + '?version=99')).status, 409);
  const removed = await f.admin.del('/api/rewards/' + reward.id + '?version=' + reward.version);
  assert.equal(removed.status, 204, await removed.clone().text());
  assert.equal((await f.admin.del('/api/rewards/' + reward.id + '?version=' + reward.version)).status, 404);

  const data = await f.child.json<any>(await f.child.get('/api/rewards'));
  assert.ok(!data.rewards.some((entry: any) => entry.id === reward.id), 'the deleted reward leaves the catalog');
  const member = data.members[0];
  assert.equal(member.goal, null, 'a goal for the deleted reward is cleared');
  assert.equal(member.spent, 10, 'approved spending stays recorded');
  assert.equal(member.available, 20);
  assert.equal(member.requests.length, 1);
  assert.equal(member.requests[0].rewardId, null);
  assert.equal(member.requests[0].title, 'Pizza night');
  assert.equal(member.requests[0].description, 'Choose the toppings');
  assert.equal(member.requests[0].cost, 10);
  assert.equal(member.requests[0].status, 'approved');
});

test('reward permissions protect other members, parental approval, settings and TV sessions', async (t) => {
  const f = await household();
  t.after(() => f.server.close());
  assert.equal((await f.child.post('/api/rewards', { title: 'Free prize', cost: 1 })).status, 403);
  const reward = (await f.admin.json<any>(await f.admin.post('/api/rewards', { title: 'A reward', cost: 10 }))).reward;
  assert.equal((await f.child.put('/api/rewards/goals/' + f.body.bootstrap.me.id, { rewardId: reward.id })).status, 403);
  const tv = (await login(f.server, f.body.bootstrap.me.id, 'correct-horse-battery', 'tv')).client;
  assert.equal((await tv.post('/api/rewards', { title: 'TV reward', cost: 1 })).status, 403);
  await f.admin.patch('/api/settings', { settings: { rewardsEnabled: false } });
  assert.deepEqual(await f.child.json<any>(await f.child.get('/api/rewards')), {
    enabled: false, canManage: false, rewards: [], members: [],
  });
  assert.equal((await f.child.put('/api/rewards/goals/' + f.childProfile.id, { rewardId: reward.id })).status, 403);
});

test('profile edits preserve omitted fields, accept combined emoji avatars and cannot change a child’s role', async (t) => {
  const f = await household();
  t.after(() => f.server.close());
  const edited = await f.admin.patch('/api/profiles/' + f.childProfile.id, {
    displayName: 'Renamed cook', avatar: '👨‍👩‍👧‍👦', color: '#aabbcc', email: 'cook@example.org',
    sortOrder: 5, version: f.childProfile.version,
  });
  assert.equal(edited.status, 200, await edited.clone().text());
  const profile = (await f.admin.json<any>(edited)).profile;
  assert.equal(profile.avatar, '👨‍👩‍👧‍👦');
  assert.equal(profile.email, 'cook@example.org');
  assert.equal(profile.sortOrder, 5);
  assert.equal(profile.role, 'child');
  const selfEdit = await f.child.patch('/api/profiles/' + f.childProfile.id, { avatar: '🧑🏽‍🚀', version: profile.version });
  assert.equal(selfEdit.status, 200);
  const self = (await f.child.json<any>(selfEdit)).profile;
  assert.equal(self.displayName, 'Renamed cook');
  assert.equal(self.avatar, '🧑🏽‍🚀');
  assert.equal(self.color, '#aabbcc');
  assert.equal(self.role, 'child');
  assert.equal((await f.child.patch('/api/profiles/' + self.id, { role: 'admin' })).status, 403);
  assert.equal((await f.child.patch('/api/profiles/' + self.id, { active: false })).status, 403);
  const adminId = f.body.bootstrap.me.id;
  assert.equal((await f.admin.patch('/api/profiles/' + adminId, { role: 'child' })).status, 400);
  assert.equal((await f.admin.patch('/api/profiles/' + adminId, { active: false })).status, 400);
  assert.equal((await f.admin.patch('/api/profiles/' + self.id, { avatar: '🐢', version: f.childProfile.version })).status, 409);
  const renameAdmin = await f.admin.patch('/api/profiles/' + adminId, { displayName: 'Renamed admin' });
  assert.equal(renameAdmin.status, 200);
  assert.equal((await f.admin.json<any>(renameAdmin)).profile.role, 'admin', 'a partial edit never applies create defaults');
});

test('a delegated profile manager cannot take over admin profiles or grant admin access', async (t) => {
  const f = await household();
  t.after(() => f.server.close());
  const adminId = f.body.bootstrap.me.id;

  const parent = (await f.admin.json<any>(await f.admin.post('/api/profiles', {
    displayName: 'Helper parent', role: 'parent', pin: '2468',
  }))).profile;
  assert.equal((await f.admin.put(`/api/profiles/${parent.id}/permissions`, {
    permissions: { manage_profiles: true },
  })).status, 200);
  const helper = await login(f.server, parent.id, '2468');

  assert.equal((await helper.client.post('/api/profiles', {
    displayName: 'Hidden admin', role: 'admin', pin: '1111',
  })).status, 403, 'a delegated manager cannot create an administrator');
  assert.equal((await helper.client.patch(`/api/profiles/${parent.id}`, { role: 'admin' })).status, 403);
  assert.equal((await helper.client.patch(`/api/profiles/${adminId}`, { pin: '0000' })).status, 403);
  assert.equal((await helper.client.patch(`/api/profiles/${adminId}`, { displayName: 'Taken over' })).status, 403);
  assert.equal((await helper.client.put(`/api/profiles/${adminId}/permissions`, {
    permissions: { manage_household: false },
  })).status, 403);
  assert.equal((await helper.client.put(`/api/profiles/${f.childProfile.id}/permissions`, {
    permissions: { manage_household: true },
  })).status, 403, 'a delegated manager cannot grant an admin-only permission');

  // A lower-role password reset is allowed, and it ends the old sessions.
  assert.equal((await f.child.get('/api/dashboard')).status, 200);
  assert.equal((await helper.client.patch(`/api/profiles/${f.childProfile.id}`, { pin: '4321' })).status, 200);
  assert.equal((await f.child.get('/api/dashboard')).status, 401, 'the reset credential ends old sessions');

  // An administrator may reset another administrator, and that also ends the
  // old sessions for the changed profile.
  const second = (await f.admin.json<any>(await f.admin.post('/api/profiles', {
    displayName: 'Second admin', role: 'admin', pin: '1357',
  }))).profile;
  const secondSession = await login(f.server, second.id, '1357');
  assert.equal((await secondSession.client.get('/api/dashboard')).status, 200);
  assert.equal((await f.admin.patch(`/api/profiles/${second.id}`, { password: 'second-admin-password' })).status, 200);
  assert.equal((await secondSession.client.get('/api/dashboard')).status, 401);
});

test('migration 30 upgrades a pre-30 database with reward requests and keeps history after reward deletion', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'fcc-reward-migration-'));
  const dbFile = path.join(dir, 'test.db');
  let server: Awaited<ReturnType<typeof startServer>> | null = null;
  t.after(async () => {
    await server?.close().catch(() => undefined);
  });

  server = await startServer({ dir, dbFile });
  const f = await household(server);
  const { admin, cookie, childProfile, childCookie, child, assignment } = f;
  assert.equal((await child.post(`/api/assignments/${assignment.id}/status`, { status: 'awaiting_approval' })).status, 200);
  assert.equal((await admin.post(`/api/assignments/${assignment.id}/status`, { status: 'done' })).status, 200);
  const reward = (await admin.json<any>(await admin.post('/api/rewards', {
    title: 'Pizza night', description: 'Choose the toppings', cost: 10,
  }))).reward;
  assert.equal((await child.put(`/api/rewards/goals/${childProfile.id}`, { rewardId: reward.id })).status, 200);
  const request = (await child.json<any>(await child.post('/api/rewards/requests', {
    rewardId: reward.id, version: reward.version, requestKey: 'pre30-reward-request-001',
  }))).request;
  assert.equal((await admin.post(`/api/rewards/requests/${request.id}/review`, {
    status: 'approved', version: request.version,
  })).status, 200);

  await server.close();
  server = null;

  downgradeRewardRequestsToPre30(dbFile);
  const legacy = rewardRequestState(dbFile);
  assert.equal(legacy.version, 29, 'the fixture stops before migration 30');
  assert.equal(legacy.rewardIdNotNull, true, 'pre-30 reward_id is required');
  assert.equal(legacy.rewardIdTable, 'chore_rewards');
  assert.equal(legacy.rewardIdOnDelete, 'NO ACTION', 'pre-30 delete did not clear the reward link');
  assert.equal(legacy.requests.length, 1);
  assert.equal(legacy.requests[0].reward_id, reward.id);
  assert.equal(legacy.requests[0].title, 'Pizza night');

  server = await startServer({ dir, dbFile });
  const upgraded = rewardRequestState(dbFile);
  assert.equal(upgraded.version, 34, 'the new server applied migration 30 and later');
  assert.equal(upgraded.rewardIdNotNull, false, 'reward_id is now optional');
  assert.equal(upgraded.rewardIdOnDelete, 'SET NULL', 'deleting a reward keeps its requests');
  assert.deepEqual(upgraded.requests, legacy.requests, 'the upgrade changed no request history');

  const adminAfter = client(server, cookie);
  const catalog = await adminAfter.json<any>(await adminAfter.get('/api/rewards'));
  const currentReward = catalog.rewards.find((entry: any) => entry.id === reward.id);
  assert.ok(currentReward, 'the reward is still in the catalog after the upgrade');
  const removed = await adminAfter.del(`/api/rewards/${reward.id}?version=${currentReward.version}`);
  assert.equal(removed.status, 204, await removed.clone().text());

  const childAfter = client(server, childCookie);
  const data = await childAfter.json<any>(await childAfter.get('/api/rewards'));
  const member = data.members.find((entry: any) => entry.profileId === childProfile.id);
  assert.ok(member);
  assert.ok(!data.rewards.some((entry: any) => entry.id === reward.id), 'the deleted reward leaves the catalog');
  assert.equal(member.goal, null, 'the goal for the deleted reward is cleared');
  assert.equal(member.spent, 10, 'approved spending stays recorded');
  assert.equal(member.available, 20);
  assert.equal(member.requests.length, 1);
  const kept = member.requests.find((entry: any) => entry.id === request.id);
  assert.ok(kept, 'the pre-30 request survives deleting its reward');
  assert.equal(kept.rewardId, null);
  assert.equal(kept.title, 'Pizza night');
  assert.equal(kept.description, 'Choose the toppings');
  assert.equal(kept.cost, 10);
  assert.equal(kept.status, 'approved');
  assert.equal(kept.requestedAt, legacy.requests[0].requested_at);
  assert.equal(kept.reviewedAt, legacy.requests[0].reviewed_at);
  assert.equal(kept.version, legacy.requests[0].version);
  const finalState = rewardRequestState(dbFile);
  assert.deepEqual(finalState.requests, [{ ...legacy.requests[0], reward_id: null }]);
});
