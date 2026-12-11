import type { AuthContext } from '../auth/guards.js';
import { occurrencesBetween } from './events.js';
import { importedOccurrences,listFeeds } from './calendar-feeds.js';
import { importedConnectionOccurrences,listConnections } from './calendar-connections.js';
import type { TvPersonalData } from '../../shared/tv-profiles.js';
export function tvCalendarSources(){return [
  ...listFeeds().map(source=>({id:`feed:${source.id}`,name:source.name,kind:'Calendar feed',enabled:source.enabled})),
  ...listConnections().map(source=>({id:`connection:${source.id}`,name:source.name,kind:source.provider,enabled:source.enabled})),
];}
export function displayEvents(ctx:AuthContext,from:string,to:string):TvPersonalData['events']{
  const selected=new Set(ctx.profile.tvCalendarSources??[]);
  const local=occurrencesBetween(from,to,ctx.household.timezone).filter(event=>!ctx.tvViewerMode||!event.participantIds.length||event.participantIds.includes(ctx.profile.id));
  const imported=[...importedOccurrences(from,to,ctx.household.timezone).map(event=>({event,key:`feed:${event.feedId}`})),...importedConnectionOccurrences(from,to,ctx.household.timezone).map(event=>({event,key:`connection:${event.feedId}`}))]
    .filter(({key})=>!ctx.tvViewerMode||selected.has(key))
    .map(({event,key})=>({id:`${key}:${event.uid}`,occurrenceId:`${key}:${event.uid}:${event.startsAt}`,occurrenceDate:event.occurrenceDate,title:event.title,startsAt:event.startsAt,endsAt:event.endsAt,allDay:event.allDay,location:event.location,category:'calendar'}));
  return [...local,...imported].map(({id,occurrenceId,occurrenceDate,title,startsAt,endsAt,allDay,location,category})=>({id,occurrenceId,occurrenceDate,title,startsAt,endsAt,allDay,location,category})).sort((a,b)=>a.startsAt.localeCompare(b.startsAt));
}
