import { z } from 'zod';
import { get,run } from '../db.js';
import { localDate, zonedParts } from '../lib/time.js';
import {
  DEFAULT_WEATHER,
  conditionFor,
  daylitPhase,
  weatherImage,
  type WeatherSettings,
  type WeatherData,
  type DayPhase,
} from '../../shared/display-visuals.js';
import { solarAltitude, solarTimes } from './solar.js';
import {
  WEATHER_PROVIDERS,
  fetchWeatherProvider,
  isNordic,
  preferredProviders,
  type WeatherProviderId,
  type WeatherSnapshot,
} from './weather-providers.js';

const snapshotSchema = z.object({
  provider: z.enum(['nws','metno','open-meteo']),
  fallback: z.boolean(),
  temperature: z.number().finite(),
  code: z.number().int(),
  windSpeed: z.number().finite().nullable(),
  precipitation: z.number().finite().nullable(),
  isDay: z.boolean(),
  forecast: z.array(z.object({
    date: z.string(),
    low: z.number().finite(),
    high: z.number().finite(),
    code: z.number().int(),
  })).max(3),
});
const active = new Map<string, Promise<void>>();

export function phaseFor(now: number, day: string, timezone: string, latitude: number | null, longitude: number | null) {
  if (latitude === null || longitude === null) {
    const hour = zonedParts(new Date(now), timezone).hour;
    return { phase: (hour < 6 || hour >= 21 ? 'night' : hour < 8 ? 'dawn' : hour >= 18 ? 'dusk' : 'day') as DayPhase, sunrise: null, sunset: null };
  }
  const times = solarTimes(day, timezone, latitude, longitude), window = 45 * 60000;
  const phase: DayPhase = times.sunrise !== null && Math.abs(now - times.sunrise) < window ? 'dawn'
    : times.sunset !== null && Math.abs(now - times.sunset) < window ? 'dusk'
      : solarAltitude(now, latitude, longitude) > -0.833 ? 'day' : 'night';
  return {
    phase,
    sunrise: times.sunrise === null ? null : new Date(times.sunrise).toISOString(),
    sunset: times.sunset === null ? null : new Date(times.sunset).toISOString(),
  };
}

type CacheRow = {
  payload: string;
  updated_at: number;
  attempt_at: number;
  refresh_at: number;
  expires_at: number;
  provider: string;
  last_modified: string | null;
};

function cacheKey(config: WeatherSettings, timezone: string): string {
  return JSON.stringify([
    config.provider ?? 'auto',
    config.latitude === null ? null : Number(config.latitude.toFixed(4)),
    config.longitude === null ? null : Number(config.longitude.toFixed(4)),
    config.units,
    timezone,
  ]);
}

function readCache(key: string): CacheRow | undefined {
  return get<CacheRow>('SELECT * FROM display_weather_cache WHERE location_key=?', key);
}

function refreshDelay(provider: WeatherProviderId, latitude: number | null, longitude: number | null): number {
  // Expiration is a minimum, not a metronome. A random pause after it keeps
  // many FCC servers from asking the same provider at the same minute.
  const base = provider === 'metno' && latitude !== null && longitude !== null && isNordic(latitude, longitude) ? 5 : 10;
  return Math.floor(Math.random() * base * 60_000);
}

function attributionFor(provider: WeatherProviderId): {
  attribution: string;
  attributionUrl: string;
  attributionLicense: string;
  attributionLicenseUrl: string;
  providerLabel: string;
} {
  const info = WEATHER_PROVIDERS[provider];
  return {
    attribution: `${info.name} (${info.license})`,
    attributionUrl: info.url,
    attributionLicense: info.license,
    attributionLicenseUrl: info.licenseUrl,
    providerLabel: info.name,
  };
}

/**
 * Read weather for one household. The database cache is shared by every
 * browser, TV and kiosk that uses this server. Only one refresh runs for a
 * location/provider key at a time, even when several screens ask at once.
 */
