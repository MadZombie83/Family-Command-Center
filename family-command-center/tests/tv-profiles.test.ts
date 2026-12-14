import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupHousehold, client, login } from './helpers.js';
import { get, run } from '../server/db.js';
import { tokenHash } from '../server/auth/session.js';
import { localDate, nowIso } from '../server/lib/time.js';

test('paired TV viewer selection isolates personal data and never promotes a child or replaces the device grant', async (t) => {
  const server = await startServer(); t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const make = async (name:string) => (await admin.json<any>(await admin.post('/api/profiles',{displayName:name,role:'child',avatar:'🐢',color:'#22c55e',pin:'5678'}))).profile;
  const child = await make('First child'), sibling = await make('Second child');
  const tv = (await login(server,body.bootstrap.me.id,'1234','tv')).client;
  const otherTv = (await login(server,body.bootstrap.me.id,'1234','tv')).client;
  assert.equal((await client(server).get('/api/tv/profiles')).status,401);
  assert.equal((await admin.get('/api/tv/profiles')).status,403);
  assert.equal((await admin.get('/api/tv/display')).status,403);
  assert.equal((await client(server).get('/api/tv/display')).status,401);
  const metadata = await tv.json<any>(await tv.get('/api/tv/profiles'));
  assert.equal(metadata.profiles.length,3);assert.equal(metadata.profiles.find((p:any)=>p.id===body.bootstrap.me.id).needsSecret,true);
  assert.equal(JSON.stringify(metadata).includes('email'),false);
  assert.equal((await tv.post('/api/tv/profile',{profileId:child.id},{origin:'https://foreign.example'})).status,403);
  assert.equal((await tv.post('/api/tv/lock',{}, {origin:server.base})).status,200);
  assert.equal((await tv.get('/api/dashboard')).status,403);
  assert.equal((await tv.get('/api/tv/me')).status,409);
  assert.equal((await tv.get('/api/tv/display')).status,409);
  const choose = (profileId:string|null,secret?:string) => tv.post('/api/tv/profile',{profileId,...(secret?{secret}:{})},{origin:server.base});
  const today=localDate(nowIso(),'America/Denver');
  const chore = await admin.post('/api/chores',{title:'Only first child chore',points:5,recurrence:{freq:'ONCE',interval:1,date:today,dueTime:'18:00'},memberIds:[child.id],requireApproval:true});
  const event = await admin.post('/api/events',{title:'Private sibling appointment',date:today,startTime:'18:00',endTime:'19:00',participantIds:[sibling.id],allDay:false});
  assert.equal(chore.status,201,await chore.clone().text());
  assert.equal(event.status,201,await event.clone().text());
  assert.equal((await choose(child.id,'5678')).status,200);
  const selected = await tv.json<any>(await tv.get('/api/bootstrap'));
  assert.equal(selected.me.id,child.id);assert.equal(selected.tvViewerMode,true);assert.equal(selected.readOnly,true);assert.equal(selected.financesLocked,true);
  assert.equal((await otherTv.json<any>(await otherTv.get('/api/bootstrap'))).tvViewerMode,false);
  assert.equal(selected.profiles.length,1);assert.equal(selected.permissions.view_finances,false);
  for (const id of ['school','work']) {
    run('INSERT INTO calendar_feeds(id,name,url,created_at,updated_at) VALUES(?,?,?,?,?)',id,id,'https://example.org/'+id+'.ics',nowIso(),nowIso());
    run('INSERT INTO calendar_feed_events(feed_id,uid,title,starts_at,ends_at,imported_at) VALUES(?,?,?,?,?,?)',id,id+'-event',id+' imported event',today+'T18:00:00Z',today+'T19:00:00Z',nowIso());
  }
  assert.equal((await admin.patch('/api/profiles/'+child.id,{tvCalendarSources:['feed:school']})).status,200);
  assert.equal((await admin.patch('/api/profiles/'+child.id,{tvCalendarSources:['feed:unknown']})).status,400);
  const personal = await tv.json<any>(await tv.get('/api/tv/me?viewer='+sibling.id));
  assert.equal(personal.chores.length,1);assert.equal(personal.chores[0].choreTitle,'Only first child chore');
  assert.ok(personal.events.some((event:any)=>event.title==='school imported event'));
  assert.equal(personal.events.some((event:any)=>event.title==='work imported event'),false);
  assert.ok(personal.chores.every((a:any)=>a.profileId===child.id));assert.equal(personal.events.some((e:any)=>e.title==='Private sibling appointment'),false);
  const nativeResponse = await tv.get('/api/tv/display?profileId='+sibling.id);
  assert.equal(nativeResponse.status,200);
  assert.match(nativeResponse.headers.get('cache-control') ?? '', /no-store/);
  const native = await tv.json<any>(nativeResponse);
  assert.equal(native.title,child.displayName);
  assert.match(JSON.stringify(native),/Only first child chore/);
  assert.doesNotMatch(JSON.stringify(native),/Private sibling appointment|work imported event|pin_hash|password_hash|token_hash/);
  assert.equal(native.personal,true);
  // A viewer's own kiosk pages read the same day, and the household feed behind
  // them; anything else stays blocked for a TV viewer.
  assert.equal((await tv.get('/api/kiosk/studio')).status,200);
  // The Cookbook page shows recipes, so a TV viewer may read them. The list and
  // one recipe open; a write stays blocked.
  const cake = await admin.json<any>(await admin.post('/api/recipes', {
    title: 'Cookbook cake', description: '', servings: '8', prepMinutes: null, cookMinutes: 40,
    ingredients: [{ name: 'flour', quantity: '200', unit: 'g' }], instructions: ['Bake it.'],
    category: 'Dessert', dietaryLabels: [], sourceUrl: '', sourceAttribution: '', photo: null,
    notes: '', favorite: false,
  }));
  const recipes = await tv.json<any>(await tv.get('/api/recipes'));
  assert.equal(recipes.recipes.some((item: any) => item.id === cake.recipe.id), true, 'the TV viewer sees the cookbook list');
  assert.equal((await tv.get('/api/recipes/' + cake.recipe.id)).status, 200, 'a TV viewer opens one recipe');
  assert.equal((await tv.post('/api/recipes', { title: 'From the TV', ingredients: [{ name: 'x' }], instructions: ['y'] })).status, 403, 'a TV viewer still cannot write');
  const kioskDay = await tv.json<any>(await tv.get('/api/kiosk/me'));
  assert.equal(kioskDay.chores.length,1);assert.ok(kioskDay.chores.every((c:any)=>c.profileId===child.id));
  assert.equal(kioskDay.events.some((e:any)=>e.title==='Private sibling appointment'),false);
  assert.equal((await tv.patch('/api/kiosk/pages',{navigation:'hybrid',idlePauseSeconds:45,homePageId:'my-day',pages:[]})).status,403);
  for(const route of ['/api/dashboard','/api/bills','/api/profiles','/api/events?profileId='+sibling.id,'/api/rewards']) assert.equal((await tv.get(route)).status,403,route);
  assert.equal((await tv.post('/api/auth/tv-unlock',{secret:'1234'})).status,403);
  assert.equal((await choose(body.bootstrap.me.id)).status,401);
  assert.equal((await choose(body.bootstrap.me.id,'9999')).status,401);
  assert.equal((await tv.json<any>(await tv.get('/api/bootstrap'))).me.id,child.id);
  assert.equal((await choose(sibling.id,'5678')).status,200);
  assert.equal((await tv.json<any>(await tv.get('/api/bootstrap'))).me.id,sibling.id);
  // The family overview stays read-only even when the household turns its
  // general TV editing lock off.
  assert.equal((await admin.patch('/api/settings',{settings:{tvReadOnly:false}})).status,200);
  assert.equal((await choose(null)).status,200);
  const family = await tv.json<any>(await tv.get('/api/bootstrap'));
  assert.equal(family.tvViewerMode,false);
  assert.equal(family.tvFamilyMode,true);
  assert.equal(family.tvViewerId,null);
  assert.equal(family.readOnly,true);
  assert.equal((await tv.get('/api/kiosk/studio')).status,200);
  assert.equal((await tv.get('/api/kiosk/me')).status,409,'the shared TV has nobody signed in');
  const nativeFamily = await tv.json<any>(await tv.get('/api/tv/display'));
  assert.equal(nativeFamily.personal,false,'the native TV display keeps the family view');
  assert.equal(nativeFamily.sections.some((section: any) => section.title === 'Household chores'),true);
  assert.equal(nativeFamily.sections.some((section: any) => section.title === 'Calendar'),true);
  assert.equal((await tv.post('/api/assignments/anything/status',{status:'done'})).status,403,'the family overview cannot change chores');
  assert.equal((await choose(child.id,'5678')).status,200);
  await admin.patch('/api/profiles/'+child.id,{active:false});
  assert.equal((await tv.get('/api/tv/me')).status,409);
  assert.equal((await tv.get('/api/tv/display')).status,409);
  assert.equal((await tv.get('/api/tv/profiles')).status,200);
  assert.equal((await choose(sibling.id,'5678')).status,200);
  const token=decodeURIComponent(tv.cookie.split('=')[1]);
  const record=get<{profile_id:string;tv_viewer_id:string}>('SELECT profile_id,tv_viewer_id FROM sessions WHERE token_hash=?',tokenHash(token))!;
  assert.equal(record.profile_id,body.bootstrap.me.id);assert.equal(record.tv_viewer_id,sibling.id);
  run('DELETE FROM sessions WHERE token_hash=?',tokenHash(token));
  assert.equal((await tv.get('/api/tv/me')).status,401);assert.equal((await tv.get('/api/tv/profiles')).status,401);
  assert.equal((await tv.get('/api/tv/display')).status,401);
});

