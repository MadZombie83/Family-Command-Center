import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupHousehold, restartableServer, client, login } from './helpers.js';
import { get, run } from '../server/db.js';
import { currentWeather, weatherDiagnostics } from '../server/services/weather.js';
import { resetWeatherProviderState, isNordic, isUnitedStates, openMeteoConfigured, weatherUserAgent } from '../server/services/weather-providers.js';
import { DEFAULT_WEATHER, type WeatherSettings } from '../shared/display-visuals.js';

const enabled = (patch: Partial<WeatherSettings>): WeatherSettings => ({ ...DEFAULT_WEATHER, enabled: true, ...patch });

function nwsResponse(now: number) {
  return new Response(JSON.stringify({properties:{periods:[
    {name:'Today',startTime:new Date(now).toISOString(),isDaytime:true,temperature:72,temperatureUnit:'F',windSpeed:'10 mph',shortForecast:'Rain Showers'},
    {name:'Tonight',startTime:new Date(now+6*3600000).toISOString(),isDaytime:false,temperature:60,temperatureUnit:'F',windSpeed:'5 mph',shortForecast:'Cloudy'},
    {name:'Monday',startTime:new Date(now+24*3600000).toISOString(),isDaytime:true,temperature:75,temperatureUnit:'F',windSpeed:'5 mph',shortForecast:'Sunny'},
  ]}}),{headers:{expires:new Date(now+30*60000).toUTCString()}});
}

function metResponse(now: number) {
  return new Response(JSON.stringify({properties:{timeseries:[
    {time:new Date(now).toISOString(),data:{instant:{details:{air_temperature:20,wind_speed:5}},next_1_hours:{summary:{symbol_code:'rain_day'},details:{precipitation_amount:2.4}}}},
    {time:new Date(now+6*3600000).toISOString(),data:{instant:{details:{air_temperature:16,wind_speed:4}},next_6_hours:{summary:{symbol_code:'cloudy'}}}},
    {time:new Date(now+24*3600000).toISOString(),data:{instant:{details:{air_temperature:22,wind_speed:3}},next_6_hours:{summary:{symbol_code:'clearsky_day'}}}},
  ]}}),{headers:{}});
}

