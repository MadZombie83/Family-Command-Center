import { z } from 'zod';
import { APP_VERSION } from '../version.js';
import { solarAltitude } from './solar.js';
import { readProviderText } from '../lib/provider-response.js';
import type { WeatherSettings } from '../../shared/display-visuals.js';

/**
 * The three providers FCC can use for a forecast.
 *
 * NWS and MET Norway are free public services with no account. Open-Meteo is
 * kept only as an explicitly selected integration because its hosted free tier
 * is not licensed for commercial use. The paid Open-Meteo endpoint needs
 * FCC_OPEN_METEO_API_KEY; FCC_OPEN_METEO_ALLOW_FREE=1 is only for a
 * non-commercial install or a test.
 */
export type WeatherProviderId = 'nws' | 'metno' | 'open-meteo';

export interface WeatherProviderInfo {
  id: WeatherProviderId;
  name: string;
  url: string;
  license: string;
  licenseUrl: string;
}

export const WEATHER_PROVIDERS: Record<WeatherProviderId, WeatherProviderInfo> = {
  nws: {
    id: 'nws',
    name: 'National Weather Service',
    url: 'https://www.weather.gov/',
    license: 'Public domain',
    licenseUrl: 'https://www.weather.gov/disclaimer',
  },
  metno: {
    id: 'metno',
    name: 'MET Norway',
    url: 'https://www.met.no/',
    license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  },
  'open-meteo': {
    id: 'open-meteo',
    name: 'Open-Meteo',
    url: 'https://open-meteo.com/',
    license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  },
};

const temperatureUnitSchema = z.enum(['fahrenheit', 'celsius']);
const forecastPeriodSchema = z.object({
  /** ISO instant; the reader groups it into the household's current timezone. */
  time: z.string().refine((value) => Number.isFinite(Date.parse(value)), 'Invalid forecast timestamp'),
  temperature: z.number().finite(),
  unit: temperatureUnitSchema,
  code: z.number().int(),
  /** NWS daytime periods carry the daytime condition code for that date. */
  isDaytime: z.boolean().optional(),
});

/**
 * Canonical cached reading shared by every settings choice for one location.
 * Source units and timestamps stay intact so reads can convert units and build
 * local forecast dates for the current household time zone.
 */
export const weatherSnapshotSchema = z.object({
  provider: z.enum(['nws', 'metno', 'open-meteo']),
  temperature: z.number().finite(),
  temperatureUnit: temperatureUnitSchema,
  code: z.number().int(),
  /** km/h, independent of the display unit. */
  windSpeed: z.number().finite().nullable(),
  /** Millimetres for the current hour. */
  precipitation: z.number().finite().nullable(),
  isDay: z.boolean(),
  forecastPeriods: z.array(forecastPeriodSchema).max(500),
});

export type WeatherForecastPeriod = z.infer<typeof forecastPeriodSchema>;
export type WeatherSnapshot = z.infer<typeof weatherSnapshotSchema>;
export type WeatherTemperatureUnit = z.infer<typeof temperatureUnitSchema>;

export interface ProviderFetchInput {
  settings: WeatherSettings;
  timezone: string;
  fetcher: typeof fetch;
  now: number;
  lastModified: string | null;
}

export type ProviderFetchResult =
  | {
      notModified: true;
      expiresAt: number;
      lastModified: string | null;
    }
  | {
      notModified: false;
      snapshot: WeatherSnapshot;
      expiresAt: number;
      lastModified: string | null;
    };

const NWS = 'https://api.weather.gov';
const MET = 'https://api.met.no/weatherapi/locationforecast/2.0/compact';
/** The project's published support contact, used when the operator sets none. */
const DEFAULT_WEATHER_CONTACT = 'chezburbermerch@gmail.com';
const MET_MIN_INTERVAL_MS = 1000;
const NORDIC_CACHE_MS = 30 * 60_000;
const WORLD_CACHE_MS = 3 * 60 * 60_000;
const NWS_CACHE_MS = 30 * 60_000;
const NWS_MIN_INTERVAL_MS = 500;
const NWS_RETRY_MS = 5000;
const OPEN_METEO_CACHE_MS = 15 * 60_000;
const FOUR_DECIMALS = 4;

