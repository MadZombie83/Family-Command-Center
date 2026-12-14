import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import qrcode from 'qrcode-generator';
import { qrPngDataUrl } from '../server/lib/qr-png.js';
import { startServer, setupHousehold } from './helpers.js';
import { THEMES } from '../shared/themes.js';

function readPng(uri: string) {
  const image = Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64');
  assert.deepEqual([...image.subarray(0,8)],[137,80,78,71,13,10,26,10]);
  let offset=8,width=0;const compressed:Buffer[]=[];
  while(offset<image.length){const length=image.readUInt32BE(offset),kind=image.toString('ascii',offset+4,offset+8),data=image.subarray(offset+8,offset+8+length);if(kind==='IHDR'){width=data.readUInt32BE();assert.equal(data.readUInt32BE(4),width);assert.equal(data[8],8);assert.equal(data[9],0);}if(kind==='IDAT')compressed.push(data);offset+=length+12;}
  return {width,pixels:inflateSync(Buffer.concat(compressed))};
}

test('native pairing PNG retains the complete QR matrix and white quiet zone',()=>{
  const qr=qrcode(0,'M');qr.addData('https://fcc.example.org/device-approve#'+'a'.repeat(43));qr.make();
  const {width,pixels}=readPng(qrPngDataUrl(qr));
  assert.equal(width,qr.getModuleCount()*6+48);
  assert.equal(pixels.length,width*(width+1));
  for(let y=0;y<width;y++)for(let x=0;x<width;x++){
    const expected=x<24||y<24||x>=width-24||y>=width-24?255:qr.isDark(Math.floor((y-24)/6),Math.floor((x-24)/6))?0:255;
    assert.equal(pixels[y*(width+1)+x+1],expected);
  }
});

test('native Roku pairing uses the existing revocable TV grant and shared appearance',async t=>{
  const server=await startServer();t.after(()=>server.close());
  const {admin,body}=await setupHousehold(server);
  const child=(await admin.json<any>(await admin.post('/api/profiles',{displayName:'TV child',role:'child',avatar:'🐢',color:'#22c55e',pin:'5678'}))).profile;
  let token='';
  const call=(path:string,payload?:unknown)=>fetch(server.base+path,{method:payload===undefined?'GET':'POST',headers:{origin:server.base,...(payload===undefined?{}:{'content-type':'application/json'}),...(token?{authorization:'Bearer '+token}:{})},body:payload===undefined?undefined:JSON.stringify(payload),redirect:'manual'});
  const started=await call('/api/device-connect/start',{});assert.equal(started.status,200);
  const pair=await started.json() as any;assert.match(pair.qrPng,/^data:image\/png;base64,/);readPng(pair.qrPng);
  const approval=new URL(pair.approvalUrl).hash.slice(1);
  assert.equal((await call('/api/device-connect/redeem',{token:pair.token})).status,403);
  assert.equal((await admin.post('/api/device-connect/approve',{token:approval},{origin:server.base})).status,200);
  const redeem=await call('/api/device-connect/redeem',{token:pair.token});assert.equal(redeem.status,200);
  token=/fcc_session=([^;]+)/.exec(redeem.headers.get('set-cookie')??'')![1];assert.ok(token);
  assert.equal((await call('/api/tv/lock',{})).status,200);
  assert.equal((await call('/api/tv/display')).status,409);
  assert.equal((await call('/api/tv/profile',{profileId:body.bootstrap.me.id,secret:'wrong'})).status,401);
  assert.equal((await call('/api/tv/profiles')).status,200,'wrong adult PIN does not invalidate device approval');
  assert.equal((await call('/api/tv/profile',{profileId:child.id,secret:'5678'})).status,200);
  const look={theme:{id:'custom',auto:false,darkId:'slate',lightId:'warm',custom:{...THEMES[0].tokens,bg:'#112233',text:'#ffffff',accent:'#eedd88'}},background:{kind:'theme',value:'theme'},tint:0,tintMode:'dark',blur:0,panelOpacity:100,preset:'clear'};
  assert.equal((await admin.patch('/api/settings',{settings:{displayAppearance:look}})).status,200);
  const display=await call('/api/tv/display');assert.equal(display.status,200);assert.match(display.headers.get('cache-control')??'',/no-store/);
  const data=await display.json() as any;assert.equal(data.title,'TV child');assert.equal(data.palette.background,'#112233');assert.equal(data.palette.accent,'#eedd88');
  assert.equal((await call('/api/chores',{title:'TV must not write'})).status,403);
  assert.equal((await call('/api/auth/logout',{})).status,200);
  assert.equal((await call('/api/tv/display')).status,401);
});