test('automatic US weather uses NWS, maps the forecast and caches one shared request', async (t) => {
  resetWeatherProviderState();
  const server=await startServer();t.after(()=>server.close());
  const now=Date.parse('2026-06-21T16:00:00Z');
  const calls:string[]=[];
  let fail=false;
  const fetcher=(async(input:Parameters<typeof fetch>[0],init?:RequestInit)=>{
    const url=String(input);calls.push(url);
    const userAgent=new Headers(init?.headers).get('user-agent') ?? '';
    assert.match(userAgent,/^FamilyCommandCenter\//);assert.match(userAgent,/ \(.+\)$/,'identifies a contact');
    assert.ok(!url.includes('Household')&&!url.includes('profile'));
    if(url.includes('/points/'))return new Response(JSON.stringify({properties:{forecast:'https://api.weather.gov/gridpoints/LWX/97,71/forecast'}}),{headers:{'content-type':'application/geo+json'}});
    if(fail)return new Response('down',{status:503});
    return nwsResponse(now);
  }) as typeof fetch;
  const settings=enabled({latitude:38.9,longitude:-77.04});
  const [a,b]=await Promise.all([currentWeather(settings,'America/New_York',fetcher,now),currentWeather(settings,'America/New_York',fetcher,now)]);
  assert.equal(calls.length,2,'one point lookup and one grid forecast');
  assert.equal(a.provider,'nws');assert.equal(a.fallback,false);assert.equal(a.temperature,72);assert.equal(a.condition,'rain');assert.equal(a.isDay,true);
  assert.equal(a.windSpeed,16.09344);assert.equal(a.forecast[0].low,60);assert.equal(a.forecast[0].high,72);
  assert.match(a.attribution,/National Weather Service/);assert.match(a.attributionUrl,/weather\.gov/);
  assert.match(a.attribution,/Conditions grouped and values rounded by FCC/);
  assert.deepEqual(b.forecast,a.forecast);
  const cache=get<{expires_at:number;refresh_at:number}>('SELECT expires_at,refresh_at FROM display_weather_cache LIMIT 1');
  assert.ok(cache);assert.ok(cache.refresh_at>=cache.expires_at&&cache.refresh_at<=cache.expires_at+10*60000,'refresh is randomly delayed after expiry');
  await currentWeather(settings,'America/New_York',fetcher,now+5*60000);assert.equal(calls.length,2,'fresh cache is shared by every screen');
  fail=true;
  const stale=await currentWeather(settings,'America/New_York',fetcher,now+40*60000);
  assert.equal(stale.available,true);assert.equal(stale.stale,true);assert.equal(stale.condition,'rain');
  const expired=await currentWeather(settings,'America/New_York',fetcher,now+2*86400000);
  assert.equal(expired.available,false);assert.equal(expired.condition,'clear');
});

test('NWS current conditions come from the hourly feed, not the daily high/low', async (t) => {
  resetWeatherProviderState();
  const server=await startServer();t.after(()=>server.close());
  const now=Date.parse('2026-06-21T16:00:00Z');
  const calls:string[]=[];
  const fetcher=(async(input:Parameters<typeof fetch>[0])=>{
    const url=String(input);calls.push(url);
    if(url.includes('/points/'))return new Response(JSON.stringify({properties:{forecast:'https://api.weather.gov/gridpoints/LWX/97,71/forecast',forecastHourly:'https://api.weather.gov/gridpoints/LWX/97,71/forecast/hourly'}}));
    if(url.endsWith('/hourly'))return new Response(JSON.stringify({properties:{periods:[
      {name:'This Hour',startTime:new Date(now).toISOString(),isDaytime:true,temperature:65,temperatureUnit:'F',windSpeed:'3 mph',shortForecast:'Sunny'},
    ]}}),{headers:{expires:new Date(now+30*60000).toUTCString()}});
    return nwsResponse(now);
  }) as typeof fetch;
  const reading=await currentWeather(enabled({latitude:38.9,longitude:-77.04}),'America/New_York',fetcher,now);
  assert.equal(calls.length,2,'points and one hourly forecast request');
  assert.equal(reading.temperature,65);assert.equal(reading.condition,'clear');assert.equal(reading.windSpeed,3*1.609344);
  assert.equal(reading.forecast[0].high,65,'the high comes from the hourly periods, not the daily 72° high');
});

test('automatic international weather uses MET Norway and enforces its cache minimums', async (t) => {
  resetWeatherProviderState();
  const server=await startServer();t.after(()=>server.close());
  const now=Date.parse('2026-06-21T16:00:00Z');
  let calls=0;let requested='';
  const fetcher=(async(input:Parameters<typeof fetch>[0],init?:RequestInit)=>{
    calls++;const url=new URL(String(input));requested=url.toString();
    assert.equal(url.origin,'https://api.met.no');assert.equal(url.pathname,'/weatherapi/locationforecast/2.0/compact');
    assert.equal(url.searchParams.get('lat'),'48.8566');assert.equal(url.searchParams.get('lon'),'2.3522');
    const userAgent=new Headers(init?.headers).get('user-agent') ?? '';
    assert.match(userAgent,/^FamilyCommandCenter\//);assert.match(userAgent,/ \(.+\)$/,'identifies a contact');
    return metResponse(now);
  }) as typeof fetch;
  const settings=enabled({provider:'auto',latitude:48.8566,longitude:2.3522,units:'fahrenheit'});
  const reading=await currentWeather(settings,'Europe/Paris',fetcher,now);
  assert.equal(reading.provider,'metno');assert.equal(reading.temperature,68);assert.equal(reading.condition,'rain');
  assert.equal(reading.windSpeed,18);assert.equal(reading.precipitation,2.4);assert.equal(reading.isDay,true);
  assert.ok(Date.parse(reading.expiresAt!)>=now+3*3600000,'Paris keeps MET data for at least three hours');
  await currentWeather(settings,'Europe/Paris',fetcher,now+60*60000);assert.equal(calls,1);
  assert.ok(requested.includes('lat=48.8566'));
  assert.equal(isNordic(59.9,10.7),true);assert.equal(isNordic(48.8566,2.3522),false);
});

test('MET conditional refresh uses If-Modified-Since and keeps the reading', async (t) => {
  resetWeatherProviderState();
  const server=await startServer();t.after(()=>server.close());
  const now=Date.parse('2026-06-21T16:00:00Z');
  const lastModified=new Date(now-3600000).toUTCString();
  let calls=0;let conditional='';
  const fetcher=(async(_input:Parameters<typeof fetch>[0],init?:RequestInit)=>{
    calls++;conditional=new Headers(init?.headers).get('if-modified-since') ?? '';
    if(calls===1)return new Response(await metResponse(now).text(),{status:200,headers:{'last-modified':lastModified,expires:new Date(now+3*3600000).toUTCString()}});
    return new Response(null,{status:304,headers:{expires:new Date(now+7*3600000).toUTCString()}});
  }) as typeof fetch;
  const settings=enabled({provider:'metno',latitude:48.8566,longitude:2.3522});
  const first=await currentWeather(settings,'Europe/Paris',fetcher,now);
  assert.equal(first.available,true);assert.equal(calls,1);
  const reading=await currentWeather(settings,'Europe/Paris',fetcher,now+4*3600000);
  assert.equal(calls,2);assert.equal(conditional,lastModified);
  assert.equal(reading.available,true);assert.equal(reading.stale,false);assert.equal(reading.provider,'metno');
});

test('MET fallback at a US location keeps the three-hour minimum and waits for a later Expires', async (t) => {
  resetWeatherProviderState();
  const server = await startServer(); t.after(() => server.close());
  const now = Date.parse('2026-06-21T16:00:00Z');
  const expires = now + 6 * 3600_000;
  let metCalls = 0;
  const fetcher = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('api.weather.gov')) return new Response('down', { status: 503 });
    if (url.includes('api.met.no')) {
      metCalls += 1;
      return new Response(await metResponse(now).text(), {
        status: 200,
        headers: { expires: new Date(expires).toUTCString() },
      });
    }
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;
  const settings = enabled({ provider: 'auto', latitude: 38.9, longitude: -77.04 });
  const first = await currentWeather(settings, 'America/New_York', fetcher, now);
  assert.equal(first.provider, 'metno'); assert.equal(first.fallback, true); assert.equal(metCalls, 1);
  assert.ok(Date.parse(first.expiresAt!) >= expires, 'a later Expires time is kept');
  const cache = get<{ expires_at: number; refresh_at: number }>('SELECT expires_at,refresh_at FROM display_weather_cache LIMIT 1')!;
  assert.ok(cache.expires_at >= expires);
  assert.ok(cache.refresh_at >= expires, 'the refresh waits for the later Expires time');
  await currentWeather(settings, 'America/New_York', fetcher, now + 2 * 3600_000);
  assert.equal(metCalls, 1, 'a US fallback is not fetched again inside three hours');
  await currentWeather(settings, 'America/New_York', fetcher, now + 5 * 3600_000);
  assert.equal(metCalls, 1, 'a later Expires time stretches the wait beyond three hours');
  await currentWeather(settings, 'America/New_York', fetcher, expires + 11 * 60_000);
  assert.equal(metCalls, 2, 'after the later expiry and jitter a refresh can run');
});

test('MET enforces the 30-minute Nordic minimum', async (t) => {
  resetWeatherProviderState();
  const server = await startServer(); t.after(() => server.close());
  const now = Date.parse('2026-06-21T16:00:00Z');
  let metCalls = 0;
  const fetcher = (async () => {
    metCalls += 1;
    return new Response(await metResponse(now).text(), {
      status: 200,
      headers: { expires: new Date(now + 5 * 60_000).toUTCString() },
    });
  }) as typeof fetch;
  const settings = enabled({ provider: 'metno', latitude: 59.3293, longitude: 18.0686, units: 'celsius' });
  const first = await currentWeather(settings, 'Europe/Stockholm', fetcher, now);
  assert.equal(first.provider, 'metno');
  assert.ok(Date.parse(first.expiresAt!) >= now + 30 * 60_000, 'an earlier Expires time cannot shorten the Nordic minimum');
  await currentWeather(settings, 'Europe/Stockholm', fetcher, now + 20 * 60_000);
  assert.equal(metCalls, 1, 'a Nordic location is not fetched again inside 30 minutes');
  await currentWeather(settings, 'Europe/Stockholm', fetcher, now + 36 * 60_000);
  assert.equal(metCalls, 2, 'the Nordic minimum opens after 30 minutes plus jitter');
});

test('a broken MET response keeps the last good forecast and its original timestamp', async (t) => {
  resetWeatherProviderState();
  const server = await startServer(); t.after(() => server.close());
  const now = Date.parse('2026-06-21T16:00:00Z');
  const lastModified = new Date(now - 3600_000).toUTCString();
  let metCalls = 0;
  const fetcher = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('api.weather.gov')) return new Response('down', { status: 503 });
    if (url.includes('api.met.no')) {
      metCalls += 1;
      if (metCalls === 1) {
        return new Response(await metResponse(now).text(), {
          status: 200,
          headers: { 'last-modified': lastModified, expires: new Date(now + 3 * 3600_000).toUTCString() },
        });
      }
      return new Response('{not json', {
        status: 200,
        headers: { expires: new Date(now + 10 * 3600_000).toUTCString() },
      });
    }
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;
  const settings = enabled({ provider: 'auto', latitude: 38.9, longitude: -77.04 });
  const first = await currentWeather(settings, 'America/New_York', fetcher, now);
  assert.equal(first.provider, 'metno'); assert.equal(first.temperature, 68);
  assert.equal(first.updatedAt, new Date(now).toISOString());
  const brokenAt = now + 3 * 3600_000 + 11 * 60_000;
  const broken = await currentWeather(settings, 'America/New_York', fetcher, brokenAt);
  assert.equal(metCalls, 2, 'the refresh reached MET after NWS failed');
  assert.equal(broken.available, true); assert.equal(broken.temperature, first.temperature);
  assert.equal(broken.condition, first.condition);
  assert.equal(broken.updatedAt, new Date(now).toISOString(), 'the original timestamp is kept');
  assert.equal(broken.stale, true, 'the old reading is marked stale');
  const row = get<{ updated_at: number; attempt_at: number; last_modified: string | null; refresh_at: number }>(
    'SELECT updated_at,attempt_at,last_modified,refresh_at FROM display_weather_cache LIMIT 1',
  )!;
  assert.equal(row.updated_at, now);
  assert.equal(row.attempt_at, brokenAt);
  assert.equal(row.last_modified, lastModified, 'the old conditional validator stays intact');
  assert.ok(row.refresh_at >= now + 10 * 3600_000, 'a later Expires on the broken reply is respected');
  const retryAt = brokenAt + 20 * 60_000;
  const waiting = await currentWeather(settings, 'America/New_York', fetcher, retryAt);
  assert.equal(metCalls, 2, 'MET is not asked again before its three-hour location window');
  assert.equal(waiting.available, true);
  assert.equal(waiting.updatedAt, new Date(now).toISOString());
});

