import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupHousehold, login } from './helpers.js';
import { get } from '../server/db.js';
import { addAlertLocation, getAlertsSnapshot, refreshAlerts, setAlertsFetcher } from '../server/services/alerts.js';
import { currentWeather } from '../server/services/weather.js';
import { resetWeatherProviderState } from '../server/services/weather-providers.js';
import { DEFAULT_WEATHER } from '../shared/display-visuals.js';
import type { AlertsSnapshot, HouseholdAlert } from '../shared/alerts.js';
import { alertHazard, displayedAlertHazard } from '../web/src/lib/alert-scene.js';

const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/geo+json' } });

const feature = (overrides: Record<string, unknown> = {}) => ({
  properties: {
    id: 'urn:oid:test-alert-1',
    areaDesc: 'Boulder County',
    event: 'Severe Thunderstorm Warning',
    headline: 'Severe Thunderstorm Warning issued for Boulder County',
    description: 'Damaging winds and hail.',
    instruction: 'Move indoors and stay away from windows.',
    severity: 'Severe',
    certainty: 'Likely',
    urgency: 'Immediate',
    category: 'Met',
    senderName: 'NWS Denver/Boulder CO',
    effective: new Date(Date.now() - 60_000).toISOString(),
    expires: new Date(Date.now() + 3_600_000).toISOString(),
    status: 'Actual',
    messageType: 'Alert',
    ...overrides,
  },
});

/** Stands in for the NWS: zones resolve, and the alert feature list is a parameter. */
const nws = (features: unknown[], mode: 'ok' | 'fail' = 'ok') => (async (input: unknown) => {
  const url = String(input);
  if (mode === 'fail') throw new Error('NWS is unreachable');
  if (url.includes('/points/')) {
    return respond({
      properties: {
        forecastZone: 'https://api.weather.gov/zones/forecast/COZ039',
        timeZone: 'America/Denver',
        relativeLocation: { properties: { state: 'CO' } },
      },
    });
  }
  if (url.includes('/alerts/active')) return respond({ features });
  return respond({}, 404);
}) as unknown as typeof fetch;

const mappedAlert = (overrides: Partial<HouseholdAlert> = {}): HouseholdAlert => ({
  id: 'urn:oid:mapped',
  event: 'Flood Warning',
  headline: 'Flood Warning issued',
  description: '',
  instruction: '',
  severity: 'Severe',
  certainty: 'Likely',
  urgency: 'Expected',
  category: 'Met',
  area: '',
  senderName: '',
  effective: '2026-12-02T00:00:00.000Z',
  expires: null,
  ends: null,
  locations: [],
  firstSeen: '',
  lastSeen: '',
  ...overrides,
});

test('an NWS outage before a zone is known stays stale, not no alerts, even with a working MET forecast', async (t) => {
  resetWeatherProviderState();
  const server = await startServer(); t.after(() => server.close());
  const { body } = await setupHousehold(server);
  const householdId = get<{ id: string }>('SELECT id FROM household')!.id;
  const now = Date.parse('2026-06-21T16:00:00Z');
  const weatherFetcher = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('api.weather.gov')) return new Response('down', { status: 503 });
    if (url.includes('api.met.no')) return respond({ properties: { timeseries: [{
      time: new Date(now).toISOString(),
      data: { instant: { details: { air_temperature: 20, wind_speed: 3 } }, next_1_hours: { summary: { symbol_code: 'cloudy' }, details: { precipitation_amount: 0 } } },
    }] } });
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;
  const reading = await currentWeather(
    { ...DEFAULT_WEATHER, enabled: true, provider: 'auto', latitude: 38.9, longitude: -77.04, units: 'fahrenheit' },
    'America/New_York', weatherFetcher, now,
  );
  assert.equal(reading.available, true); assert.equal(reading.provider, 'metno'); assert.equal(reading.fallback, true);

  const failing = (async () => { throw new Error('NWS alerts unreachable'); }) as typeof fetch;
  setAlertsFetcher(failing);
  t.after(() => setAlertsFetcher(null));
  const location = addAlertLocation({
    householdId, profileId: body.bootstrap.me.id, label: 'Home', latitude: 40.03, longitude: -105.25,
  });
  assert.equal(location.zone, null);
  await refreshAlerts(householdId, { fetcher: failing });
  const snapshot = getAlertsSnapshot(householdId);
  assert.equal(snapshot.configured, true);
  assert.equal(snapshot.alerts.length, 0);
  assert.equal(snapshot.stale, true, 'the failed feed is stale even before any alert was saved');
  assert.match(snapshot.error ?? '', /unreachable|NWS/i);
});