export async function currentWeather(
  options: WeatherSettings | undefined,
  timezone: string,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<WeatherData> {
  const config = { ...DEFAULT_WEATHER, ...(options ?? {}) };
  const day = localDate(new Date(now), timezone);
  const solar = phaseFor(now, day, timezone, config.latitude, config.longitude);
  const preferred = preferredProviders(config);
  const key = cacheKey(config, timezone);
  let cached = readCache(key);
  const ongoing = config.enabled ? active.get(key) : undefined;
  if (ongoing) {
    await ongoing;
    cached = readCache(key);
  }

  const hasLocation = config.latitude !== null && config.longitude !== null;
  // An empty row can exist after a failed first fetch. Honour its retry time
  // too; otherwise every screen poll would retry a provider that is down and
  // could exceed the shared NWS/MET limits.
  const staleRefresh = !cached || now >= cached.refresh_at;
  if (config.enabled && hasLocation && staleRefresh) {
    let work = active.get(key);
    if (!work) {
      run(
        `INSERT INTO display_weather_cache(location_key,payload,updated_at,attempt_at,refresh_at,expires_at,provider,last_modified)
         VALUES(?,?,?,?,?,?,?,?)
         ON CONFLICT(location_key) DO UPDATE SET attempt_at=excluded.attempt_at, refresh_at=excluded.refresh_at`,
        key, cached?.payload ?? '', cached?.updated_at ?? 0, now, now + 5 * 60_000, cached?.expires_at ?? 0, cached?.provider ?? '', cached?.last_modified ?? null,
      );
      work = Promise.resolve().then(async () => {
        let lastModified: string | null = null;
        for (let index = 0; index < preferred.length; index += 1) {
          const provider = preferred[index];
          lastModified = cached?.provider === provider ? cached.last_modified : null;
          try {
            const result = await fetchWeatherProvider(provider, {
              settings: config,
              timezone,
              fetcher,
              now,
              lastModified,
            });
            if (result.notModified) {
              // A 304 is useful only for the provider and valid body whose
              // validator we actually sent. An unsolicited 304 must not make
              // an empty/corrupt cache look freshly refreshed for hours.
              if (!lastModified || cached?.provider !== provider || !cached.payload ||
                  !snapshotSchema.safeParse(JSON.parse(cached.payload)).success) {
                throw new Error('Weather provider returned 304 without a usable cache');
              }
              run(
                `UPDATE display_weather_cache SET expires_at=?,refresh_at=?,attempt_at=?,updated_at=?,last_modified=? WHERE location_key=?`,
                result.expiresAt, result.expiresAt + refreshDelay(provider, config.latitude, config.longitude), now, now, result.lastModified, key,
              );
              return;
            }
            const snapshot: WeatherSnapshot = { ...result.snapshot, fallback: index > 0 };
            run(
              `UPDATE display_weather_cache
               SET payload=?,updated_at=?,attempt_at=?,refresh_at=?,expires_at=?,provider=?,last_modified=?
               WHERE location_key=?`,
              JSON.stringify(snapshot), now, now, result.expiresAt + refreshDelay(provider, config.latitude, config.longitude), result.expiresAt, provider, result.lastModified, key,
            );
            return;
          } catch {
            // Keep trying the next free provider, then keep the last snapshot.
          }
        }
        // Keep the last successful snapshot. Retry after a short random pause.
        const fallbackProvider = preferred[preferred.length - 1] ?? 'metno';
        run(
          `UPDATE display_weather_cache SET attempt_at=?,refresh_at=? WHERE location_key=?`,
          now, now + 5 * 60_000 + refreshDelay(fallbackProvider, config.latitude, config.longitude), key,
        );
      }).finally(() => active.delete(key));
      active.set(key, work);
    }
    await work;
    cached = readCache(key);
  }

  let snapshot: WeatherSnapshot | null = null;
  if (config.enabled && cached?.payload && now - cached.updated_at < 24 * 60 * 60_000) {
    try {
      snapshot = snapshotSchema.parse(JSON.parse(cached.payload));
    } catch {
      // An older or corrupt cache row is ignored. The next refresh replaces it.
    }
  }
  const provider = snapshot?.provider ?? preferred[0] ?? 'metno';
  const credit = attributionFor(provider);
  const condition = conditionFor(snapshot?.code ?? null);
  const stale = !snapshot || (cached
    ? cached.expires_at > 0
      ? now > cached.expires_at
      : now - cached.updated_at > 30 * 60_000
    : true);
  return {
    enabled: config.enabled,
    available: Boolean(snapshot),
    stale,
    condition,
    ...solar,
    image: weatherImage(condition, solar.phase),
    temperature: snapshot?.temperature ?? null,
    units: config.units,
    windSpeed: snapshot?.windSpeed ?? null,
    precipitation: snapshot?.precipitation ?? null,
    isDay: snapshot?.isDay ?? daylitPhase(solar.phase),
    updatedAt: snapshot && cached ? new Date(cached.updated_at).toISOString() : null,
    expiresAt: snapshot && cached && cached.expires_at > 0 ? new Date(cached.expires_at).toISOString() : null,
    provider,
    providerLabel: credit.providerLabel,
    fallback: snapshot?.fallback ?? false,
    attribution: credit.attribution,
    attributionUrl: credit.attributionUrl,
    attributionLicense: credit.attributionLicense,
    attributionLicenseUrl: credit.attributionLicenseUrl,
    forecast: snapshot?.forecast ?? [],
  };
}