/** A stable, honest identity for every outbound weather request. */
export function weatherUserAgent(): string {
  let contact = (process.env.FCC_WEATHER_CONTACT ?? '').trim();
  if (!contact) {
    const publicUrl = (process.env.FCC_PUBLIC_URL ?? '').trim();
    if (/^https:\/\//.test(publicUrl) && !/localhost|127\.0\.0\.1|\[::1\]/i.test(publicUrl)) contact = publicUrl;
    else if (process.env.FCC_HTTPS_DOMAIN) contact = `https://${process.env.FCC_HTTPS_DOMAIN.trim()}`;
  }
  // MET Norway refuses reserved example domains (HTTP 403), and the old
  // sample contact used one. Fall back to the published project contact so a
  // copied sample setting cannot stop weather updates.
  const reservedExample = /(?:^|[\s@./])example\.(?:com|org|net)(?:[\s/)]|$)/i.test(contact)
    || /@(?:[^\s@]*\.)?example$/i.test(contact);
  contact = (reservedExample ? DEFAULT_WEATHER_CONTACT : contact || DEFAULT_WEATHER_CONTACT)
    .replace(/[\r\n]/g, ' ').slice(0, 200);
  return `FamilyCommandCenter/${APP_VERSION} (${contact})`;
}

export function openMeteoConfigured(): boolean {
  return Boolean(process.env.FCC_OPEN_METEO_API_KEY?.trim()) || process.env.FCC_OPEN_METEO_ALLOW_FREE === '1';
}

function providerHeaders(accept: string, lastModified: string | null): Record<string, string> {
  return {
    'User-Agent': weatherUserAgent(),
    Accept: accept,
    ...(lastModified ? { 'If-Modified-Since': lastModified } : {}),
  };
}

function timeoutSignal(): AbortSignal {
  return AbortSignal.timeout(6000);
}

async function readLimited(response: Response, limit = 512_000): Promise<string> {
  return readProviderText(response, limit);
}

function expiry(response: Response, now: number, minimumMs: number): number {
  const parsed = Date.parse(response.headers.get('expires') ?? '');
  return Math.max(now + minimumMs, Number.isFinite(parsed) ? parsed : 0);
}

function roundCoordinate(value: number): number {
  return Number(value.toFixed(FOUR_DECIMALS));
}

/** Approximate US coverage, including Alaska, Hawaii and the territories. */
export function isUnitedStates(latitude: number, longitude: number): boolean {
  return (
    (latitude >= 24 && latitude <= 49.1 && longitude >= -125 && longitude <= -66) ||
    (latitude >= 51 && latitude <= 72 && longitude >= -170 && longitude <= -129) ||
    (latitude >= 18 && latitude <= 23 && longitude >= -161 && longitude <= -154) ||
    (latitude >= 17 && latitude <= 19 && longitude >= -68 && longitude <= -64) ||
    (latitude >= 13 && latitude <= 21 && longitude >= 144 && longitude <= 146) ||
    (latitude >= -15 && latitude <= -13 && longitude >= -171 && longitude <= -169)
  );
}

/** The Nordic forecast updates hourly and requires a 30-minute cache. */
export function isNordic(latitude: number, longitude: number): boolean {
  return (
    (latitude >= 54 && latitude <= 72 && longitude >= -25 && longitude <= 32) ||
    (latitude >= 59 && latitude <= 84 && longitude >= -73 && longitude <= -11) ||
    (latitude >= 72 && latitude <= 84 && longitude >= -10 && longitude <= 35)
  );
}

/** MET Norway minimum cache time for a rounded location. */
export function metCacheMinimumMs(latitude: number, longitude: number): number {
  return isNordic(latitude, longitude) ? NORDIC_CACHE_MS : WORLD_CACHE_MS;
}

/* -------------------------------------------------------------------------- */
/* NWS                                                                        */
/* -------------------------------------------------------------------------- */