test('changing units or provider preference reuses a valid MET forecast for the same location', async (t) => {
  resetWeatherProviderState();
  const server = await startServer(); t.after(() => server.close());
  const now = Date.parse('2026-06-21T16:00:00Z');
  let metCalls = 0;
  const fetcher = (async () => {
    metCalls += 1;
    return new Response(await metResponse(now).text(), {
      status: 200,
      headers: { expires: new Date(now + 3 * 3600_000).toUTCString() },
    });
  }) as typeof fetch;
  const fahrenheit = enabled({ provider: 'metno', latitude: 59.3293, longitude: 18.0686, units: 'fahrenheit' });
  const first = await currentWeather(fahrenheit, 'Europe/Stockholm', fetcher, now);
  assert.equal(first.provider, 'metno'); assert.equal(first.temperature, 68); assert.equal(metCalls, 1);
  const celsius = { ...fahrenheit, units: 'celsius' as const };
  const info = weatherDiagnostics(celsius, 'Europe/Stockholm', now + 3600_000);
  assert.equal(info.available, true);
  assert.equal(info.activeProvider, 'metno');
  assert.equal(info.lastSuccessfulUpdate, new Date(now).toISOString());
  const converted = await currentWeather(celsius, 'Europe/Stockholm', fetcher, now + 3600_000);
  assert.equal(metCalls, 1, 'changing units inside the gate reuses the location forecast');
  assert.equal(converted.available, true);
  assert.ok(Math.abs(converted.temperature! - 20) < 1e-9, 'the temperature is converted to Celsius');
  assert.ok(Math.abs(converted.forecast[0].high - (first.forecast[0].high - 32) * 5 / 9) < 1e-9);
  assert.equal(converted.updatedAt, first.updatedAt);
  const automatic = { ...celsius, provider: 'auto' as const };
  const auto = await currentWeather(automatic, 'Europe/Stockholm', fetcher, now + 3600_000);
  assert.equal(metCalls, 1, 'changing provider preference reuses the location forecast');
  assert.equal(auto.available, true); assert.equal(auto.provider, 'metno');
});

