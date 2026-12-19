import { sceneImageUrl } from './scene-packs.js';
import { get,run } from '../db.js';
import { localDate, zonedParts } from '../lib/time.js';
import {
  DEFAULT_WEATHER,
  WEATHER_MODIFICATION_NOTICE,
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
  metCacheMinimumMs,
  preferredProviders,
  weatherSnapshotSchema,
  type WeatherProviderId,
  type WeatherSnapshot,
  type WeatherTemperatureUnit,
} from './weather-providers.js';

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
  location_key: string;
  payload: string;
  updated_at: number;
  attempt_at: number;
  refresh_at: number;
  expires_at: number;
  provider: string;
  last_modified: string | null;
};

/** One cache row per rounded location, independent of preference, units and timezone. */
function cacheKey(config: WeatherSettings): string {
  return JSON.stringify([
    config.latitude === null ? null : Number(config.latitude.toFixed(4)),
    config.longitude === null ? null : Number(config.longitude.toFixed(4)),
  ]);
}

function readCache(key: string): CacheRow | undefined {
  return get<CacheRow>('SELECT * FROM display_weather_cache WHERE location_key=?', key);
}

function readSnapshot(cached: CacheRow | undefined): WeatherSnapshot | null {
  if (!cached?.payload) return null;
  try {
    return weatherSnapshotSchema.parse(JSON.parse(cached.payload));
  } catch {
    // A corrupt or old cache row is ignored until the next refresh.
    return null;
  }
}

function convertTemperature(value: number, from: WeatherTemperatureUnit, to: WeatherTemperatureUnit): number {
  if (from === to) return value;
  return from === 'fahrenheit' ? (value - 32) * (5 / 9) : value * (9 / 5) + 32;
}

