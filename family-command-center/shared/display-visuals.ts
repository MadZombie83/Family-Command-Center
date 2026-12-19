import { z } from 'zod';
export const EFFECTS = ['spiders','witch','leaves','bats','pumpkins','turkey','harvest','pilgrims','santa','snowflakes','elves','lights','balloons','confetti','fireworks','hearts'] as const;
export type Effect = typeof EFFECTS[number];
export const EFFECT_LABELS: Record<Effect,string> = {spiders:'Spiders and webs',witch:'Flying witch',leaves:'Autumn leaves',bats:'Bats',pumpkins:'Pumpkins',turkey:'Thanksgiving turkey',harvest:'Harvest cornucopia',pilgrims:'Pilgrims',santa:'Santa and sleigh',snowflakes:'Snowflakes',elves:'Elves',lights:'Holiday lights',balloons:'Balloons',confetti:'Confetti',fireworks:'Fireworks',hearts:'Floating hearts'};
export const WEATHER_PROVIDER_IDS = ['auto','nws','metno','open-meteo'] as const;
export type WeatherProviderSetting = typeof WEATHER_PROVIDER_IDS[number];
export type WeatherProvider = 'nws'|'metno'|'open-meteo';
export const WEATHER_PROVIDER_LABELS: Record<WeatherProviderSetting,string> = {
  auto:'Automatic (NWS in the US, MET Norway elsewhere)',
  nws:'National Weather Service (US, no account)',
  metno:'MET Norway (worldwide, no account)',
  'open-meteo':'Open-Meteo (optional, commercial key)',
};
export const WEATHER_INTENSITIES = ['subtle','standard','full'] as const;
/**
 * The hazards the weather pack paints. Only an official alert may select one;
 * routine conditions never do, so the vocabulary is separate from
 * `WeatherCondition`.
 */
export type WeatherEmergency = 'flood' | 'tornado' | 'wildfire';
export type WeatherIntensity = typeof WEATHER_INTENSITIES[number];
export const WEATHER_INTENSITY_LABELS: Record<WeatherIntensity,string> = {subtle:'Subtle',standard:'Standard',full:'Enhanced'};
export const weatherSettingsSchema = z.object({enabled:z.boolean(),provider:z.enum(WEATHER_PROVIDER_IDS).default('auto'),latitude:z.number().min(-90).max(90).nullable(),longitude:z.number().min(-180).max(180).nullable(),units:z.enum(['celsius','fahrenheit']),effects:z.boolean().default(true),weatherIntensity:z.enum(WEATHER_INTENSITIES).default('standard')}).refine(v=>!v.enabled || v.latitude!==null&&v.longitude!==null,'Set latitude and longitude before enabling weather.');
export type WeatherSettings = z.infer<typeof weatherSettingsSchema>;
export const DEFAULT_WEATHER: WeatherSettings = {enabled:false,provider:'auto',latitude:null,longitude:null,units:'fahrenheit',effects:true,weatherIntensity:'standard'};
const calendarDate=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value=>{const date=new Date(value+'T00:00:00Z');return !Number.isNaN(date.valueOf())&&date.toISOString().slice(0,10)===value;},'Use a valid calendar date.');
export const effectSettingsSchema = z.object({
  enabled:z.boolean(), seasonal:z.boolean(), celebrations:z.boolean(), disableLowPower:z.boolean(),lowPower:z.boolean(),
  frequencySeconds:z.number().int().min(5).max(120),durationSeconds:z.number().int().min(5).max(40),speed:z.number().min(.5).max(2),size:z.number().int().min(24).max(160),
  // Scenes are decoration, not a foreground layer: households can fade them so
  // text behind a leaf or snowflake stays readable.
  opacity:z.number().min(0.1).max(1).default(1),
  effects:z.array(z.enum(EFFECTS)).max(EFFECTS.length).refine(a=>new Set(a).size===a.length),
  customStart:calendarDate.nullable(),customEnd:calendarDate.nullable(),
}).refine(v=>!v.customStart&&!v.customEnd || !!v.customStart&&!!v.customEnd&&v.customEnd>=v.customStart,'Choose a complete date range in order.');
export type EffectSettings=z.infer<typeof effectSettingsSchema>;
export const DEFAULT_EFFECTS:EffectSettings={enabled:false,seasonal:true,celebrations:false,disableLowPower:true,lowPower:false,frequencySeconds:20,durationSeconds:15,speed:1,size:64,opacity:1,effects:[...EFFECTS],customStart:null,customEnd:null};
export type WeatherCondition='clear'|'partly'|'cloudy'|'fog'|'drizzle'|'rain'|'thunder'|'hail'|'snow'|'sleet';
export const WEATHER_LABELS: Record<WeatherCondition,string> = {clear:'Clear',partly:'Partly cloudy',cloudy:'Cloudy',fog:'Fog',drizzle:'Drizzle',rain:'Rain',thunder:'Thunderstorms',hail:'Hail',snow:'Snow',sleet:'Sleet'};
export const WEATHER_MODIFICATION_NOTICE = 'Conditions grouped and values rounded by FCC';
/**
 * Which countryside photograph backs each condition. Falling precipitation
 * uses the cloudy landscape: the rain and snow photographs contain their own
 * painted weather, and a still image of rain behind the animated rain reads as
 * a second, frozen layer. The moving particles are the only precipitation.
 */
