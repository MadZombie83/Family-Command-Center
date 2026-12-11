import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupHousehold, login } from './helpers.js';
import { get } from '../server/db.js';
import { localDate } from '../server/lib/time.js';

async function household() {
  const server = await startServer();
  const setup = await setupHousehold(server);
  const created = await setup.admin.json<any>(await setup.admin.post('/api/profiles', {
    displayName: 'Reward Child', role: 'child', avatar: '🐼', color: '#22c55e', pin: '2468',
  }));
  const childProfile = created.profile;
  const child = (await login(server, childProfile.id, '2468')).client;
  const create = await setup.admin.json<any>(await setup.admin.post('/api/chores', {
    title: 'Reward test chore', points: 30, requireApproval: true,
    memberIds: [childProfile.id], recurrence: { freq: 'ONCE', interval: 1, dueTime: '18:00', date: localDate(new Date().toISOString(), 'America/Denver') },
  }));
  const assignment = get<{ id: string }>('SELECT id FROM chore_assignments WHERE chore_id = ? AND profile_id = ?',
    create.chore.id, childProfile.id)!;
  return { server, ...setup, childProfile, child, assignment, chore: create.chore };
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
