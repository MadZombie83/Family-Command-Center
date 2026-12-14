import test from 'node:test';
import assert from 'node:assert/strict';
import { readProviderText } from '../server/lib/provider-response.js';
import { fetchWeatherProvider, resetWeatherProviderState } from '../server/services/weather-providers.js';
import { searchWeatherLocations } from '../server/services/weather-location.js';
import { DEFAULT_WEATHER } from '../shared/display-visuals.js';

test('NWS point metadata cannot redirect a household server to another origin or resource', async () => {
  for (const target of [
    'http://127.0.0.1:8123/api/admin/export',
    'https://api.weather.gov.attacker.example/gridpoints/LWX/1,2/forecast',
    'https://user:secret@api.weather.gov/gridpoints/LWX/1,2/forecast',
    'https://api.weather.gov/gridpoints/LWX/1,2/forecast?redirect=http://localhost',
    'https://api.weather.gov/unrelated/path',
  ]) {
    resetWeatherProviderState();
    let calls = 0;
    const fetcher: typeof fetch = async () => {
      calls++;
      return new Response(JSON.stringify({ properties: { forecast: target } }));
    };
    await assert.rejects(fetchWeatherProvider('nws', {
      settings: { ...DEFAULT_WEATHER, enabled: true, latitude: 38.9, longitude: -77.04 },
      timezone: 'America/New_York', fetcher, now: Date.now(), lastModified: null,
    }), /Invalid NWS forecast URL/);
    assert.equal(calls, 1, 'untrusted metadata must never trigger a second request');
  }
});

test('provider bodies are byte-limited and cancelled before fully buffering a stream', async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(10));
      controller.enqueue(new Uint8Array(10));
    },
    cancel() { cancelled = true; },
  });
  await assert.rejects(readProviderText(new Response(body), 12), /response too large/);
  assert.equal(cancelled, true);
  assert.equal(await readProviderText(new Response('café'), 5), 'café');
  await assert.rejects(readProviderText(new Response('café'), 4), /response too large/);
});

test('public geocoding needs explicit operator opt-in and supports a switchable endpoint', async (t) => {
  const previousUrl = process.env.FCC_GEOCODING_URL;
  const previousPublic = process.env.FCC_NOMINATIM_ALLOW_PUBLIC;
  t.after(() => {
    if (previousUrl === undefined) delete process.env.FCC_GEOCODING_URL; else process.env.FCC_GEOCODING_URL = previousUrl;
    if (previousPublic === undefined) delete process.env.FCC_NOMINATIM_ALLOW_PUBLIC; else process.env.FCC_NOMINATIM_ALLOW_PUBLIC = previousPublic;
  });
  delete process.env.FCC_GEOCODING_URL;
  delete process.env.FCC_NOMINATIM_ALLOW_PUBLIC;
  let calls = 0;
  const fetcher: typeof fetch = async (input) => {
    calls++;
    const url = new URL(String(input));
    assert.equal(url.origin, 'https://geocoder.example.org');
    assert.equal(url.pathname, '/nominatim/search');
    assert.equal(url.searchParams.get('q'), 'Test city');
    return new Response('[]');
  };
  await assert.rejects(searchWeatherLocations('Test city', fetcher), { status: 503, code: 'location_provider_not_configured' });
  assert.equal(calls, 0);
  process.env.FCC_GEOCODING_URL = 'https://nominatim.openstreetmap.org./search';
  await assert.rejects(searchWeatherLocations('Test city', fetcher), { status: 503 });
  process.env.FCC_GEOCODING_URL = 'not a URL';
  await assert.rejects(searchWeatherLocations('Test city', fetcher), { status: 503 });
  process.env.FCC_GEOCODING_URL = 'https://geocoder.example.org/nominatim/search';
  assert.deepEqual(await searchWeatherLocations('Test city', fetcher), []);
  assert.equal(calls, 1);
});