test('changing the household timezone regroups the cached forecast without another MET request', async (t) => {
  resetWeatherProviderState();
  const server = await startServer(); t.after(() => server.close());
  const now = Date.parse('2026-06-21T16:00:00Z');
  let metCalls = 0;
  const fetcher = (async () => {
    metCalls += 1;
    return new Response(await metResponse(now).text(), {
      status: 200,
      headers: { expires: new Date(now + 3 * 3600_000).toUTCString() },
    });
  }) as typeof fetch;
  const settings = enabled({ provider: 'metno', latitude: 59.3293, longitude: 18.0686, units: 'celsius' });
  const stockholm = await currentWeather(settings, 'Europe/Stockholm', fetcher, now);
  assert.equal(stockholm.provider, 'metno'); assert.equal(stockholm.temperature, 20); assert.equal(metCalls, 1);
  assert.deepEqual(stockholm.forecast, [
    { date: '2026-06-21', low: 20, high: 20, code: 61 },
    { date: '2026-06-22', low: 16, high: 22, code: 3 },
  ]);
  const info = weatherDiagnostics(settings, 'America/New_York', now + 3600_000);
  assert.equal(info.available, true); assert.equal(info.activeProvider, 'metno');
  const newYork = await currentWeather(settings, 'America/New_York', fetcher, now + 3600_000);
  assert.equal(metCalls, 1, 'a timezone change reuses the same location cache row');
  assert.equal(newYork.available, true); assert.equal(newYork.updatedAt, stockholm.updatedAt);
  assert.deepEqual(newYork.forecast, [
    { date: '2026-06-21', low: 16, high: 20, code: 61 },
    { date: '2026-06-22', low: 22, high: 22, code: 0 },
  ]);
});

test('concurrent settings for one location share one MET request and forecast', async (t) => {
  resetWeatherProviderState();
  const server = await startServer(); t.after(() => server.close());
  const now = Date.parse('2026-06-21T16:00:00Z');
  let metCalls = 0;
  let release!: () => void;
  const metGate = new Promise<void>((resolve) => { release = resolve; });
  const fetcher = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('api.weather.gov')) return new Response('down', { status: 503 });
    if (url.includes('api.met.no')) {
      metCalls += 1;
      if (metCalls === 1) await metGate;
      return new Response(await metResponse(now).text(), {
        status: 200,
        headers: { expires: new Date(now + 3 * 3600_000).toUTCString() },
      });
    }
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;
  const fahrenheit = enabled({ provider: 'auto', latitude: 38.9, longitude: -77.04, units: 'fahrenheit' });
  const celsius = { ...fahrenheit, units: 'celsius' as const };
  const pendingF = currentWeather(fahrenheit, 'America/New_York', fetcher, now);
  const pendingC = currentWeather(celsius, 'America/New_York', fetcher, now);
  for (let index = 0; index < 50 && metCalls === 0; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(metCalls, 1, 'one request is in flight for the shared location');
  release();
  const [f, c] = await Promise.all([pendingF, pendingC]);
  assert.equal(metCalls, 1, 'the second setting waits for the shared request instead of calling MET');
  assert.equal(f.available, true); assert.equal(c.available, true);
  assert.ok(Math.abs(f.temperature! - 68) < 1e-9);
  assert.ok(Math.abs(c.temperature! - 20) < 1e-9);
  assert.equal(c.provider, 'metno'); assert.equal(c.fallback, true);
  assert.equal(f.updatedAt, c.updatedAt);
});