const nwsPointSchema = z.object({
  properties: z.object({
    forecast: z.string().url(),
    forecastHourly: z.string().url().nullable().optional(),
    timeZone: z.string().optional(),
  }),
});
const nwsForecastSchema = z.object({
  properties: z.object({
    periods: z
      .array(
        z.object({
          name: z.string(),
          startTime: z.string(),
          isDaytime: z.boolean(),
          temperature: z.number().finite(),
          temperatureUnit: z.enum(['F', 'C']),
          windSpeed: z.string().optional(),
          shortForecast: z.string(),
          probabilityOfPrecipitation: z.object({ value: z.number().nullable().optional() }).optional(),
        }),
      )
      .min(1)
      .max(500),
  }),
});

const nwsPointCache = new Map<string, { expires: number; forecastUrl: string; hourlyUrl: string | null }>();
let nwsNextRequest = 0;
let nwsQueue: Promise<void> = Promise.resolve();

function retryDelay(response: Response, fallbackMs: number): number {
  const header = response.headers.get('retry-after')?.trim();
  if (!header) return fallbackMs;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 30_000);
  const date = Date.parse(header);
  if (Number.isFinite(date)) return Math.min(Math.max(0, date - Date.now()), 30_000);
  return fallbackMs;
}

async function nwsFetch(url: string, init: RequestInit, fetcher: typeof fetch): Promise<Response> {
  const send = async () => {
    const response = await fetcher(url, init);
    if (response.status !== 429) return response;
    await response.body?.cancel().catch(() => undefined);
    const wait = retryDelay(response, NWS_RETRY_MS);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    return fetcher(url, init);
  };
  // Tests inject a fetcher; real traffic shares one queue across all locations
  // so one FCC server cannot burst past the public NWS rate limit.
  if (fetcher !== globalThis.fetch) return send();
  let release!: () => void;
  const previous = nwsQueue;
  nwsQueue = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  const wait = Math.max(0, nwsNextRequest - Date.now());
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  nwsNextRequest = Date.now() + NWS_MIN_INTERVAL_MS;
  try {
    return await send();
  } finally {
    release();
  }
}

/** A provider document must not turn the FCC server into an arbitrary URL fetcher. */
function nwsForecastUrl(value: string): string {
  const url = new URL(value);
  if (url.origin !== NWS || url.username || url.password || url.search || url.hash ||
      !/^\/gridpoints\/[A-Z0-9]+\/-?\d+,-?\d+\/forecast(?:\/hourly)?$/.test(url.pathname)) {
    throw new Error('Invalid NWS forecast URL');
  }
  return url.toString();
}

function nwsCode(text: string): number {
  const value = text.toLowerCase();
  if (value.includes('hail')) return 96;
  if (value.includes('thunder') || value.includes('tstorm')) return 95;
  if (value.includes('freezing') || value.includes('sleet')) return 66;
  if (value.includes('snow') || value.includes('flurr')) return 71;
  if (value.includes('drizzle')) return 51;
  if (value.includes('rain') || value.includes('shower')) return 61;
  if (value.includes('fog') || value.includes('mist')) return 45;
  if (value.includes('partly') || value.includes('mostly sunny') || value.includes('mostly clear')) return 2;
  if (value.includes('cloud') || value.includes('overcast')) return 3;
  if (value.includes('sunny') || value.includes('clear')) return 0;
  return 3;
}

function nwsWindKph(value: string | undefined): number | null {
  if (!value) return null;
  if (/calm/i.test(value)) return 0;
  const number = Number(/(\d+(?:\.\d+)?)/.exec(value)?.[1]);
  return Number.isFinite(number) ? number * 1.609344 : null;
}

function nwsForecastPeriods(
  periods: z.infer<typeof nwsForecastSchema>['properties']['periods'],
): WeatherForecastPeriod[] {
  return periods.map((period) => ({
    time: new Date(period.startTime).toISOString(),
    temperature: period.temperature,
    unit: period.temperatureUnit === 'F' ? 'fahrenheit' : 'celsius',
    code: nwsCode(period.shortForecast),
    isDaytime: period.isDaytime,
  }));
}

