import { z } from 'zod';
import { ApiError } from '../lib/http.js';

const locationSchema=z.object({id:z.number().int(),name:z.string().max(300),latitude:z.number().min(-90).max(90),longitude:z.number().min(-180).max(180),admin1:z.string().max(300).optional(),country:z.string().max(300).optional()});
const resultSchema=z.object({results:z.array(locationSchema).max(10).optional()});
export type WeatherLocation={id:number;label:string;latitude:number;longitude:number};
const cache=new Map<string,{expires:number;results:WeatherLocation[]}>();
const pending=new Map<string,Promise<WeatherLocation[]>>();
let nextSearch=0;

/** Explicit setup searches only; no household identity or credentials leave FCC. */
export async function searchWeatherLocations(query:string,fetcher:typeof fetch=fetch,now=Date.now()):Promise<WeatherLocation[]>{
  const name=query.trim();
  if(name.length<2||name.length>120)throw new ApiError(400,'invalid_location','Enter a city or ZIP/postal code (2–120 characters).');
  const key=name.toLocaleLowerCase('en-US');
  const hit=cache.get(key);if(hit&&hit.expires>now)return hit.results;
  const existing=pending.get(key);if(existing)return existing;
  if(now<nextSearch)throw new ApiError(429,'location_search_busy','Wait a moment before searching again.');
  nextSearch=now+1000;
  const work=Promise.resolve().then(async()=>{
    try{
      const url=new URL('https://geocoding-api.open-meteo.com/v1/search');
      url.search=new URLSearchParams({name,count:'5',language:'en',format:'json'}).toString();
      const response=await fetcher(url,{signal:AbortSignal.timeout(4000),redirect:'error'});
      if(!response.ok)throw new Error('Provider unavailable');
      const text=await response.text();if(text.length>64000)throw new Error('Response too large');
      const results=(resultSchema.parse(JSON.parse(text)).results??[]).map(place=>({id:place.id,label:[place.name,place.admin1,place.country].filter(Boolean).join(', '),latitude:place.latitude,longitude:place.longitude}));
      if(cache.size>=100)cache.delete(cache.keys().next().value!);
      cache.set(key,{expires:now+86400000,results});return results;
    }catch{throw new ApiError(502,'location_search_unavailable','Location search is unavailable. Try again or enter coordinates under Advanced.');}
    finally{pending.delete(key);}
  });
  pending.set(key,work);return work;
}
