import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {readFileSync} from 'node:fs';
import {startServer,setupHousehold,client,restartableServer,login} from './helpers.js';
import {crc32,readSceneZip,writeSceneZip} from '../server/lib/scene-zip.js';
import {sceneImage} from '../server/lib/scene-image.js';
import {SCENE_CONDITIONS,SCENE_PHASES,SCENE_EDITED_MARKER,type ScenePack} from '../shared/scene-packs.js';
import {hasImageMetadata,sanitizeImage} from '../server/lib/image-metadata.js';
import {THEMES} from '../web/src/lib/themes.js';
import {run,get} from '../server/db.js';
import {sceneImageUrl} from '../server/services/scene-packs.js';
function png(width=1280,height=720,metadata=false,unknown=false){
 const chunk=(type:string,data:Buffer)=>{const body=Buffer.concat([Buffer.from(type),data]),size=Buffer.alloc(4),crc=Buffer.alloc(4);size.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(body));return Buffer.concat([size,body,crc]);};
 const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),...(metadata?[chunk('tEXt',Buffer.from('GPS\0private-location'))]:[]),...(unknown?[chunk('prVt',Buffer.from('GPS\0private-location'))]:[]),chunk('IDAT',deflateSync(Buffer.alloc((width*3+1)*height))),chunk('IEND',Buffer.alloc(0))]);
}
async function packDownload(admin:ReturnType<typeof client>,id:string){const response=await admin.get(`/api/scene-packs/${id}/download`);assert.equal(response.status,200,await response.clone().text());return Buffer.from(await response.arrayBuffer());}
test('original pack download, copy, per-scene replacement, activation, export/import and database persistence',async t=>{
 const server=await startServer();t.after(()=>server.close());const {admin}=await setupHousehold(server);
 assert.equal((await client(server).get('/api/scene-packs')).status,401);
 const original=await packDownload(admin,'countryside-v1'),files=readSceneZip(original);
 assert.equal([...files.keys()].filter(n=>n.startsWith('images/')).length,16);assert.ok(files.get('REQUIREMENTS.txt')?.includes(Buffer.from('16 scenes')));assert.ok(files.get('LICENSE.txt')?.includes(Buffer.from('artwork use notice')));
 const response=await admin.post('/api/scene-packs/countryside-v1/copy',{name:'My photos'});assert.equal(response.status,200,await response.clone().text());let pack=await response.json() as ScenePack;
 assert.equal(pack.weatherBackgroundMode,'cloudy-under-animation','a copy keeps the original rain/snow behaviour');
 assert.equal((await admin.patch('/api/scene-packs/countryside-v1',{name:'Changed'})).status,400);
 assert.equal((await admin.put('/api/scene-packs/countryside-v1/images/clear/day',{data:png().toString('base64')})).status,400);
 const photo=png(1280,720,true);const upload=await admin.put(`/api/scene-packs/${pack.id}/images/clear/day`,{data:photo.toString('base64')});assert.equal(upload.status,200,await upload.clone().text());pack=await upload.json() as ScenePack;
 assert.match(sceneImageUrl('rain','dusk',true,pack.id)!,/\/cloudy\/dusk/);
 assert.match(sceneImageUrl('rain','dusk',false,pack.id)!,/\/rain\/dusk/);
 assert.equal(pack.edited,true);assert.ok(!pack.attribution.includes(SCENE_EDITED_MARKER),'stored attribution is not overwritten');assert.ok(!pack.license.includes(SCENE_EDITED_MARKER),'stored permission text is not overwritten');
 const edited=readSceneZip(await packDownload(admin,pack.id)),editedManifest=JSON.parse(edited.get('manifest.json')!.toString());
 assert.equal(editedManifest.attribution,pack.attribution);assert.equal(editedManifest.license,pack.license);assert.equal(editedManifest.weatherBackgroundMode,'cloudy-under-animation');
 assert.ok(edited.get('EDITED-PACK.txt')!.toString().includes(SCENE_EDITED_MARKER));
 const url=pack.scenes.find(p=>p.condition==='clear'&&p.phase==='day')!.url,shown=await admin.get(url);assert.equal(shown.headers.get('content-type'),'image/png');assert.ok(!Buffer.from(await shown.arrayBuffer()).includes(Buffer.from('private-location')));
 const wrong=await admin.put(`/api/scene-packs/${pack.id}/images/clear/day`,{data:png(640,360).toString('base64')});assert.equal(wrong.status,400);
 const look={theme:{id:'slate',auto:false,darkId:'slate',lightId:'warm',custom:THEMES[0]!.tokens},background:{kind:'weather',value:pack.id,fit:'contain',position:'bottom right'},tint:37,tintMode:'dark',blur:3,panelOpacity:91,preset:'custom'};
 const saved=await admin.patch('/api/settings',{settings:{displayAppearance:look}});assert.equal(saved.status,200,await saved.clone().text());
 const weather=await admin.json<{image:string}>(await admin.get('/api/weather'));assert.match(weather.image,new RegExp(`/api/scene-packs/${pack.id}/images/clear/`));
 const exported=await packDownload(admin,pack.id),roundtrip=await admin.post('/api/scene-packs/import',{data:exported.toString('base64')});assert.equal(roundtrip.status,200,await roundtrip.clone().text());const restored=await roundtrip.json() as ScenePack;assert.notEqual(restored.id,pack.id);assert.equal(restored.scenes.length,16);assert.equal(restored.edited,true);assert.equal(restored.license,pack.license);assert.equal(restored.attribution,pack.attribution);
 assert.deepEqual(readSceneZip(exported).get('images/clear/day.png'),sceneImage(photo).bytes);
 const bootstrap=await admin.json<{household:{settings:{displayAppearance:unknown}}}>(await admin.get('/api/bootstrap'));assert.deepEqual(bootstrap.household.settings.displayAppearance,look,'upload/import must not change appearance controls or activate another pack');
 const absent=await admin.patch('/api/settings',{settings:{displayAppearance:{...look,background:{...look.background,value:'missing-pack'}}}});assert.equal(absent.status,400);
 assert.equal((await admin.del('/api/scene-packs/countryside-v1')).status,400);assert.equal((await admin.del(`/api/scene-packs/${restored.id}`)).status,200);
 // BLOBs are part of the database, not transient application assets.
 const stored=get<{bytes:Uint8Array}>('SELECT bytes FROM scene_pack_images WHERE pack_id=? AND condition=? AND phase=?',pack.id,'clear','day');assert.ok(stored&&Buffer.from(stored.bytes).equals(sceneImage(photo).bytes));
});
test('an uploaded pack can be removed while in use; the household returns to the original pack',async t=>{
 const server=await startServer();t.after(()=>server.close());const {admin}=await setupHousehold(server);
 const created=await admin.post('/api/scene-packs/countryside-v1/copy',{name:'Active landscapes'});assert.equal(created.status,200,await created.clone().text());const pack=await created.json() as ScenePack;
 const look={theme:{id:'slate',auto:false,darkId:'slate',lightId:'warm',custom:THEMES[0]!.tokens},background:{kind:'weather',value:pack.id,fit:'contain',position:'bottom right'},tint:37,tintMode:'dark',blur:3,panelOpacity:91,preset:'custom'};
 const saved=await admin.patch('/api/settings',{settings:{displayAppearance:look}});assert.equal(saved.status,200,await saved.clone().text());
 const weatherBefore=await admin.json<{image:string}>(await admin.get('/api/weather'));assert.match(weatherBefore.image,new RegExp(`/api/scene-packs/${pack.id}/images/clear/`));
 const removed=await admin.del(`/api/scene-packs/${pack.id}`);assert.equal(removed.status,200,await removed.clone().text());assert.deepEqual(await removed.json(),{ok:true,backgroundReset:true});
 const bootstrap=await admin.json<{household:{settings:{displayAppearance:typeof look}}}>(await admin.get('/api/bootstrap'));
 const after=bootstrap.household.settings.displayAppearance;
 assert.deepEqual(after,{...look,background:{...look.background,value:'countryside-v1'}},'only the background pack returns to the original, other adjustments stay');
 assert.equal((await admin.json<{packs:ScenePack[]}>(await admin.get('/api/scene-packs'))).packs.length,1);
 assert.equal((await admin.get(pack.scenes[0]!.url)).status,404,'removed pack photos are gone');
 assert.equal(sceneImageUrl('clear','day',true,pack.id),undefined,'a stale device reference falls back to the original scenes');
 const weatherAfter=await admin.json<{image:string}>(await admin.get('/api/weather'));assert.match(weatherAfter.image,/^\/weather\/countryside-v1\/images\/clear\//);
 const staleWeather=await admin.json<{image:string}>(await admin.get(`/api/weather?pack=${pack.id}`));assert.match(staleWeather.image,/^\/weather\/countryside-v1\/images\/clear\//);
 assert.equal((await admin.patch('/api/settings',{settings:{displayAppearance:after}})).status,200,'the reset look saves again without a missing-pack error');
 // Removing a pack that is not in use leaves the household look unchanged.
 const spare=await (await admin.post('/api/scene-packs/countryside-v1/copy',{name:'Shown landscapes'})).json() as ScenePack;
 const other=await (await admin.post('/api/scene-packs/countryside-v1/copy',{name:'Unused landscapes'})).json() as ScenePack;
 const showSpare=await admin.patch('/api/settings',{settings:{displayAppearance:{...after,background:{...after.background,value:spare.id}}}});assert.equal(showSpare.status,200,await showSpare.clone().text());
 const kept=await admin.del(`/api/scene-packs/${other.id}`);assert.equal(kept.status,200,await kept.clone().text());assert.deepEqual(await kept.json(),{ok:true,backgroundReset:false});
 const still=await admin.json<{household:{settings:{displayAppearance:typeof look}}}>(await admin.get('/api/bootstrap'));assert.equal(still.household.settings.displayAppearance.background.value,spare.id);
 const identity=await admin.json<{household:{settings:{displayAppearance:typeof look}}}>(await admin.get('/api/bootstrap'));assert.equal(identity.household.settings.displayAppearance.background.value,spare.id,'removing another pack never changes the household look');
});
test('edited packs keep long metadata and cannot hide the edited notice',async t=>{
 const server=await startServer();t.after(()=>server.close());const {admin}=await setupHousehold(server);
 const created=await admin.post('/api/scene-packs/countryside-v1/copy',{name:'Long metadata'});assert.equal(created.status,200,await created.clone().text());let pack=await created.json() as ScenePack;
 const longAttribution='A'.repeat(2000),longLicense='B'.repeat(16000);
 const patched=await admin.patch(`/api/scene-packs/${pack.id}`,{name:pack.name,attribution:longAttribution,license:longLicense,weatherBackgroundMode:pack.weatherBackgroundMode});assert.equal(patched.status,200,await patched.clone().text());pack=await patched.json() as ScenePack;
 const replaced=await admin.put(`/api/scene-packs/${pack.id}/images/clear/day`,{data:png().toString('base64')});assert.equal(replaced.status,200,await replaced.clone().text());pack=await replaced.json() as ScenePack;
 assert.equal(pack.attribution,longAttribution);assert.equal(pack.license,longLicense);assert.equal(pack.edited,true);
 const exportedZip=await packDownload(admin,pack.id),exported=readSceneZip(exportedZip),manifest=JSON.parse(exported.get('manifest.json')!.toString());
 assert.equal(manifest.attribution,longAttribution);assert.equal(manifest.license,longLicense);assert.ok(exported.get('EDITED-PACK.txt')!.toString().includes(SCENE_EDITED_MARKER));
 const roundtrip=await admin.post('/api/scene-packs/import',{data:exportedZip.toString('base64')});assert.equal(roundtrip.status,200,await roundtrip.clone().text());const restored=await roundtrip.json() as ScenePack;assert.equal(restored.edited,true);assert.equal(restored.attribution,longAttribution);assert.equal(restored.license,longLicense);
 const cleared=await admin.patch(`/api/scene-packs/${pack.id}`,{name:pack.name,attribution:'Household photo',license:'Household permission',weatherBackgroundMode:pack.weatherBackgroundMode});assert.equal(cleared.status,200,await cleared.clone().text());pack=await cleared.json() as ScenePack;assert.equal(pack.edited,true);
 const clearedZip=await packDownload(admin,pack.id),clearedManifest=JSON.parse(readSceneZip(clearedZip).get('manifest.json')!.toString());assert.equal(clearedManifest.attribution,'Household photo');assert.equal(clearedManifest.license,'Household permission');assert.ok(readSceneZip(clearedZip).get('EDITED-PACK.txt')!.toString().includes(SCENE_EDITED_MARKER));
});
test('malformed packs, executable/vector assets, traversal, CRC failures and bombs leave installed packs unchanged',async t=>{
 const server=await startServer();t.after(()=>server.close());const {admin}=await setupHousehold(server);const original=readSceneZip(await packDownload(admin,'countryside-v1'));
 const invalid:Buffer[]=[];
 const missing=new Map(original);missing.delete('images/snow/night.webp');invalid.push(writeSceneZip(missing));
 const svg=new Map(original);svg.set('images/clear/day.webp',Buffer.from('<svg onload="alert(1)"/>'));invalid.push(writeSceneZip(svg));
 const extra=new Map(original);extra.set('run.js',Buffer.from('alert(1)'));invalid.push(writeSceneZip(extra));
 const small=new Map(original);small.set('images/clear/day.webp',png(640,360));invalid.push(writeSceneZip(small));
 const crc=writeSceneZip(original);const central=crc.indexOf(Buffer.from([0x50,0x4b,0x01,0x02]));crc.writeUInt32LE(123,central+16);invalid.push(crc);
 const bomb=writeSceneZip(original);const cd=bomb.indexOf(Buffer.from([0x50,0x4b,0x01,0x02]));bomb.writeUInt32LE(0xffffffff,cd+24);invalid.push(bomb);
 const wrapper=writeSceneZip(new Map([...original].map(([p,b])=>['safe/'+p,b])));for(let p=0;p<wrapper.length-5;p++)if(wrapper.toString('ascii',p,p+5)==='safe/')wrapper.write('../x/',p,'ascii');invalid.push(wrapper);
 for(const bytes of invalid){const res=await admin.post('/api/scene-packs/import',{data:bytes.toString('base64')});assert.equal(res.status,400,await res.clone().text());}
 assert.equal((await admin.json<{packs:ScenePack[]}>(await admin.get('/api/scene-packs'))).packs.length,1);
});
test('children and anonymous clients cannot manage or download packs; edits are household-scoped',async t=>{
 const server=await startServer();t.after(()=>server.close());const {admin}=await setupHousehold(server);
 const created=await admin.post('/api/scene-packs/countryside-v1/copy',{name:'Private household scenes'});const pack=await created.json() as ScenePack;
 const childResponse=await admin.post('/api/profiles',{displayName:'Child',role:'child',color:'#22c55e',avatar:'😀',pin:'1234'});assert.equal(childResponse.status,201,await childResponse.clone().text());const child=((await childResponse.json()) as {profile:{id:string}}).profile;
 const login=await client(server).post('/api/auth/login',{profileId:child.id,secret:'1234'});assert.equal(login.status,200,await login.clone().text());const childClient=client(server,login.headers.get('set-cookie')!.split(';')[0]);
 for(const user of [client(server),childClient]){assert.ok([401,403].includes((await user.post('/api/scene-packs/import',{data:'AAAA'})).status));assert.ok([401,403].includes((await user.get(`/api/scene-packs/${pack.id}/download`)).status));assert.ok([401,403].includes((await user.del(`/api/scene-packs/${pack.id}`)).status));}
 // A pack belonging to another household is never returned, even with its UUID.
 run("INSERT INTO household(id,name,timezone,settings,created_at,rev) SELECT 'other-household',name,timezone,settings,created_at,rev FROM household LIMIT 1");
 run('UPDATE scene_packs SET household_id=? WHERE id=?','other-household',pack.id);
 assert.equal((await admin.get(`/api/scene-packs/${pack.id}/download`)).status,404);
 assert.equal((await admin.get(pack.scenes[0]!.url)).status,404);
 assert.equal((await admin.json<{packs:ScenePack[]}>(await admin.get('/api/scene-packs'))).packs.length,1);
});
test('still-image validation refuses animated/invalid/oversized and portrait images',()=>{
 assert.throws(()=>sceneImage(png(720,1280)),/16:9/);assert.throws(()=>sceneImage(Buffer.alloc(2*1024*1024+1)),/2 MiB/);
 const bad=png();bad[bad.length-1]=bad[bad.length-1]!^1;assert.throws(()=>sceneImage(bad),/checksum/);
 const webp=readFileSync('web/public/weather/countryside-v1/images/clear/day.webp');assert.equal(sceneImage(webp).width,1280);
});
test('scene image sanitizing drops unknown PNG chunks and rejects metadata after a JPEG scan',()=>{
 const unknown=png(1280,720,false,true),clean=sanitizeImage(unknown);assert.ok(!clean.bytes.includes(Buffer.from('private-location')));assert.equal(hasImageMetadata(unknown),true);
 const jpeg=Buffer.from([0xff,0xd8,0xff,0xc0,0x00,0x11,0x08,0x02,0xd0,0x05,0x00,0x03,0x01,0x22,0x00,0x02,0x11,0x01,0x03,0x11,0x01,0xff,0xda,0x00,0x08,0x01,0x01,0x00,0x00,0x3f,0x00,0x00,0xff,0xe1,0x00,0x04,0x41,0x42,0xff,0xd9]);
 assert.equal(hasImageMetadata(jpeg),true);assert.throws(()=>sanitizeImage(jpeg),/metadata after/);
});

test('TV viewers can read the landscape photos, but cannot manage scene packs',async t=>{
 const server=await startServer();t.after(()=>server.close());const {admin,body}=await setupHousehold(server);
 const copied=await admin.post('/api/scene-packs/countryside-v1/copy',{name:'TV landscape'});assert.equal(copied.status,200,await copied.clone().text());const pack=await copied.json() as ScenePack;
 const tv=(await login(server,body.bootstrap.me.id,'1234','tv')).client;
 assert.equal((await tv.post('/api/tv/lock',{}, {origin:server.base})).status,200);
 assert.equal((await tv.post('/api/tv/profile',{profileId:body.bootstrap.me.id,secret:'1234'},{origin:server.base})).status,200);
 assert.equal((await tv.json<{tvViewerMode:boolean}>(await tv.get('/api/bootstrap'))).tvViewerMode,true);
 const photo=await tv.get(pack.scenes[0]!.url);assert.equal(photo.status,200,await photo.clone().text());assert.match(photo.headers.get('cache-control')??'',/no-store/);
 for(const response of [await tv.get(`/api/scene-packs/${pack.id}/download`),await tv.post(`/api/scene-packs/${pack.id}/copy`,{name:'No'}),await tv.put(`/api/scene-packs/${pack.id}/images/clear/day`,{data:png().toString('base64')}),await tv.del(`/api/scene-packs/${pack.id}`)])assert.equal(response.status,403);
});

test('uploaded packs survive a server restart and the pack-count quota is enforced',async t=>{
 const servers=await restartableServer(t,'fcc-scene-restart-');const {admin,cookie}=await setupHousehold(servers.first);
 const response=await admin.post('/api/scene-packs/countryside-v1/copy',{name:'Keep across restart'});assert.equal(response.status,200);const pack=await response.json() as ScenePack;
 const second=await servers.restart(),again=client(second,cookie);
 const saved=await again.json<{packs:ScenePack[]}>(await again.get('/api/scene-packs'));assert.ok(saved.packs.some(p=>p.id===pack.id));assert.equal((await again.get(pack.scenes[0]!.url)).status,200);
 for(let i=1;i<10;i++){const r=await again.post('/api/scene-packs/countryside-v1/copy',{name:'Pack '+i});assert.equal(r.status,200,await r.clone().text());}
 assert.equal((await again.post('/api/scene-packs/countryside-v1/copy',{name:'Too many'})).status,400);
 assert.equal((await again.json<{packs:ScenePack[]}>(await again.get('/api/scene-packs'))).packs.length,11,'ten uploaded packs plus protected original');
});