async function fetchNws(input: ProviderFetchInput): Promise<ProviderFetchResult> {
  const { settings, fetcher, now, lastModified } = input;
  if (settings.latitude === null || settings.longitude === null) throw new Error('Weather location is not set');
  const latitude = roundCoordinate(settings.latitude);
  const longitude = roundCoordinate(settings.longitude);
  const pointKey = `${latitude},${longitude}`;
  let point = nwsPointCache.get(pointKey);
  if (!point || point.expires <= now) {
    const response = await nwsFetch(`${NWS}/points/${latitude},${longitude}`, {
      headers: providerHeaders('application/geo+json', null),
      signal: timeoutSignal(),
      redirect: 'error',
    }, fetcher);
    if (!response.ok) throw new Error(`NWS points unavailable (${response.status})`);
    const parsed = nwsPointSchema.parse(JSON.parse(await readLimited(response)));
    point = {
      expires: now + 24 * 60 * 60_000,
      forecastUrl: nwsForecastUrl(parsed.properties.forecast),
      hourlyUrl: parsed.properties.forecastHourly ? nwsForecastUrl(parsed.properties.forecastHourly) : null,
    };
    nwsPointCache.set(pointKey, point);
  }

  // Prefer the hourly forecast: its first period is the current hour, while the
  // daily first period is labelled Today/Tonight and carries that period's
  // high/low rather than a current reading. The hourly periods also cover more
  // than three days, so the same response supplies the three-day strip and no
  // second provider request is needed.
  const forecastUrl = point.hourlyUrl ?? point.forecastUrl;
  const response = await nwsFetch(forecastUrl, {
    headers: providerHeaders('application/geo+json', lastModified),
    signal: timeoutSignal(),
    redirect: 'error',
  }, fetcher);
  const expiresAt = expiry(response, now, NWS_CACHE_MS);
  if (response.status === 304) {
    return { notModified: true, expiresAt, lastModified: response.headers.get('last-modified') ?? lastModified };
  }
  if (!response.ok) throw new Error(`NWS forecast unavailable (${response.status})`);
  const parsed = nwsForecastSchema.parse(JSON.parse(await readLimited(response)));
  const periods = parsed.properties.periods;
  const currentPeriod = periods[0];
  return {
    notModified: false,
    expiresAt,
    lastModified: response.headers.get('last-modified') ?? lastModified,
    snapshot: {
      provider: 'nws',
      temperature: currentPeriod.temperature,
      temperatureUnit: currentPeriod.temperatureUnit === 'F' ? 'fahrenheit' : 'celsius',
      code: nwsCode(currentPeriod.shortForecast),
      windSpeed: nwsWindKph(currentPeriod.windSpeed),
      precipitation: null,
      isDay: currentPeriod.isDaytime,
      forecastPeriods: nwsForecastPeriods(periods),
    },
  };
}

/* -------------------------------------------------------------------------- */
/* MET Norway                                                                 */
/* -------------------------------------------------------------------------- */

const metSchema = z.object({
  properties: z.object({
    timeseries: z
      .array(
        z.object({
          time: z.string(),
          data: z.object({
            instant: z.object({
              details: z.object({
                air_temperature: z.number().finite(),
                wind_speed: z.number().finite().optional(),
              }),
            }),
            next_1_hours: z
              .object({
                summary: z.object({ symbol_code: z.string() }),
                details: z.object({ precipitation_amount: z.number().finite().optional() }).optional(),
              })
              .optional(),
            next_6_hours: z.object({ summary: z.object({ symbol_code: z.string() }) }).optional(),
            next_12_hours: z.object({ summary: z.object({ symbol_code: z.string() }) }).optional(),
          }),
        }),
      )
      .min(1)
      .max(500),
  }),
});

let metNextRequest = 0;
let metQueue: Promise<void> = Promise.resolve();

async function metRequest(url: string, init: RequestInit, fetcher: typeof fetch): Promise<Response> {
  // Tests and embedded callers inject a fetcher. Real traffic is serialized so
  // one FCC server cannot burst above MET's 20 requests/second collective cap.
  if (fetcher !== globalThis.fetch) return fetcher(url, init);
  let release!: () => void;
  const previous = metQueue;
  metQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  const wait = Math.max(0, metNextRequest - Date.now());
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  metNextRequest = Date.now() + MET_MIN_INTERVAL_MS;
  try {
    return await fetcher(url, init);
  } finally {
    release();
  }
}

