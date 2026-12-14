import { z } from 'zod';
import { ApiError } from '../lib/http.js';
import { weatherUserAgent } from './weather-providers.js';
import { readProviderText } from '../lib/provider-response.js';

const locationSchema = z.object({
  place_id: z.number().int(),
  display_name: z.string().min(1).max(300),
  lat: z.string(),
  lon: z.string(),
});
const resultsSchema = z.array(locationSchema).max(10);
export type WeatherLocation = { id: number; label: string; latitude: number; longitude: number };

/**
 * Location lookup uses OpenStreetMap's Nominatim service. It needs no account,
 * but its public service allows at most one request per second and requires an
 * identifying User-Agent. Manual setup searches are cached for a day.
 */
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';

function geocodingEndpoint(): URL {
  // Public Nominatim's aggregate application limit cannot be enforced by
  // independent household servers. The operator must deliberately opt in or
  // configure a compatible service they are entitled to use.
  const configured = process.env.FCC_GEOCODING_URL?.trim();
  let url: URL;
  try { url = new URL(configured || NOMINATIM); }
  catch {
    throw new ApiError(503, 'location_provider_not_configured', 'FCC_GEOCODING_URL is invalid. Configure a Nominatim-compatible search endpoint, or enter coordinates under Advanced.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new ApiError(503, 'location_provider_not_configured', 'Configure FCC_GEOCODING_URL with a Nominatim-compatible search endpoint, or enter coordinates under Advanced.');
  }
  if (url.hostname.replace(/\.$/, '') === 'nominatim.openstreetmap.org' && process.env.FCC_NOMINATIM_ALLOW_PUBLIC !== '1') {
    throw new ApiError(503, 'location_provider_not_configured', 'Location search needs an operator-configured FCC_GEOCODING_URL. Public Nominatim requires explicit FCC_NOMINATIM_ALLOW_PUBLIC=1 opt-in and compliance with its shared usage policy. You can enter coordinates under Advanced.');
  }
  return url;
}
const cache = new Map<string, { expires: number; results: WeatherLocation[] }>();
const pending = new Map<string, Promise<WeatherLocation[]>>();
let nextSearch = 0;

export async function searchWeatherLocations(
  query: string,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<WeatherLocation[]> {
  const name = query.trim();
  if (name.length < 2 || name.length > 120) throw new ApiError(400, 'invalid_location', 'Enter a city or ZIP/postal code (2–120 characters).');
  const endpoint = geocodingEndpoint();
  const key = `${endpoint.toString()}\n${name.toLocaleLowerCase('en-US')}`;
  const hit = cache.get(key);
  if (hit && hit.expires > now) return hit.results;
  const existing = pending.get(key);
  if (existing) return existing;
  if (now < nextSearch) throw new ApiError(429, 'location_search_busy', 'Wait a moment before searching again.');
  nextSearch = now + 1000;
  const work = Promise.resolve().then(async () => {
    try {
      const url = new URL(endpoint);
      const search = {
        q: name,
        format: 'jsonv2',
        limit: '5',
        addressdetails: '1',
        'accept-language': 'en',
      };
      for (const [key, value] of Object.entries(search)) url.searchParams.set(key, value);
      const response = await fetcher(url, {
        headers: {
          'User-Agent': weatherUserAgent(),
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(6000),
        redirect: 'error',
      });
      if (!response.ok) throw new Error('Provider unavailable');
      const text = await readProviderText(response, 64000);
      const results = resultsSchema.parse(JSON.parse(text)).map((place) => {
        const latitude = Number(place.lat);
        const longitude = Number(place.lon);
        if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) throw new Error('Invalid latitude');
        if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) throw new Error('Invalid longitude');
        return { id: place.place_id, label: place.display_name, latitude, longitude };
      });
      if (cache.size >= 100) cache.delete(cache.keys().next().value!);
      cache.set(key, { expires: now + 86400000, results });
      return results;
    } catch {
      throw new ApiError(502, 'location_search_unavailable', 'Location search is unavailable. Try again or enter coordinates under Advanced.');
    } finally {
      pending.delete(key);
    }
  });
  pending.set(key, work);
  return work;
}
