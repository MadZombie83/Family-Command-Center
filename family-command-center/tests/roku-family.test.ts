import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { client, cookieFrom, setupHousehold, startServer } from './helpers.js';

const rokuScene = readFileSync(
  fileURLToPath(new URL('../roku/components/FccScene.brs', import.meta.url)),
  'utf8',
);

test('the Roku family chooser has no PIN and its native display is read-only', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Denver', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const members: { id: string }[] = [];
  for (const [name, color] of [['Roku child one', '#22c55e'], ['Roku child two', '#3b82f6']] as const) {
    members.push((await admin.json<any>(await admin.post('/api/profiles', {
      displayName: name, role: 'child', avatar: '🐢', color,
    }))).profile);
  }
  for (const [index, member] of members.entries()) {
    assert.equal((await admin.post('/api/chores', {
      title: `Roku chore ${index + 1}`, points: 5, memberIds: [member.id],
      recurrence: { freq: 'ONCE', interval: 1, date: today, dueTime: '18:00' },
    })).status, 201);
    assert.equal((await admin.post('/api/events', {
      title: `Roku event ${index + 1}`, date: today, startTime: '17:00', endTime: '18:00',
      participantIds: [member.id],
    })).status, 201);
  }

  // Match the Roku pairing flow: a television session is approved by a phone,
  // then the profile picker locks the previous view before it is shown.
  const anon = client(server);
  const started = await anon.post('/api/device-connect/start', {}, { origin: server.base });
  assert.equal(started.status, 200, await started.clone().text());
  const pair = await anon.json<any>(started);
  assert.equal((await admin.post('/api/device-connect/approve', {
    token: new URL(pair.approvalUrl).hash.slice(1),
  }, { origin: server.base })).status, 200);
  const redeem = await anon.post('/api/device-connect/redeem', { token: pair.token }, { origin: server.base });
  assert.equal(redeem.status, 200, await redeem.clone().text());
  const tv = client(server, cookieFrom(redeem));
  assert.equal((await tv.post('/api/tv/lock', {}, { origin: server.base })).status, 200);
  const chooser = await tv.json<any>(await tv.get('/api/tv/profiles'));
  assert.equal(chooser.family, false, 'the unlocked chooser is not already in family mode');
  assert.deepEqual(
    chooser.profiles.filter((profile: any) => members.some((member: any) => member.id === profile.id))
      .map((profile: any) => profile.id),
    members.map((member: any) => member.id),
  );

  // This is the exact request the Roku family row makes. It sends a null
  // profile and no secret; the server must open the shared overview.
  const family = await tv.post('/api/tv/profile', { profileId: null }, { origin: server.base });
  assert.equal(family.status, 200, await family.clone().text());
  const bootstrap = await tv.json<any>(await tv.get('/api/bootstrap'));
  assert.equal(bootstrap.tvFamilyMode, true);
  assert.equal(bootstrap.tvViewerMode, false);
  assert.equal(bootstrap.tvViewerId, null);
  const familyChooser = await tv.json<any>(await tv.get('/api/tv/profiles'));
  assert.equal(familyChooser.family, true, 'the server marks the shared overview as no-PIN family mode');
  assert.equal(familyChooser.personal, false);

  const display = await tv.get('/api/tv/display');
  assert.equal(display.status, 200, await display.clone().text());
  assert.match(display.headers.get('cache-control') ?? '', /no-store/);
  const data = await display.json() as any;
  assert.equal(data.personal, false);
  const sectionTitles = data.sections.map((section: any) => section.title);
  assert.ok(sectionTitles.includes('Household chores'));
  assert.ok(sectionTitles.includes('Calendar'));
  const itemTitles = data.sections.flatMap((section: any) => section.items).map((item: any) => item.title);
  for (const title of ['Roku chore 1', 'Roku chore 2', 'Roku event 1', 'Roku event 2']) {
    assert.ok(itemTitles.includes(title), `the family display includes ${title}`);
  }
  assert.equal(
    (await tv.post('/api/assignments/anything/status', { status: 'done' }, { origin: server.base })).status,
    403,
    'the family display cannot change a chore',
  );
  assert.equal(
    (await tv.post('/api/chores', { title: 'Roku must not write' }, { origin: server.base })).status,
    403,
    'the family display cannot add household data',
  );

  // Roku is BrightScript, so this verifies the navigation branch that cannot be
  // run by the web browser test. The API behavior above covers the server half.
  const familyStart = rokuScene.indexOf('else if row.action = "family"');
  const familyEnd = rokuScene.indexOf('else if row.action = "exit"');
  assert.ok(familyStart >= 0 && familyEnd > familyStart, 'the Roku scene has a family chooser branch');
  const familyBranch = rokuScene.slice(familyStart, familyEnd);
  assert.match(familyBranch, /chooseProfile\(""\)/);
  assert.doesNotMatch(familyBranch, /openCredentialChoice/);
  assert.match(rokuScene, /rows\.Push\(\{title:"Family overview",action:"family"\}\)/);
  assert.match(rokuScene, /Family overview opens without one/);
});
