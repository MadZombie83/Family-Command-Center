import { addDays,dateTimeToUtc } from '../lib/time.js';
// NOAA fractional-year equation-of-time/declination approximation. Local wall
// dates become UTC windows using FCC's existing timezone helpers, including DST.
export function solarAltitude(instant:number,latitude:number,longitude:number){
  const date=new Date(instant),year=date.getUTCFullYear();
  const day=Math.floor((instant-Date.UTC(year,0,1))/86400000);
  const gamma=2*Math.PI/365*(day+(date.getUTCHours()-12)/24);
  const eq=229.18*(.000075+.001868*Math.cos(gamma)-.032077*Math.sin(gamma)-.014615*Math.cos(2*gamma)-.040849*Math.sin(2*gamma));
  const dec=.006918-.399912*Math.cos(gamma)+.070257*Math.sin(gamma)-.006758*Math.cos(2*gamma)+.000907*Math.sin(2*gamma)-.002697*Math.cos(3*gamma)+.00148*Math.sin(3*gamma);
  const solar=((date.getUTCHours()*60+date.getUTCMinutes()+date.getUTCSeconds()/60+eq+4*longitude)%1440+1440)%1440;
  const angle=(solar/4-180)*Math.PI/180,lat=latitude*Math.PI/180;
  return Math.asin(Math.sin(lat)*Math.sin(dec)+Math.cos(lat)*Math.cos(dec)*Math.cos(angle))*180/Math.PI;
}
export function solarTimes(day:string,timezone:string,latitude:number,longitude:number){
  const start=Date.parse(dateTimeToUtc(day,'00:00',timezone)),end=Date.parse(dateTimeToUtc(addDays(day,1),'00:00',timezone));
  let rise:number|null=null,set:number|null=null,previous=start,wasUp=solarAltitude(start,latitude,longitude)>-.833;
  for(let instant=start+600000;instant<=end;instant+=600000){
    const up=solarAltitude(instant,latitude,longitude)>-.833;
    if(up!==wasUp){let low=previous,high=instant;for(let i=0;i<16;i++){const middle=(low+high)/2;if((solarAltitude(middle,latitude,longitude)>-.833)===wasUp)low=middle;else high=middle;}if(up)rise=high;else set=high;}
    previous=instant;wasUp=up;
  }
  return {sunrise:rise,sunset:set};
}