test('older children may protect their TV profile with a password, while younger children stay one-tap', async (t) => {
  const server = await startServer(); t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const make = async (name: string, extra: Record<string, unknown>) =>
    (await admin.json<any>(await admin.post('/api/profiles', {
      displayName: name, role: 'child', avatar: '🐢', color: '#22c55e', ...extra,
    }))).profile;
  const older = await make('Older child', { password: 'older-child-password' });
  const younger = await make('Younger child', {});
  const tv = (await login(server, body.bootstrap.me.id, '1234', 'tv')).client;
  assert.equal((await tv.post('/api/tv/lock', {}, { origin: server.base })).status, 200);
  const choose = (profileId: string, secret?: string) => tv.post('/api/tv/profile', {
    profileId, ...(secret ? { secret } : {}),
  }, { origin: server.base });

  const opened = await choose(younger.id);
  assert.equal(opened.status, 200, await opened.clone().text());
  assert.equal((await tv.post('/api/tv/lock', {}, { origin: server.base })).status, 200);
  assert.equal((await choose(older.id)).status, 401, 'a child password is required when set');
  assert.equal((await choose(older.id, 'not-the-password')).status, 401);
  assert.equal((await choose(older.id, 'older-child-password')).status, 200);
  const bootstrap = await tv.json<any>(await tv.get('/api/bootstrap'));
  assert.equal(bootstrap.tvViewerMode, true);
  assert.equal(bootstrap.me.id, older.id);
});