function metCode(symbol: string): number {
  const value = symbol.toLowerCase();
  if (value.includes('hail')) return 96;
  if (value.includes('thunder')) return 95;
  if (value.includes('sleet')) return value.includes('heavy') ? 67 : 66;
  if (value.includes('snow')) return value.includes('heavy') ? 75 : value.includes('light') ? 71 : 73;
  if (value.includes('drizzle')) return 51;
  if (value.includes('rain')) return value.includes('heavy') ? 65 : value.includes('light') ? 61 : 61;
  if (value.includes('fog')) return 45;
  if (value.includes('partlycloudy')) return 2;
  if (value.includes('cloudy')) return 3;
  if (value.includes('fair')) return 1;
  if (value.includes('clearsky')) return 0;
  return 3;
}

function metIsDay(symbol: string, fallback: boolean): boolean {
  if (symbol.endsWith('_night')) return false;
  if (symbol.endsWith('_day') || symbol.endsWith('_polartwilight')) return true;
  return fallback;
}

function metSymbol(entry: z.infer<typeof metSchema>['properties']['timeseries'][number]): string {
  return entry.data.next_1_hours?.summary.symbol_code ?? entry.data.next_6_hours?.summary.symbol_code ?? entry.data.next_12_hours?.summary.symbol_code ?? 'cloudy';
}

function metForecastPeriods(
  timeseries: z.infer<typeof metSchema>['properties']['timeseries'],
): WeatherForecastPeriod[] {
  return timeseries.map((entry) => ({
    time: new Date(entry.time).toISOString(),
    temperature: entry.data.instant.details.air_temperature,
    unit: 'celsius',
    code: metCode(metSymbol(entry)),
  }));
}

