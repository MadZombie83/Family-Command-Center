import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupHousehold } from './helpers.js';
import { get } from '../server/db.js';
import { currentWeather } from '../server/services/weather.js';
import { resetWeatherProviderState, isNordic, isUnitedStates, openMeteoConfigured } from '../server/services/weather-providers.js';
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
    return new Response(JSON.stringify({current:{temperature_2m:72,weather_code:0,wind_speed_10m:5,precipitation:0,is_day:1},daily:{time:['2026-06-21'],temperature_2m_min:[60],temperature_2m_max:[80],weather_code:[0]}}),{status:200});
  }) as typeof fetch;
  const reading=await currentWeather(enabled({provider:'open-meteo',latitude:38.9,longitude:-77.04}),'America/New_York',fetcher,now);
  const url=new URL(requested);
  assert.equal(url.origin,'https://customer-api.open-meteo.com');assert.equal(url.searchParams.get('apikey'),'test-key');
  assert.equal(reading.provider,'open-meteo');assert.equal(reading.condition,'clear');assert.equal(reading.fallback,false);
});

test('US and international selection cover the main territories', () => {
  assert.equal(isUnitedStates(38.9,-77.04),true);
  assert.equal(isUnitedStates(61.2,-149.9),true);
  assert.equal(isUnitedStates(21.3,-157.8),true);
  assert.equal(isUnitedStates(18.4,-66.1),true);
  assert.equal(isUnitedStates(48.8566,2.3522),false);
  assert.equal(isUnitedStates(51.5,-0.12),false);
});
