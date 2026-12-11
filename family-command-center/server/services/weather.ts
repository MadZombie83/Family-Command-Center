import { z } from 'zod';
import { get,run } from '../db.js';
import { localDate,zonedParts } from '../lib/time.js';
import { DEFAULT_WEATHER,conditionFor,daylitPhase,weatherImage,type WeatherSettings,type WeatherData,type DayPhase } from '../../shared/display-visuals.js';
import { solarAltitude,solarTimes } from './solar.js';
const responseSchema=z.object({current:z.object({temperature_2m:z.number().finite(),weather_code:z.number().int(),wind_speed_10m:z.number().finite().optional(),precipitation:z.number().finite().optional(),is_day:z.number().int().optional()}),daily:z.object({time:z.array(z.string()).max(16),temperature_2m_min:z.array(z.number().finite()).max(16),temperature_2m_max:z.array(z.number().finite()).max(16),weather_code:z.array(z.number().int()).max(16)}).optional()});
const active=new Map<string,Promise<void>>();
export function phaseFor(now:number,day:string,timezone:string,latitude:number|null,longitude:number|null){
  if(latitude===null||longitude===null){const hour=zonedParts(new Date(now),timezone).hour;return {phase:(hour<6||hour>=21?'night':hour<8?'dawn':hour>=18?'dusk':'day') as DayPhase,sunrise:null,sunset:null};}
  const times=solarTimes(day,timezone,latitude,longitude),window=45*60000;
  const phase:DayPhase=times.sunrise!==null&&Math.abs(now-times.sunrise)<window?'dawn':times.sunset!==null&&Math.abs(now-times.sunset)<window?'dusk':solarAltitude(now,latitude,longitude)>-.833?'day':'night';
  return {phase,sunrise:times.sunrise===null?null:new Date(times.sunrise).toISOString(),sunset:times.sunset===null?null:new Date(times.sunset).toISOString()};
}
export async function currentWeather(options:WeatherSettings|undefined,timezone:string,fetcher:typeof fetch=fetch,now=Date.now()):Promise<WeatherData>{
  const config=options??DEFAULT_WEATHER,day=localDate(new Date(now),timezone),solar=phaseFor(now,day,timezone,config.latitude,config.longitude);
  const key=JSON.stringify([config.latitude,config.longitude,config.units,timezone]);
  type Cache={payload:string;updated_at:number;attempt_at:number};
  let cached=get<Cache>('SELECT * FROM display_weather_cache WHERE location_key=?',key);
  const ongoing=config.enabled?active.get(key):undefined;
  if(ongoing){await ongoing;cached=get<Cache>('SELECT * FROM display_weather_cache WHERE location_key=?',key);}
  if(config.enabled&&config.latitude!==null&&config.longitude!==null&&(!cached||now-cached.attempt_at>15*60000)){
    let work=active.get(key);
    if(!work){
      run('INSERT INTO display_weather_cache(location_key,payload,updated_at,attempt_at) VALUES(?,?,?,?) ON CONFLICT(location_key) DO UPDATE SET attempt_at=excluded.attempt_at',key,'',0,now);
      work=Promise.resolve().then(async()=>{try{
        const url=new URL('https://api.open-meteo.com/v1/forecast');
        url.search=new URLSearchParams({latitude:String(config.latitude),longitude:String(config.longitude),current:'temperature_2m,weather_code,wind_speed_10m,precipitation,is_day',daily:'temperature_2m_min,temperature_2m_max,weather_code',forecast_days:'3',temperature_unit:config.units,timezone}).toString();
        const response=await fetcher(url,{signal:AbortSignal.timeout(4000),redirect:'error'});if(!response.ok)throw new Error('weather unavailable');
        const bytes=await response.text();if(bytes.length>64000)throw new Error('weather response too large');
        const parsed=responseSchema.parse(JSON.parse(bytes));run('UPDATE display_weather_cache SET payload=?,updated_at=? WHERE location_key=?',JSON.stringify(parsed),now,key);
      }catch{/* Keep the last locally cached condition; never blank the display. */}finally{active.delete(key);}});active.set(key,work);
    }
    await work;cached=get<Cache>('SELECT * FROM display_weather_cache WHERE location_key=?',key);
  }
  let snapshot:z.infer<typeof responseSchema>|null=null;
  if(config.enabled&&cached?.payload&&now-cached.updated_at<86400000){try{snapshot=responseSchema.parse(JSON.parse(cached.payload));}catch{/* invalid old cache uses clear fallback */}}
  const condition=conditionFor(snapshot?.current.weather_code??null);
  const current=snapshot?.current;
  return {enabled:config.enabled,available:!!snapshot,stale:!snapshot||!cached||now-cached.updated_at>30*60000,condition,...solar,image:weatherImage(condition,solar.phase),temperature:current?.temperature_2m??null,units:config.units,
    windSpeed:current?.wind_speed_10m??null,precipitation:current?.precipitation??null,isDay:current?.is_day!==undefined?current.is_day===1:daylitPhase(solar.phase),
    updatedAt:snapshot&&cached?new Date(cached.updated_at).toISOString():null,
    forecast:(snapshot?.daily?.time??[]).slice(0,3).flatMap((date,index)=>{const d=snapshot!.daily!;return d.temperature_2m_min[index]!==undefined&&d.temperature_2m_max[index]!==undefined?[{date,low:d.temperature_2m_min[index],high:d.temperature_2m_max[index],code:d.weather_code[index]??0}]:[];}),attribution:'Weather data by Open-Meteo.com (CC BY 4.0)'};
}
