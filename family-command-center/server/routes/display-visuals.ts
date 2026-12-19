import {weatherImage} from '../../shared/display-visuals.js';
import {sceneImageUrl} from '../services/scene-packs.js';
import {scenePackId} from '../../shared/scene-packs.js';
import type { FastifyInstance } from 'fastify';
import { requireAuth,requirePermission } from '../auth/guards.js';
import { z } from 'zod';
import { searchWeatherLocations } from '../services/weather-location.js';
import { currentWeather } from '../services/weather.js';
import { scheduledEffects } from '../services/display-effects.js';
import { displayEvents } from '../services/tv-calendars.js';
import { localDate, nowIso } from '../lib/time.js';
export default async function displayVisualRoutes(app:FastifyInstance){
  app.get('/api/weather/locations',async request=>{
    const ctx=requireAuth(request);requirePermission(ctx,'manage_household');
    const {q}=z.object({q:z.string().trim().min(2).max(120)}).parse(request.query);
    return {results:await searchWeatherLocations(q)};
  });
  app.get('/api/weather',async request=>{const ctx=requireAuth(request),{pack}=z.object({pack:scenePackId.optional()}).parse(request.query),weather=await currentWeather(ctx.household.settings.weather,ctx.household.timezone);if(!pack)return weather;const image=sceneImageUrl(weather.condition,weather.phase,ctx.household.settings.weather?.effects!==false,pack);return {...weather,image:image??weatherImage(weather.condition,weather.phase)};});
  app.get('/api/display-effects',async request=>{
    const ctx=requireAuth(request),day=localDate(nowIso(),ctx.household.timezone);
    const events=ctx.tvViewerAvailable&&ctx.household.settings.displayEffects?.celebrations?displayEvents(ctx,day,day):[];
    return {day,active:scheduledEffects(ctx.household.settings.displayEffects,day,events.some(e=>/birthday/i.test(e.category+' '+e.title)),events.some(e=>/anniversary/i.test(e.category+' '+e.title)))};
  });
}