test('multi-zone NWS alerts keep a short banner area and the full area for details', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const householdId = get<{ id: string }>('SELECT id FROM household')!.id;
  t.after(() => setAlertsFetcher(null));
  setAlertsFetcher(nws([feature({ areaDesc: 'Boulder County; Larimer County; Weld County' })]));
  const created = await admin.post('/api/alerts/locations', { label: 'Home', latitude: 40.03, longitude: -105.25 });
  assert.equal(created.status, 201, await created.clone().text());
  await refreshAlerts(householdId, { fetcher: nws([feature({ areaDesc: 'Boulder County; Larimer County; Weld County' })]) });
  const snapshot = await admin.json<AlertsSnapshot>(await admin.get('/api/alerts'));
  assert.equal(snapshot.alerts.length, 1);
  assert.equal(snapshot.alerts[0].area, 'Boulder County +2 more');
  assert.equal(snapshot.alerts[0].areaFull, 'Boulder County; Larimer County; Weld County');
});

test('only an official Severe or Extreme hazard warning selects an ambient scene', () => {
  const now = Date.parse('2026-12-02T12:00:00Z');
  assert.equal(alertHazard([], now), null);
  assert.equal(alertHazard([mappedAlert()], now), 'flood');
  assert.equal(alertHazard([mappedAlert({ event: 'Flash Flood Warning', severity: 'Extreme' })], now), 'flood');
  assert.equal(alertHazard([mappedAlert({ event: 'Tornado Warning' })], now), 'tornado');
  assert.equal(alertHazard([mappedAlert({ event: 'Tornado Emergency', severity: 'Extreme' })], now), 'tornado');
  assert.equal(alertHazard([mappedAlert({ event: 'Fire Warning' })], now), 'wildfire');
  assert.equal(alertHazard([mappedAlert({ event: 'Wildfire Warning' })], now), 'wildfire');

  // Severity, product type and event family all have to match. None of these
  // earns a full-screen hazard, however familiar the words are.
  assert.equal(alertHazard([mappedAlert({ event: 'Tornado Warning', severity: 'Moderate' })], now), null);
  assert.equal(alertHazard([mappedAlert({ event: 'Tornado Watch' })], now), null);
  assert.equal(alertHazard([mappedAlert({ event: 'Flood Watch' })], now), null);
  assert.equal(alertHazard([mappedAlert({ event: 'Flood Advisory' })], now), null);
  assert.equal(alertHazard([mappedAlert({ event: 'Severe Thunderstorm Warning' })], now), null);
  assert.equal(alertHazard([mappedAlert({ event: 'Red Flag Warning' })], now), null);
  assert.equal(alertHazard([mappedAlert({ event: 'Wildfire Smoke Advisory' })], now), null);
  assert.equal(alertHazard([mappedAlert({ event: 'Severe Thunderstorm Warning', headline: 'Tornado possible' })], now), null, 'only the official event name selects a scene');

  // The worst matching alert wins, and an unrelated severe alert neither earns
  // a scene nor suppresses one that does match.
  assert.equal(alertHazard([
    mappedAlert({ id: 'flood', event: 'Flood Warning', severity: 'Severe' }),
    mappedAlert({ id: 'tornado', event: 'Tornado Warning', severity: 'Extreme' }),
  ], now), 'tornado');
  assert.equal(alertHazard([
    mappedAlert({ id: 'heat', event: 'Excessive Heat Warning', severity: 'Extreme' }),
    mappedAlert({ id: 'flood', event: 'Flood Warning' }),
  ], now), 'flood');
  assert.equal(alertHazard([mappedAlert({ expires: '2026-12-02T11:59:00.000Z' })], now), null);
});

test('a hazard scene only accompanies the alert the strip actually shows', () => {
  const now = Date.parse('2026-12-02T12:00:00Z');
  const heat = mappedAlert({ id: 'heat', event: 'Excessive Heat Warning', severity: 'Extreme' });
  const tornado = mappedAlert({ id: 'tornado', event: 'Tornado Warning', severity: 'Severe' });

  // The strip shows the more severe heat warning, so a tornado funnel over it
  // would contradict the words on screen. The Alerts page still carries both.
  assert.equal(displayedAlertHazard([heat, tornado], now), null);
  assert.equal(displayedAlertHazard([tornado, heat], now), null);
  assert.equal(displayedAlertHazard([tornado], now), 'tornado');
  assert.equal(displayedAlertHazard([], now), null);

  const extremeTornado = mappedAlert({ id: 'tornado', event: 'Tornado Emergency', severity: 'Extreme' });
  assert.equal(displayedAlertHazard([heat, extremeTornado], now), null, 'the first equal-severity alert is the strip');
  assert.equal(displayedAlertHazard([extremeTornado, heat], now), 'tornado');
});

