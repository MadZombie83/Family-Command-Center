import { DEFAULT_EFFECTS,type Effect, type EffectSettings } from '../../shared/display-visuals.js';
const groups:Record<string,Effect[]>={halloween:['spiders','witch','bats','pumpkins'],autumn:['leaves'],thanksgiving:['turkey','harvest','pilgrims'],christmas:['santa','snowflakes','elves','lights'],birthday:['balloons','confetti','fireworks','lights'],valentine:['hearts']};

/** The fourth Thursday in November, the US Thanksgiving date, as YYYY-MM-DD. */
export function thanksgivingDate(year:number):string{
  const firstWeekday=new Date(Date.UTC(year,10,1)).getUTCDay();
  const day=1+((4-firstWeekday+7)%7)+21;
  return `${year}-11-${String(day).padStart(2,'0')}`;
}

function shiftDate(value:string,days:number):string{
  return new Date(Date.parse(`${value}T00:00:00Z`)+days*86400000).toISOString().slice(0,10);
}

export function scheduledEffects(config:EffectSettings|undefined,day:string,celebration:boolean,anniversary=false):Effect[]{
  const options=config??DEFAULT_EFFECTS;if(!options.enabled)return [];
  const active=new Set<Effect>(),monthDay=day.slice(5);
  if(options.seasonal){
    // Autumn runs from the equinox to the end of November so leaves keep
    // falling after Halloween decorations stop.
    if(monthDay>='09-22'&&monthDay<='11-30')groups.autumn.forEach(e=>active.add(e));
    if(monthDay>='10-15'&&monthDay<='11-01')groups.halloween.forEach(e=>active.add(e));
    const thanksgiving=thanksgivingDate(Number(day.slice(0,4)));
    if(day>=shiftDate(thanksgiving,-6)&&day<=shiftDate(thanksgiving,3))groups.thanksgiving.forEach(e=>active.add(e));
    if(monthDay>='12-01'||monthDay<='01-06')groups.christmas.forEach(e=>active.add(e));
    if(monthDay>='02-10'&&monthDay<='02-15')groups.valentine.forEach(e=>active.add(e));
  }
  if(options.celebrations&&celebration)groups.birthday.forEach(e=>active.add(e));
  if(options.celebrations&&anniversary)groups.valentine.forEach(e=>active.add(e));
  if(options.customStart&&options.customEnd&&day>=options.customStart&&day<=options.customEnd)options.effects.forEach(e=>active.add(e));
  return [...active].filter(e=>options.effects.includes(e));
}
