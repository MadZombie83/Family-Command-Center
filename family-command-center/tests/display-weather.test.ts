import { displayAppearanceSchema } from '../shared/display.js';
import { THEMES } from '../web/src/lib/themes.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer,setupHousehold,client } from './helpers.js';
import { currentWeather,phaseFor } from '../server/services/weather.js';
import { solarTimes } from '../server/services/solar.js';
import { conditionFor,DEFAULT_WEATHER,DEFAULT_EFFECTS,effectSettingsSchema,weatherImage,weatherSettingsSchema } from '../shared/display-visuals.js';
import { scheduledEffects,thanksgivingDate } from '../server/services/display-effects.js';

test('weather is opt-in, cached locally, deduplicated and resilient to provider failure',async t=>{
  const previousFree=process.env.FCC_OPEN_METEO_ALLOW_FREE;process.env.FCC_OPEN_METEO_ALLOW_FREE='1';
  t.after(()=>{if(previousFree===undefined)delete process.env.FCC_OPEN_METEO_ALLOW_FREE;else process.env.FCC_OPEN_METEO_ALLOW_FREE=previousFree;});
  const server=await startServer();t.after(()=>server.close());const {admin}=await setupHousehold(server);
  let hits=0;let fail=false;
  const fetcher:typeof fetch=async()=>{hits++;if(fail)throw new Error('offline');return new Response(JSON.stringify({current:{temperature_2m:72,weather_code:61},hourly:{time:[Math.floor(now/1000),Math.floor((now+6*3600000)/1000)],temperature_2m:[60,80],weather_code:[61,61]}}),{status:200});};
  const now=Date.parse('2026-06-21T16:00:00Z'),config={...DEFAULT_WEATHER,provider:'open-meteo' as const,latitude:38.9,longitude:-77.04};
  assert.equal((await currentWeather(config,'America/New_York',fetcher,now)).available,false);assert.equal(hits,0);
  const enabled={...config,enabled:true};
  const [a,b]=await Promise.all([currentWeather(enabled,'America/New_York',fetcher,now),currentWeather(enabled,'America/New_York',fetcher,now)]);
  assert.equal(hits,1);assert.equal(a.condition,'rain');assert.equal(b.temperature,72);assert.equal(a.phase,'day');assert.match(a.image,/cloudy\/day.webp$/);assert.equal(a.forecast.length,1);
  await currentWeather(enabled,'America/New_York',fetcher,now+5*60000);assert.equal(hits,1);
  fail=true;const stale=await currentWeather(enabled,'America/New_York',fetcher,now+40*60000);assert.equal(stale.condition,'rain');assert.equal(stale.stale,true);assert.equal(stale.available,true);
  const fallback=await currentWeather(enabled,'America/New_York',fetcher,now+2*86400000);assert.equal(fallback.condition,'clear');assert.equal(fallback.available,false);assert.match(fallback.image,/clear\/day.webp$/);
  assert.equal((await client(server).get('/api/weather')).status,401);
  assert.equal((await admin.patch('/api/settings',{settings:{weather:{...DEFAULT_WEATHER,enabled:true}}})).status,400);
  const look={theme:{id:'slate',auto:false,darkId:'slate',lightId:'warm',custom:THEMES[0].tokens},background:{kind:'weather',value:'countryside-v1',fit:'contain',position:'center'},tint:37,tintMode:'dark',blur:0,panelOpacity:91,preset:'custom'};
  assert.ok(displayAppearanceSchema.safeParse(look).success);
  const saved=await admin.patch('/api/settings',{settings:{displayAppearance:look}});assert.equal(saved.status,200,await saved.clone().text());
});