function forecastFor(snapshot: WeatherSnapshot, timezone: string, units: WeatherTemperatureUnit): WeatherData['forecast'] {
  const days = new Map<string, { low: number; high: number; code: number }>();
  for (const period of snapshot.forecastPeriods) {
    const date = localDate(new Date(period.time), timezone);
    const temperature = convertTemperature(period.temperature, period.unit, units);
    const current = days.get(date);
    if (!current) {
      days.set(date, { low: temperature, high: temperature, code: period.code });
    } else {
      current.low = Math.min(current.low, temperature);
      current.high = Math.max(current.high, temperature);
      if (period.isDaytime) current.code = period.code;
    }
  }
  return [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(0, 3)
    .map(([date, value]) => ({ date, ...value }));
}

type MetGate = { key: string; minimumMs: number };

function metGateFor(config: WeatherSettings): MetGate | null {
  if (config.latitude === null || config.longitude === null) return null;
  return {
    key: `weather_met_gate:${Number(config.latitude.toFixed(4))},${Number(config.longitude.toFixed(4))}`,
    minimumMs: metCacheMinimumMs(config.latitude, config.longitude),
  };
}

function readMetGate(key: string): number {
  const row = get<{ value: string }>('SELECT value FROM meta WHERE key=?', key);
  const value = Number(row?.value);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function writeMetGate(key: string, at: number): void {
  run(
    'INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
    key,
    String(Math.floor(at)),
  );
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
    attribution: `${info.name} (${info.license}) · ${WEATHER_MODIFICATION_NOTICE}`,
    attributionUrl: info.url,
    attributionLicense: info.license,
    attributionLicenseUrl: info.licenseUrl,
    providerLabel: info.name,
  };
}

export interface WeatherDiagnostics {
  enabled: boolean;
  configuredProvider: WeatherSettings['provider'];
  preferredProviders: WeatherProviderId[];
  activeProvider: WeatherProviderId | null;
  activeProviderLabel: string | null;
  lastProvider: WeatherProviderId | null;
  lastProviderLabel: string | null;
  fallback: boolean;
  lastFallback: boolean;
  available: boolean;
  stale: boolean;
  lastSuccessfulUpdate: string | null;
  expiresAt: string | null;
  nextRefreshAt: string | null;
  lastAttemptAt: string | null;
  attribution: string;
  attributionUrl: string;
  attributionLicense: string;
  attributionLicenseUrl: string;
}

/**
 * Report the provider and last successful update from the shared cache without
 * making a network request. Diagnostics must never prolong a provider outage.
 */
export function weatherDiagnostics(
  options: WeatherSettings | undefined,
  _timezone: string,
  now = Date.now(),
): WeatherDiagnostics {
  const config = { ...DEFAULT_WEATHER, ...(options ?? {}) };
  const preferred = preferredProviders(config);
  const cached = readCache(cacheKey(config));
  const lastSnapshot = readSnapshot(cached);
  const hasLast = Boolean(lastSnapshot && cached && cached.updated_at > 0);
  const compatible = Boolean(lastSnapshot && preferred.includes(lastSnapshot.provider));
  const usable = Boolean(
    config.enabled && hasLast && compatible &&
    now - cached!.updated_at < 24 * 60 * 60_000,
  );
  const activeProvider = usable ? lastSnapshot!.provider : null;
  const lastProvider = hasLast ? lastSnapshot!.provider : null;
  const activeCredit = activeProvider ? attributionFor(activeProvider) : null;
  const lastCredit = lastProvider ? attributionFor(lastProvider) : null;
  const credit = activeCredit ?? lastCredit ?? attributionFor(preferred[0] ?? 'metno');
  const lastSuccessfulUpdate = hasLast ? new Date(cached!.updated_at).toISOString() : null;
  const stale = !usable || !cached || (cached.expires_at > 0
    ? now > cached.expires_at
    : now - cached.updated_at > 30 * 60_000);
  return {
    enabled: config.enabled,
    configuredProvider: config.provider ?? 'auto',
    preferredProviders: preferred,
    activeProvider,
    activeProviderLabel: activeCredit?.providerLabel ?? null,
    lastProvider,
    lastProviderLabel: lastCredit?.providerLabel ?? null,
    fallback: usable && preferred.indexOf(lastSnapshot!.provider) > 0,
    lastFallback: hasLast && preferred.indexOf(lastSnapshot!.provider) > 0,
    available: usable,
    stale,
    lastSuccessfulUpdate,
    expiresAt: usable && cached && cached.expires_at > 0 ? new Date(cached.expires_at).toISOString() : null,
    nextRefreshAt: cached && cached.refresh_at > 0 ? new Date(cached.refresh_at).toISOString() : null,
    lastAttemptAt: cached && cached.attempt_at > 0 ? new Date(cached.attempt_at).toISOString() : null,
    attribution: credit.attribution,
    attributionUrl: credit.attributionUrl,
    attributionLicense: credit.attributionLicense,
    attributionLicenseUrl: credit.attributionLicenseUrl,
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
  const key = cacheKey(config);
  const hasLocation = config.latitude !== null && config.longitude !== null;
  let cached = readCache(key);
  const ongoing = config.enabled ? active.get(key) : undefined;
  if (ongoing) {
    await ongoing;
    cached = readCache(key);
  }

  // An empty row can exist after a failed first fetch, and a row can hold a
  // provider that the current override no longer allows. Honour an empty row's
  // retry time; otherwise every screen poll would retry a provider that is down.
  const cachedSnapshot = readSnapshot(cached);
  const cachedProviderAllowed = Boolean(cachedSnapshot && preferred.includes(cachedSnapshot.provider));
  const staleRefresh = !cached || !cachedSnapshot || !cachedProviderAllowed || now >= cached.refresh_at;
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
        let gateWaitUntil = 0;
        const metGate = metGateFor(config);
        for (let index = 0; index < preferred.length; index += 1) {
          const provider = preferred[index];
          lastModified = cached?.provider === provider ? cached.last_modified : null;
          // MET Norway's cache rule is per rounded location. Keep its gate in
          // SQLite so setting changes and restarts cannot ask again too soon,
          // even after a failed or malformed reply.
          const gate = provider === 'metno' ? metGate : null;
          if (gate) {
            const allowedAt = readMetGate(gate.key);
            if (now < allowedAt) {
              gateWaitUntil = Math.max(gateWaitUntil, allowedAt);
              continue;
            }
          }
          try {
            const attemptUntil = gate ? now + gate.minimumMs : 0;
            if (gate) writeMetGate(gate.key, attemptUntil);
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
              if (!lastModified || cached?.provider !== provider || !readSnapshot(cached)) {
                throw new Error('Weather provider returned 304 without a usable cache');
              }
              if (gate) writeMetGate(gate.key, result.expiresAt);
              run(
                `UPDATE display_weather_cache SET expires_at=?,refresh_at=?,attempt_at=?,updated_at=?,last_modified=? WHERE location_key=?`,
                result.expiresAt, result.expiresAt + refreshDelay(provider, config.latitude, config.longitude), now, now, result.lastModified, key,
              );
              return;
            }
            if (gate) writeMetGate(gate.key, result.expiresAt);
            run(
              `UPDATE display_weather_cache
               SET payload=?,updated_at=?,attempt_at=?,refresh_at=?,expires_at=?,provider=?,last_modified=?
               WHERE location_key=?`,
              JSON.stringify(result.snapshot), now, now, result.expiresAt + refreshDelay(provider, config.latitude, config.longitude), result.expiresAt, provider, result.lastModified, key,
            );
            return;
          } catch (failure) {
            if (gate) {
              const attemptUntil = now + gate.minimumMs;
              const announced = (failure as { expiresAt?: unknown } | null)?.expiresAt;
              const gateUntil = typeof announced === 'number' && Number.isFinite(announced)
                ? Math.max(attemptUntil, announced)
                : attemptUntil;
              if (gateUntil > attemptUntil) writeMetGate(gate.key, gateUntil);
              gateWaitUntil = Math.max(gateWaitUntil, gateUntil);
            }
            // Keep trying the next free provider, then keep the last snapshot.
          }
        }
        // Keep the last successful snapshot. Retry after a short random pause,
        // but never before a blocked MET location gate opens.
        const fallbackProvider = preferred[preferred.length - 1] ?? 'metno';
        const retryAt = now + 5 * 60_000 + refreshDelay(fallbackProvider, config.latitude, config.longitude);
        const nextRefresh = gateWaitUntil > retryAt
          ? gateWaitUntil + refreshDelay('metno', config.latitude, config.longitude)
          : retryAt;
        run(
          `UPDATE display_weather_cache SET attempt_at=?,refresh_at=? WHERE location_key=?`,
          now, nextRefresh, key,
        );
      }).finally(() => active.delete(key));
      active.set(key, work);
    }
    await work;
    cached = readCache(key);
  }

  const lastSnapshot = readSnapshot(cached);
  const hasLast = Boolean(lastSnapshot && cached && cached.updated_at > 0);
  const compatible = Boolean(lastSnapshot && preferred.includes(lastSnapshot.provider));
  const usable = Boolean(
    config.enabled && hasLast && compatible && now - cached!.updated_at < 24 * 60 * 60_000,
  );
  const snapshot = usable ? lastSnapshot : null;
  const provider = (snapshot ?? lastSnapshot)?.provider ?? preferred[0] ?? 'metno';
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
    image: sceneImageUrl(condition, solar.phase, config.effects) ?? weatherImage(condition, solar.phase),
    temperature: snapshot ? convertTemperature(snapshot.temperature, snapshot.temperatureUnit, config.units) : null,
    units: config.units,
    windSpeed: snapshot?.windSpeed ?? null,
    precipitation: snapshot?.precipitation ?? null,
    isDay: snapshot?.isDay ?? daylitPhase(solar.phase),
    updatedAt: snapshot && cached ? new Date(cached.updated_at).toISOString() : null,
    expiresAt: snapshot && cached && cached.expires_at > 0 ? new Date(cached.expires_at).toISOString() : null,
    provider,
    providerLabel: credit.providerLabel,
    fallback: Boolean((snapshot ?? lastSnapshot) && preferred.indexOf((snapshot ?? lastSnapshot)!.provider) > 0),
    attribution: credit.attribution,
    attributionUrl: credit.attributionUrl,
    attributionLicense: credit.attributionLicense,
    attributionLicenseUrl: credit.attributionLicenseUrl,
    forecast: snapshot ? forecastFor(snapshot, timezone, config.units) : [],
  };
}
