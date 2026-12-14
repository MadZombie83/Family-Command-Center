import test from 'node:test';
import assert from 'node:assert/strict';
import { searchWeatherLocations } from '../server/services/weather-location.js';
import { startServer,setupHousehold,client,login } from './helpers.js';

test('weather location lookup uses Nominatim, identifies FCC, caches and handles failures',async(t)=>{
  const previous = process.env.FCC_NOMINATIM_ALLOW_PUBLIC;
  process.env.FCC_NOMINATIM_ALLOW_PUBLIC = '1';
  t.after(() => { if (previous === undefined) delete process.env.FCC_NOMINATIM_ALLOW_PUBLIC; else process.env.FCC_NOMINATIM_ALLOW_PUBLIC = previous; });
  let calls=0;
  const fetcher:typeof fetch=async(input,options)=>{
    calls++;const url=new URL(String(input));
    assert.equal(url.origin,'https://nominatim.openstreetmap.org');assert.equal(url.pathname,'/search');
    assert.equal(url.searchParams.get('q'),'Springfield, VA');assert.equal(url.searchParams.get('limit'),'5');assert.equal(url.searchParams.get('format'),'jsonv2');
    assert.equal(options?.redirect,'error');
    assert.match(new Headers(options?.headers).get('user-agent') ?? '',/^FamilyCommandCenter\//);
    return new Response(JSON.stringify([{place_id:1,display_name:'Springfield, Virginia, United States',lat:'38.789',lon:'-77.187'}]));
  };
  const now=Date.now();
  const [a,b]=await Promise.all([searchWeatherLocations('Springfield, VA',fetcher,now),searchWeatherLocations('Springfield, VA',fetcher,now)]);
  assert.equal(calls,1);assert.deepEqual(a,b);assert.equal(a[0].label,'Springfield, Virginia, United States');assert.equal(a[0].latitude,38.789);
  await searchWeatherLocations(' springfield, va ',fetcher,now+2000);assert.equal(calls,1);
  await assert.rejects(searchWeatherLocations('x',fetcher,now+3000),{status:400});
  assert.deepEqual(await searchWeatherLocations('No matches',async()=>new Response('[]'),now+3000),[]);
  await assert.rejects(searchWeatherLocations('Offline city',async()=>{throw new Error('offline');},now+5000),{status:502});
  await assert.rejects(searchWeatherLocations('Bad coordinates',async()=>new Response(JSON.stringify([{place_id:2,display_name:'Bad',lat:'200',lon:'0'}])),now+7000),{status:502});
  await assert.rejects(searchWeatherLocations('Too fast',fetcher,now+7001),{status:429});
});

test('weather location search requires household management and validates before contacting provider',async t=>{
  const server=await startServer();t.after(()=>server.close());const {admin}=await setupHousehold(server);
  assert.equal((await client(server).get('/api/weather/locations?q=London')).status,401);
  assert.equal((await admin.get('/api/weather/locations?q=x')).status,400);
  const profile=await admin.post('/api/profiles',{displayName:'Child',role:'child',pin:'1234'});assert.equal(profile.status,201);
  const childId=(await admin.json<{profile:{id:string}}>(profile)).profile.id;
  const {client:child}=await login(server,childId,'1234');
  assert.equal((await child.get('/api/weather/locations?q=London')).status,403);
});