test('phone reload, TV reload and FCC restart reuse a valid cached forecast', async (t) => {
  resetWeatherProviderState();
  const servers = await restartableServer(t, 'fcc-weather-cache-');
  const { admin, cookie, body } = await setupHousehold(servers.first);
  const now = Date.now();
  let metCalls = 0;
  let nwsCalls = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw);
    if (url.hostname === 'api.weather.gov') {
      nwsCalls += 1;
      return new Response('down', { status: 503 });
    }
    if (url.hostname === 'api.met.no') {
      metCalls += 1;
      return new Response(await metResponse(now).text(), {
        status: 200,
        headers: {
          'last-modified': new Date(now - 3600_000).toUTCString(),
          expires: new Date(now + 6 * 3600_000).toUTCString(),
        },
      });
    }
    return realFetch(input, init);
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  const weather = { ...DEFAULT_WEATHER, enabled: true, provider: 'auto' as const, latitude: 38.9, longitude: -77.04, units: 'fahrenheit' as const };
  const saved = await admin.patch('/api/settings', { settings: { weather } });
  assert.equal(saved.status, 200, await saved.clone().text());
  const phone = await admin.json<any>(await admin.get('/api/weather'));
  assert.equal(phone.provider, 'metno'); assert.equal(phone.fallback, true);
  assert.equal(metCalls, 1); assert.equal(nwsCalls, 1);
  const phoneReload = await admin.json<any>(await admin.get('/api/weather'));
  assert.equal(metCalls, 1, 'a phone reload reuses the cached forecast');
  assert.equal(nwsCalls, 1, 'a phone reload does not retry the failed NWS provider');
  assert.equal(phoneReload.updatedAt, phone.updatedAt); assert.equal(phoneReload.temperature, phone.temperature);
  const tv = await login(servers.first, body.bootstrap.me.id, '1234', 'tv');
  const tvFirst = await tv.client.json<any>(await tv.client.get('/api/kiosk/studio'));
  assert.equal(tvFirst.weather.provider, 'metno'); assert.equal(tvFirst.weather.temperature, phone.temperature);
  assert.equal(metCalls, 1, 'the TV reads the same shared cache');
  const second = await servers.restart();
  const phoneAfter = client(second, cookie);
  const afterRestart = await phoneAfter.json<any>(await phoneAfter.get('/api/weather'));
  assert.equal(metCalls, 1, 'restarting FCC reuses the valid cached forecast');
  assert.equal(nwsCalls, 1, 'restarting FCC does not retry NWS while the cache is valid');
  assert.equal(afterRestart.provider, 'metno'); assert.equal(afterRestart.updatedAt, phone.updatedAt);
  assert.equal(afterRestart.temperature, phone.temperature);
  const tvAfter = client(second, tv.cookie);
  const tvReload = await tvAfter.json<any>(await tvAfter.get('/api/kiosk/studio'));
  assert.equal(tvReload.weather.provider, 'metno'); assert.equal(tvReload.weather.temperature, phone.temperature);
  assert.equal(metCalls, 1, 'a TV reload and restart reuse the cached forecast');
});