test('official weather alerts: saved places, cached lifecycle, notifications and outages', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const householdId = get<{ id: string }>('SELECT id FROM household')!.id;
  t.after(() => setAlertsFetcher(null));
  setAlertsFetcher(nws([feature()]));

  // A place is saved with coordinates; nothing about the household leaves home.
  const created = await admin.post('/api/alerts/locations', { label: 'Home', latitude: 40.03, longitude: -105.25 });
  assert.equal(created.status, 201, await created.clone().text());
  const location = (await created.json() as any).location;
  assert.equal(location.label, 'Home');

  // Ingestion stores the official alert, writes a notification and marks the
  // snapshot fresh.
  await refreshAlerts(householdId, { fetcher: nws([feature()]) });
  let snapshot = await admin.json<AlertsSnapshot>(await admin.get('/api/alerts'));
  assert.equal(snapshot.configured, true);
  assert.equal(snapshot.stale, false, JSON.stringify(snapshot));
  assert.equal(snapshot.locations.length, 1);
  assert.ok(snapshot.locations[0].zone, 'the forecast zone is resolved');
  assert.equal(snapshot.alerts.length, 1);
  assert.equal(snapshot.alerts[0].severity, 'Severe');
  assert.equal(snapshot.alerts[0].event, 'Severe Thunderstorm Warning');
  assert.equal(snapshot.alerts[0].instruction, 'Move indoors and stay away from windows.');
  assert.deepEqual(snapshot.alerts[0].locations, [location.id]);
  assert.ok(get("SELECT id FROM notifications WHERE dedupe_key = 'alert:urn:oid:test-alert-1'"));

  // An outage is never an all-clear: the last official copy stays, marked stale.
  await refreshAlerts(householdId, { fetcher: nws([feature()], 'fail') });
  snapshot = await admin.json<AlertsSnapshot>(await admin.get('/api/alerts'));
  assert.equal(snapshot.alerts.length, 1);
  assert.equal(snapshot.stale, true);
  assert.match(snapshot.error ?? '', /unreachable|NWS/i);

  // A malformed 200 response is an outage, not an empty feed.
  await refreshAlerts(householdId, { fetcher: ((async (input: unknown) => {
    const url = String(input);
    if (url.includes('/points/')) {
      return respond({ properties: { forecastZone: 'https://api.weather.gov/zones/forecast/COZ039' } });
    }
    if (url.includes('/alerts/active')) return respond({ unexpected: true });
    return respond({}, 404);
  }) as unknown as typeof fetch) });
  snapshot = await admin.json<AlertsSnapshot>(await admin.get('/api/alerts'));
  assert.equal(snapshot.alerts.length, 1, 'a broken payload keeps the last official alert');
  assert.equal(snapshot.stale, true);
  assert.match(snapshot.error ?? '', /invalid|NWS/i);

  // Malformed entries inside a features array are also an outage, not an empty feed.
  for (const features of [[null], [{}]]) {
    await refreshAlerts(householdId, { fetcher: ((async (input: unknown) => {
      const url = String(input);
      if (url.includes('/points/')) return respond({ properties: { forecastZone: 'https://api.weather.gov/zones/forecast/COZ039' } });
      if (url.includes('/alerts/active')) return respond({ features });
      return respond({}, 404);
    }) as unknown as typeof fetch) });
    snapshot = await admin.json<AlertsSnapshot>(await admin.get('/api/alerts'));
    assert.equal(snapshot.alerts.length, 1, 'malformed feature entries keep the last official alert');
    assert.equal(snapshot.stale, true);
    assert.match(snapshot.error ?? '', /invalid|NWS/i);
  }

  // A successful fetch that no longer lists it ends the alert.
  await refreshAlerts(householdId, { fetcher: nws([]) });
  snapshot = await admin.json<AlertsSnapshot>(await admin.get('/api/alerts'));
  assert.equal(snapshot.alerts.length, 0);
  assert.equal(snapshot.stale, false);
  assert.equal(get<{ state: string }>("SELECT state FROM alerts WHERE id = 'urn:oid:test-alert-1'")!.state, 'expired');

  // Test messages from the weather service are ignored.
  await refreshAlerts(householdId, { fetcher: nws([feature({ status: 'Test', id: 'urn:oid:test-mode' })]) });
  snapshot = await admin.json<AlertsSnapshot>(await admin.get('/api/alerts'));
  assert.equal(snapshot.alerts.some((alert) => alert.id === 'urn:oid:test-mode'), false);

  // Only adults may change the watched places; anyone in the household can read.
  const child = (await admin.json<any>(await admin.post('/api/profiles', {
    displayName: 'Emma', role: 'child', avatar: '🐢', color: '#22c55e', pin: '5678',
  }))).profile;
  const childSession = await login(server, child.id, '5678');
  assert.equal((await childSession.client.get('/api/alerts')).status, 200);
  assert.equal((await childSession.client.post('/api/alerts/locations', { label: 'X', latitude: 1, longitude: 1 })).status, 403);
  assert.equal((await childSession.client.post('/api/alerts/refresh')).status, 200);

  // A television reads the banner feed but cannot change anything.
  const tv = await login(server, body.bootstrap.me.id, '1234', 'tv');
  assert.equal((await tv.client.get('/api/alerts')).status, 200);
  assert.equal((await tv.client.post('/api/alerts/refresh')).status, 403);
  assert.equal((await tv.client.del('/api/alerts/locations/' + location.id)).status, 403);

  assert.equal((await admin.del('/api/alerts/locations/' + location.id)).status, 200);
  snapshot = await admin.json<AlertsSnapshot>(await admin.get('/api/alerts'));
  assert.equal(snapshot.configured, false);
  assert.equal(snapshot.locations.length, 0);
});