test('local solar selection handles east dawn, west dusk, DST and polar day/night',()=>{
  const times=solarTimes('2026-06-21','America/New_York',38.9,-77.04);
  assert.ok(times.sunrise!==null&&Math.abs(times.sunrise-Date.parse('2026-06-21T09:43:00Z'))<20*60000);
  assert.ok(times.sunset!==null&&Math.abs(times.sunset-Date.parse('2026-06-22T00:37:00Z'))<20*60000);
  assert.equal(phaseFor(times.sunrise!,'2026-06-21','America/New_York',38.9,-77.04).phase,'dawn');
  assert.equal(phaseFor(times.sunset!,'2026-06-21','America/New_York',38.9,-77.04).phase,'dusk');
  const dst=solarTimes('2026-03-08','America/New_York',38.9,-77.04);assert.equal(new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',day:'2-digit'}).format(dst.sunrise!), '08');
  assert.equal(phaseFor(Date.parse('2026-06-21T12:00:00Z'),'2026-06-21','UTC',89,0).phase,'day');
  assert.equal(phaseFor(Date.parse('2026-12-21T12:00:00Z'),'2026-12-21','UTC',89,0).phase,'night');
  // Every WMO family maps to its own condition so the overlay can pick a plate.
  for(const code of [45,48])assert.equal(conditionFor(code),'fog');
  for(const code of [0])assert.equal(conditionFor(code),'clear');
  for(const code of [1,2])assert.equal(conditionFor(code),'partly');
  for(const code of [3])assert.equal(conditionFor(code),'cloudy');
  for(const code of [51,53,55])assert.equal(conditionFor(code),'drizzle');
  for(const code of [61,63,65,80,81,82])assert.equal(conditionFor(code),'rain');
  for(const code of [95])assert.equal(conditionFor(code),'thunder');
  for(const code of [96,99])assert.equal(conditionFor(code),'hail');
  for(const code of [56,57,66,67])assert.equal(conditionFor(code),'sleet');
  for(const code of [71,73,75,77,85,86])assert.equal(conditionFor(code),'snow');
  assert.equal(conditionFor(null),'clear');
  assert.equal(weatherImage('fog','night'),'/weather/countryside-v1/images/cloudy/night.webp');
  assert.equal(weatherImage('rain','day'),'/weather/countryside-v1/images/cloudy/day.webp');
  assert.equal(weatherImage('sleet','day'),'/weather/countryside-v1/images/cloudy/day.webp');
  assert.equal(weatherImage('snow','night'),'/weather/countryside-v1/images/cloudy/night.webp');
});

test('seasonal effects are optional, individually filtered, calendar-aware and date-bounded',()=>{
  assert.deepEqual(scheduledEffects(DEFAULT_EFFECTS,'2026-12-25',true),[]);
  const enabled={...DEFAULT_EFFECTS,enabled:true};assert.ok(scheduledEffects(enabled,'2026-10-31',false).includes('witch'));assert.ok(scheduledEffects(enabled,'2026-12-25',false).includes('santa'));assert.ok(scheduledEffects(enabled,'2027-02-14',false).includes('hearts'));
  const birthday={...enabled,seasonal:false,celebrations:true};assert.ok(scheduledEffects(birthday,'2026-06-21',true).includes('balloons'));assert.deepEqual(scheduledEffects(birthday,'2026-06-21',false,true),['hearts']);
  const range={...enabled,seasonal:false,effects:['hearts'] as const,customStart:'2026-06-20',customEnd:'2026-06-22'};
  assert.deepEqual(scheduledEffects({...range,effects:[...range.effects]},'2026-06-21',false),['hearts']);assert.deepEqual(scheduledEffects({...range,effects:[...range.effects]},'2026-06-23',false),[]);
  assert.equal(effectSettingsSchema.safeParse({...enabled,customStart:'2026-02-30',customEnd:'2026-03-02'}).success,false);
  assert.equal(effectSettingsSchema.safeParse({...enabled,frequencySeconds:1}).success,false);
  assert.equal(effectSettingsSchema.safeParse({...enabled,opacity:0.05}).success,false);
  assert.equal(effectSettingsSchema.parse({...enabled,opacity:undefined}).opacity,1,'old settings without opacity default to full strength');
  assert.equal(thanksgivingDate(2026),'2026-11-26');assert.equal(thanksgivingDate(2025),'2025-11-27');assert.equal(thanksgivingDate(2027),'2027-11-25');
  assert.ok(scheduledEffects(enabled,'2026-11-22',false).includes('leaves'),'autumn leaves keep falling after Halloween');
  assert.ok(scheduledEffects(enabled,'2026-11-22',false).includes('turkey'),'Thanksgiving week shows the Thanksgiving theme');
  assert.ok(scheduledEffects(enabled,'2026-11-26',false).includes('harvest'));
  assert.ok(!scheduledEffects(enabled,'2026-11-30',false).includes('turkey'),'the theme ends after Thanksgiving weekend');
  assert.ok(!scheduledEffects(enabled,'2026-09-01',false).includes('leaves'),'autumn starts at the equinox');
  assert.deepEqual(scheduledEffects({...enabled,effects:['leaves']},'2026-11-22',false),['leaves'],'effects stay individually filtered');
});

test('weather animation settings default on and stay validated',()=>{
  const parsed=weatherSettingsSchema.parse({enabled:true,latitude:38.9,longitude:-77.04,units:'fahrenheit'});
  assert.equal(parsed.effects,true,'existing households keep the animated sky');
  assert.equal(parsed.weatherIntensity,'standard');
  assert.equal(parsed.provider,'auto','existing households use automatic provider selection');
  assert.equal(weatherSettingsSchema.safeParse({...parsed,weatherIntensity:'extreme'}).success,false);
  assert.equal(weatherSettingsSchema.safeParse({...parsed,effects:false,weatherIntensity:'subtle'}).success,true);
  assert.deepEqual(DEFAULT_WEATHER.effects,true);
});

test('a weather reading carries wind, precipitation and daylight for the sky',async t=>{
  const server=await startServer();t.after(()=>server.close());
  let requested='';
  const fetcher=(async(input:Parameters<typeof fetch>[0])=>{
    requested=String(input);
    return new Response(JSON.stringify({properties:{timeseries:[{time:'2026-06-21T03:00:00Z',data:{instant:{details:{air_temperature:11.6,wind_speed:11.444}},next_1_hours:{summary:{symbol_code:'rainandthunder_night'},details:{precipitation_amount:2.4}}}}]}}),{status:200,headers:{'content-type':'application/json'}});
  }) as typeof fetch;
  const reading=await currentWeather({enabled:true,provider:'metno' as const,latitude:44.5,longitude:-72.9,units:'celsius',effects:true,weatherIntensity:'standard'},'America/New_York',fetcher,Date.parse('2026-06-21T03:00:00Z'));
  assert.ok(requested.includes('lat=44.5')&&requested.includes('lon=-72.9'),'the provider request uses the selected coordinates');
  assert.equal(reading.condition,'thunder');
  assert.ok(Math.abs(reading.windSpeed!-41.1984)<1e-6);
  assert.equal(reading.precipitation,2.4);
  assert.equal(reading.isDay,false);
  assert.equal(reading.image,'/weather/countryside-v1/images/cloudy/night.webp');
});