async function fetchMetNo(input: ProviderFetchInput): Promise<ProviderFetchResult> {
  const { settings, fetcher, now, lastModified } = input;
  if (settings.latitude === null || settings.longitude === null) throw new Error('Weather location is not set');
  const latitude = roundCoordinate(settings.latitude);
  const longitude = roundCoordinate(settings.longitude);
  const url = new URL(MET);
  url.search = new URLSearchParams({ lat: String(latitude), lon: String(longitude) }).toString();
  const response = await metRequest(url.toString(), {
    headers: providerHeaders('application/json', lastModified),
    signal: timeoutSignal(),
    redirect: 'error',
  }, fetcher);
  const minimumCache = metCacheMinimumMs(settings.latitude, settings.longitude);
  const expiresAt = expiry(response, now, minimumCache);
  if (response.status === 304) {
    return { notModified: true, expiresAt, lastModified: response.headers.get('last-modified') ?? lastModified };
  }
  if (!response.ok) throw new Error(`MET Norway unavailable (${response.status})`);
  let parsed: z.infer<typeof metSchema>;
  try {
    parsed = metSchema.parse(JSON.parse(await readLimited(response)));
  } catch {
    // Keep the response's later Expires time even when its body is broken, so
    // a bad reply cannot trigger a retry sooner than a good one.
    throw Object.assign(new Error('MET Norway response is invalid'), { expiresAt });
  }
  const timeseries = parsed.properties.timeseries;
  const first = timeseries[0];
  const firstSymbol = metSymbol(first);
  const daylight = solarAltitude(now, settings.latitude, settings.longitude) > -0.833;
  return {
    notModified: false,
    expiresAt,
    lastModified: response.headers.get('last-modified') ?? lastModified,
    snapshot: {
      provider: 'metno',
      temperature: first.data.instant.details.air_temperature,
      temperatureUnit: 'celsius',
      code: metCode(firstSymbol),
      windSpeed: first.data.instant.details.wind_speed === undefined ? null : first.data.instant.details.wind_speed * 3.6,
      precipitation: first.data.next_1_hours?.details?.precipitation_amount ?? null,
      isDay: metIsDay(firstSymbol, daylight),
      forecastPeriods: metForecastPeriods(timeseries),
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Open-Meteo (optional)                                                      */
/* -------------------------------------------------------------------------- */

const openMeteoTimeSchema = z.union([z.string(), z.number().finite()]);
const openMeteoSchema = z.object({
  current: z.object({
    temperature_2m: z.number().finite(),
    weather_code: z.number().int(),
    wind_speed_10m: z.number().finite().optional(),
    precipitation: z.number().finite().optional(),
    is_day: z.number().int().optional(),
  }),
  hourly: z.object({
    time: z.array(openMeteoTimeSchema).max(500),
    temperature_2m: z.array(z.number().finite()).max(500),
    weather_code: z.array(z.number().int()).max(500),
  }),
});

function openMeteoInstant(value: string | number): string {
  const timestamp = typeof value === 'number'
    ? value * 1000
    : /^\d+$/.test(value)
      ? Number(value) * 1000
      : Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value}Z`);
  if (!Number.isFinite(timestamp)) throw new Error('Open-Meteo response has an invalid timestamp');
  return new Date(timestamp).toISOString();
}

async function fetchOpenMeteo(input: ProviderFetchInput): Promise<ProviderFetchResult> {
  const { settings, fetcher, now, lastModified } = input;
  if (settings.latitude === null || settings.longitude === null) throw new Error('Weather location is not set');
  const apiKey = process.env.FCC_OPEN_METEO_API_KEY?.trim();
  const allowFree = process.env.FCC_OPEN_METEO_ALLOW_FREE === '1';
  if (!apiKey && !allowFree) throw new Error('Open-Meteo commercial key is not configured');
  const url = new URL(apiKey ? 'https://customer-api.open-meteo.com/v1/forecast' : 'https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: String(settings.latitude),
    longitude: String(settings.longitude),
    current: 'temperature_2m,weather_code,wind_speed_10m,precipitation,is_day',
    hourly: 'temperature_2m,weather_code',
    forecast_days: '4',
    temperature_unit: settings.units,
    wind_speed_unit: 'kmh',
    precipitation_unit: 'mm',
    timezone: 'GMT',
    timeformat: 'unixtime',
    ...(apiKey ? { apikey: apiKey } : {}),
  }).toString();
  const response = await fetcher(url, {
    headers: providerHeaders('application/json', lastModified),
    signal: timeoutSignal(),
    redirect: 'error',
  });
  const expiresAt = expiry(response, now, OPEN_METEO_CACHE_MS);
  if (response.status === 304) {
    return { notModified: true, expiresAt, lastModified: response.headers.get('last-modified') ?? lastModified };
  }
  if (!response.ok) throw new Error(`Open-Meteo unavailable (${response.status})`);
  const parsed = openMeteoSchema.parse(JSON.parse(await readLimited(response)));
  const current = parsed.current;
  const forecastPeriods = parsed.hourly.time.flatMap((time, index) => {
    const temperature = parsed.hourly.temperature_2m[index];
    if (temperature === undefined) return [];
    return [{
      time: openMeteoInstant(time),
      temperature,
      unit: settings.units,
      code: parsed.hourly.weather_code[index] ?? 0,
    }];
  });
  return {
    notModified: false,
    expiresAt,
    lastModified: response.headers.get('last-modified') ?? lastModified,
    snapshot: {
      provider: 'open-meteo',
      temperature: current.temperature_2m,
      temperatureUnit: settings.units,
      code: current.weather_code,
      windSpeed: current.wind_speed_10m ?? null,
      precipitation: current.precipitation ?? null,
      isDay: current.is_day !== undefined ? current.is_day === 1 : true,
      forecastPeriods,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Selection                                                                  */
/* -------------------------------------------------------------------------- */

export function preferredProviders(settings: WeatherSettings): WeatherProviderId[] {
  const automatic: WeatherProviderId[] = settings.latitude !== null && settings.longitude !== null && isUnitedStates(settings.latitude, settings.longitude)
    ? ['nws', 'metno']
    : ['metno'];
  if (settings.provider === 'nws') return ['nws', 'metno'];
  if (settings.provider === 'metno') return ['metno'];
  if (settings.provider === 'open-meteo') return ['open-meteo', ...automatic];
  return automatic;
}

export function fetchWeatherProvider(
  id: WeatherProviderId,
  input: ProviderFetchInput,
): Promise<ProviderFetchResult> {
  if (id === 'nws') return fetchNws(input);
  if (id === 'metno') return fetchMetNo(input);
  return fetchOpenMeteo(input);
}

/** Tests only: clear the in-memory NWS point cache and MET queue. */
export function resetWeatherProviderState(): void {
  nwsPointCache.clear();
  nwsNextRequest = 0;
  nwsQueue = Promise.resolve();
  metNextRequest = 0;
  metQueue = Promise.resolve();
}