export const WEATHER_SCENERY: Record<WeatherCondition,'clear'|'cloudy'|'rain'|'snow'> = {clear:'clear',partly:'cloudy',cloudy:'cloudy',fog:'cloudy',drizzle:'cloudy',rain:'cloudy',thunder:'cloudy',hail:'cloudy',snow:'cloudy',sleet:'cloudy'};
/** Routine conditions a weather provider is allowed to create on its own. */
export const WEATHER_CONDITIONS: WeatherCondition[] = ['clear','partly','cloudy','fog','drizzle','rain','thunder','hail','snow','sleet'];
export type DayPhase='dawn'|'day'|'dusk'|'night';
export interface WeatherData {
  enabled:boolean;available:boolean;stale:boolean;condition:WeatherCondition;phase:DayPhase;image:string;
  temperature:number|null;units:'celsius'|'fahrenheit';windSpeed:number|null;precipitation:number|null;isDay:boolean;sunrise:string|null;sunset:string|null;updatedAt:string|null;
  expiresAt:string|null;provider:WeatherProvider;providerLabel:string;fallback:boolean;
  forecast:{date:string;low:number;high:number;code:number}[];
  attribution:string;attributionUrl:string;attributionLicense:string;attributionLicenseUrl:string;
}
// WMO weather codes returned by every provider adapter. Freezing precipitation
// is sleet, showers keep their parent family, and thunder with hail stays hail.
export function conditionFor(code:number|null):WeatherCondition {
  if(code===null)return 'clear';
  if(code===0)return 'clear';
  if(code===1||code===2)return 'partly';
  if(code===3)return 'cloudy';
  if(code===45||code===48)return 'fog';
  if(code===51||code===53||code===55)return 'drizzle';
  if(code===56||code===57||code===66||code===67)return 'sleet';
  if(code===61||code===63||code===65||code===80||code===81||code===82)return 'rain';
  if(code===71||code===73||code===75||code===77||code===85||code===86)return 'snow';
  if(code===95)return 'thunder';
  if(code===96||code===99)return 'hail';
  return 'clear';
}
export function weatherImage(condition:WeatherCondition,phase:DayPhase){return `/weather/countryside-v1/images/${WEATHER_SCENERY[condition]}/${phase}.webp`;}
/** Daylight from the clock, used when the provider cannot say. */
export function daylitPhase(phase:DayPhase){return phase==='day'||phase==='dawn'||phase==='dusk';}