test('NWS falls back to MET Norway and marks the backup provider', async (t) => {
  resetWeatherProviderState();
  const server=await startServer();t.after(()=>server.close());
  const now=Date.parse('2026-06-21T16:00:00Z');
  const fetcher=(async(input:Parameters<typeof fetch>[0])=>{
    const url=String(input);
    if(url.includes('/points/'))return new Response('down',{status:503});
    if(url.includes('api.met.no'))return metResponse(now);
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;
  const reading=await currentWeather(enabled({latitude:38.9,longitude:-77.04}),'America/New_York',fetcher,now);
  assert.equal(reading.provider,'metno');assert.equal(reading.fallback,true);assert.equal(reading.available,true);assert.equal(reading.stale,false);
  assert.match(reading.attribution,/MET Norway/);
  const explicit=await currentWeather(enabled({provider:'metno',latitude:38.9,longitude:-77.04}),'America/New_York',fetcher,now+60000);
  assert.equal(explicit.provider,'metno');assert.equal(explicit.fallback,false,'explicit MET is primary under the current preference');
  assert.equal(explicit.updatedAt,reading.updatedAt);
});

test('selecting a provider outside the cached chain refreshes and fallback follows the current chain', async (t) => {
  resetWeatherProviderState();
  const server=await startServer();t.after(()=>server.close());
  const now=Date.parse('2026-06-21T16:00:00Z');
  let metCalls=0;
  const fetcher=(async(input:Parameters<typeof fetch>[0])=>{
    const url=String(input);
    if(url.includes('/points/'))return new Response(JSON.stringify({properties:{forecast:'https://api.weather.gov/gridpoints/LWX/97,71/forecast'}}));
    if(url.includes('api.weather.gov'))return nwsResponse(now);
    if(url.includes('api.met.no')){metCalls+=1;return metResponse(now);}
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;
  const auto=enabled({provider:'auto',latitude:38.9,longitude:-77.04,units:'fahrenheit'});
  const nws=await currentWeather(auto,'America/New_York',fetcher,now);
  assert.equal(nws.provider,'nws');assert.equal(nws.fallback,false);assert.equal(metCalls,0);
  const explicitMet={...auto,provider:'metno' as const};
  const switched=await currentWeather(explicitMet,'America/New_York',fetcher,now+60000);
  assert.equal(metCalls,1,'an explicit provider override does not reuse a cached provider outside its chain');
  assert.equal(switched.provider,'metno');assert.equal(switched.fallback,false);assert.equal(switched.temperature,68);
  const back=await currentWeather(auto,'America/New_York',fetcher,now+120000);
  assert.equal(metCalls,1,'MET is in the automatic US chain, so the valid reading is reused');
  assert.equal(back.provider,'metno');assert.equal(back.fallback,true,'MET is a backup provider under the automatic chain');
  assert.equal(back.updatedAt,switched.updatedAt);
});

test('a corrupt cached payload forces a refresh before its old refresh time', async (t) => {
  resetWeatherProviderState();
  const server=await startServer();t.after(()=>server.close());
  const now=Date.parse('2026-06-21T16:00:00Z');
  let forecastCalls=0;
  const fetcher=(async(input:Parameters<typeof fetch>[0])=>{
    const url=String(input);
    if(url.includes('/points/'))return new Response(JSON.stringify({properties:{forecast:'https://api.weather.gov/gridpoints/LWX/97,71/forecast'}}));
    if(url.includes('api.weather.gov')){forecastCalls+=1;return nwsResponse(now);}
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;
  const settings=enabled({provider:'auto',latitude:38.9,longitude:-77.04,units:'fahrenheit'});
  const first=await currentWeather(settings,'America/New_York',fetcher,now);
  assert.equal(first.available,true);assert.equal(forecastCalls,1);
  run("UPDATE display_weather_cache SET payload='{not json'");
  const refreshed=await currentWeather(settings,'America/New_York',fetcher,now+60000);
  assert.equal(refreshed.available,true);
  assert.equal(forecastCalls,2,'a corrupt row does not wait for its previous refresh time');
  assert.equal(refreshed.temperature,72);
});

test('NWS retries one rate-limited request using Retry-After', async (t) => {
  resetWeatherProviderState();
  const server=await startServer();t.after(()=>server.close());
  const now=Date.parse('2026-06-21T16:00:00Z');
  let forecastCalls=0;
  const fetcher=(async(input:Parameters<typeof fetch>[0])=>{
    const url=String(input);
    if(url.includes('/points/'))return new Response(JSON.stringify({properties:{forecast:'https://api.weather.gov/gridpoints/LWX/97,71/forecast'}}));
    forecastCalls+=1;
    if(forecastCalls===1)return new Response('busy',{status:429,headers:{'retry-after':'0'}});
    return nwsResponse(now);
  }) as typeof fetch;
  const reading=await currentWeather(enabled({latitude:38.9,longitude:-77.04}),'America/New_York',fetcher,now);
  assert.equal(reading.provider,'nws');assert.equal(reading.available,true);assert.equal(forecastCalls,2);
});

test('real provider requests are paced across locations', async (t) => {
  resetWeatherProviderState();
  const server=await startServer();t.after(()=>server.close());
  const now=Date.parse('2026-06-21T16:00:00Z');
  const original=globalThis.fetch;
  const times:number[]=[];
  globalThis.fetch=(async(input:Parameters<typeof fetch>[0])=>{
    const url=String(input);times.push(Date.now());
    if(url.includes('/points/'))return new Response(JSON.stringify({properties:{forecast:'https://api.weather.gov/gridpoints/LWX/97,71/forecast'}}));
    if(url.includes('api.weather.gov'))return nwsResponse(now);
    if(url.includes('api.met.no'))return metResponse(now);
    throw new Error('unexpected '+url);
  }) as typeof fetch;
  try {
    await currentWeather(enabled({latitude:38.9,longitude:-77.04}),'America/New_York',globalThis.fetch,now);
    assert.equal(times.length,2,'one NWS point request and one forecast request');
    assert.ok(times[1]-times[0]>=400,'NWS requests are queued with a minimum gap');
    resetWeatherProviderState();times.length=0;
    await currentWeather(enabled({provider:'metno',latitude:48.8566,longitude:2.3522}),'Europe/Paris',globalThis.fetch,now);
    await currentWeather(enabled({provider:'metno',latitude:51.5,longitude:-0.12}),'Europe/London',globalThis.fetch,now);
    assert.equal(times.length,2,'one MET request per location');
    assert.ok(times[1]-times[0]>=900,'MET requests are serialized with a minimum gap');
  } finally {
    globalThis.fetch=original;resetWeatherProviderState();
  }
});

test('weather reports unavailable after the 24-hour cache limit and keeps the last provider as history', async (t) => {
  resetWeatherProviderState();
  const server=await startServer();t.after(()=>server.close());
  const now=Date.parse('2026-06-21T16:00:00Z');
  const weather=enabled({provider:'auto',latitude:38.9,longitude:-77.04});
  const forecast=(async(input:Parameters<typeof fetch>[0])=>{
    if(String(input).includes('/points/'))return new Response('down',{status:503});
    return metResponse(now);
  }) as typeof fetch;
  const first=await currentWeather(weather,'America/New_York',forecast,now);
  assert.equal(first.provider,'metno');assert.equal(first.fallback,true);assert.equal(first.available,true);
  const later=now+25*60*60*1000;
  const offline=(async()=>{throw new Error('offline');}) as typeof fetch;
  const expired=await currentWeather(weather,'America/New_York',offline,later);
  assert.equal(expired.available,false);assert.equal(expired.stale,true);
  assert.equal(expired.provider,'metno');assert.equal(expired.fallback,true);
  const info=weatherDiagnostics(weather,'America/New_York',later);
  assert.equal(info.available,false);assert.equal(info.stale,true);
  assert.equal(info.activeProvider,null);assert.equal(info.activeProviderLabel,null);
  assert.equal(info.lastProvider,'metno');assert.equal(info.lastProviderLabel,'MET Norway');
  assert.equal(info.fallback,false);assert.equal(info.lastFallback,true);
  assert.equal(info.lastSuccessfulUpdate,new Date(now).toISOString());
  assert.match(info.attribution,/MET Norway/);assert.match(info.attribution,/Conditions grouped and values rounded by FCC/);
  const disabled=weatherDiagnostics({...weather,enabled:false},'America/New_York',later);
  assert.equal(disabled.activeProvider,null);assert.equal(disabled.available,false);
});

test('an unsolicited NWS 304 cannot refresh an empty weather cache', async (t) => {
  resetWeatherProviderState();
  const server = await startServer(); t.after(() => server.close());
  const now = Date.parse('2026-06-21T16:00:00Z');
  const fetcher = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('/points/')) return new Response(JSON.stringify({ properties: { forecast: 'https://api.weather.gov/gridpoints/LWX/97,71/forecast' } }));
    if (url.includes('api.weather.gov')) return new Response(null, { status: 304 });
    return metResponse(now);
  }) as typeof fetch;
  const reading = await currentWeather(enabled({ latitude: 38.9, longitude: -77.04 }), 'America/New_York', fetcher, now);
  assert.equal(reading.available, true);
  assert.equal(reading.provider, 'metno');
  assert.equal(reading.fallback, true);
});

test('settings refuse Open-Meteo until a key or non-commercial free mode exists', async (t) => {
  const previousKey=process.env.FCC_OPEN_METEO_API_KEY;const previousFree=process.env.FCC_OPEN_METEO_ALLOW_FREE;
  delete process.env.FCC_OPEN_METEO_API_KEY;delete process.env.FCC_OPEN_METEO_ALLOW_FREE;
  t.after(()=>{if(previousKey===undefined)delete process.env.FCC_OPEN_METEO_API_KEY;else process.env.FCC_OPEN_METEO_API_KEY=previousKey;if(previousFree===undefined)delete process.env.FCC_OPEN_METEO_ALLOW_FREE;else process.env.FCC_OPEN_METEO_ALLOW_FREE=previousFree;});
  const server=await startServer();t.after(()=>server.close());const {admin}=await setupHousehold(server);
  assert.equal(openMeteoConfigured(),false);
  const response=await admin.patch('/api/settings',{settings:{weather:{...DEFAULT_WEATHER,provider:'open-meteo'}}});
  assert.equal(response.status,400);
  assert.match(await response.text(),/OPEN_METEO_API_KEY/);
});

test('Open-Meteo is optional and uses the customer endpoint only when configured', async (t) => {
  resetWeatherProviderState();
  const server=await startServer();t.after(()=>server.close());
  const previousKey=process.env.FCC_OPEN_METEO_API_KEY;process.env.FCC_OPEN_METEO_API_KEY='test-key';
  t.after(()=>{if(previousKey===undefined)delete process.env.FCC_OPEN_METEO_API_KEY;else process.env.FCC_OPEN_METEO_API_KEY=previousKey;});
  assert.equal(openMeteoConfigured(),true);
  const now=Date.parse('2026-06-21T16:00:00Z');
  let requested='';
  const fetcher=(async(input:Parameters<typeof fetch>[0])=>{
    requested=String(input);
    return new Response(JSON.stringify({current:{temperature_2m:72,weather_code:0,wind_speed_10m:5,precipitation:0,is_day:1},hourly:{time:[Math.floor(now/1000)],temperature_2m:[70],weather_code:[0]}}),{status:200});
  }) as typeof fetch;
  const reading=await currentWeather(enabled({provider:'open-meteo',latitude:38.9,longitude:-77.04}),'America/New_York',fetcher,now);
  const url=new URL(requested);
  assert.equal(url.origin,'https://customer-api.open-meteo.com');assert.equal(url.searchParams.get('apikey'),'test-key');
  assert.equal(reading.provider,'open-meteo');assert.equal(reading.condition,'clear');assert.equal(reading.fallback,false);
});

test('manual provider selection is saved and diagnostics report the active provider and last successful update', async (t) => {
  resetWeatherProviderState();
  const server=await startServer();t.after(()=>server.close());
  const {admin}=await setupHousehold(server);
  const now=Date.now();
  const weather={...DEFAULT_WEATHER,enabled:true,provider:'auto' as const,latitude:38.9,longitude:-77.04,units:'fahrenheit' as const};
  const saved=await admin.patch('/api/settings',{settings:{weather}});
  assert.equal(saved.status,200,await saved.clone().text());
  const fetcher=(async(input:Parameters<typeof fetch>[0])=>{
    const url=String(input);
    if(url.includes('/points/'))return new Response(JSON.stringify({properties:{forecast:'https://api.weather.gov/gridpoints/LWX/97,71/forecast',forecastHourly:'https://api.weather.gov/gridpoints/LWX/97,71/forecast/hourly'}}));
    return nwsResponse(now);
  }) as typeof fetch;
  const reading=await currentWeather(weather,'America/Denver',fetcher,now);
  assert.equal(reading.provider,'nws');
  const diagnostics=await admin.json<any>(await admin.get('/api/admin/diagnostics'));
  assert.equal(diagnostics.weather.enabled,true);
  assert.equal(diagnostics.weather.configuredProvider,'auto');
  assert.equal(diagnostics.weather.activeProvider,'nws');
  assert.equal(diagnostics.weather.activeProviderLabel,'National Weather Service');
  assert.equal(diagnostics.weather.lastProvider,'nws');
  assert.equal(diagnostics.weather.lastProviderLabel,'National Weather Service');
  assert.equal(diagnostics.weather.fallback,false);
  assert.equal(diagnostics.weather.lastFallback,false);
  assert.equal(diagnostics.weather.available,true);
  assert.equal(diagnostics.weather.lastSuccessfulUpdate,new Date(now).toISOString());
  for (const provider of ['nws','metno'] as const) {
    const response=await admin.patch('/api/settings',{settings:{weather:{...weather,provider}}});
    assert.equal(response.status,200,await response.clone().text());
    assert.equal((await admin.json<any>(response)).settings.weather.provider,provider);
  }
});

test('MET cloudy symbols without a day suffix use the local sun position', async (t) => {
  resetWeatherProviderState();
  const server=await startServer();t.after(()=>server.close());
  const night=Date.parse('2026-12-15T04:40:00Z');
  const fetcher=(async()=>new Response(JSON.stringify({properties:{timeseries:[
    {time:new Date(night).toISOString(),data:{instant:{details:{air_temperature:11.4,wind_speed:4.5}},next_1_hours:{summary:{symbol_code:'cloudy'}}}},
  ]}}),{status:200})) as typeof fetch;
  const reading=await currentWeather(enabled({provider:'metno',latitude:51.5072,longitude:-0.1276,units:'celsius'}),'Europe/London',fetcher,night);
  assert.equal(reading.provider,'metno');assert.equal(reading.phase,'night');assert.equal(reading.isDay,false);
});

test('reserved example contacts fall back to the project weather contact', () => {
  const previous=process.env.FCC_WEATHER_CONTACT;
  try {
    process.env.FCC_WEATHER_CONTACT='weather@example.com';
    assert.match(weatherUserAgent(),/\(chezburbermerch@gmail\.com\)$/);
    process.env.FCC_WEATHER_CONTACT='https://example.org/support';
    assert.match(weatherUserAgent(),/\(chezburbermerch@gmail\.com\)$/);
    process.env.FCC_WEATHER_CONTACT='weather@yourhousehold.org';
    assert.match(weatherUserAgent(),/\(weather@yourhousehold\.org\)$/);
  } finally {
    if(previous===undefined)delete process.env.FCC_WEATHER_CONTACT;
    else process.env.FCC_WEATHER_CONTACT=previous;
  }
});

test('US and international selection cover the main territories', () => {
  assert.equal(isUnitedStates(38.9,-77.04),true);
  assert.equal(isUnitedStates(61.2,-149.9),true);
  assert.equal(isUnitedStates(21.3,-157.8),true);
  assert.equal(isUnitedStates(18.4,-66.1),true);
  assert.equal(isUnitedStates(48.8566,2.3522),false);
  assert.equal(isUnitedStates(51.5,-0.12),false);
});
