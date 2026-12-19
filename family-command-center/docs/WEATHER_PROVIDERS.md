# Free weather providers

FCC's default weather service needs no account, API key or subscription. It uses
the **US National Weather Service** in the United States and **MET Norway**
elsewhere. Open-Meteo remains available only when an administrator explicitly
selects it and the server has a commercial key (or an explicitly non-commercial
free-mode flag).

## Default selection

| Location | First provider | Backup |
| --- | --- | --- |
| United States, including Alaska, Hawaii, Puerto Rico, USVI, Guam and American Samoa | NWS | MET Norway |
| Everywhere else | MET Norway | None automatically |

`Automatic` is the default for new and existing households. The selection is
based on latitude and longitude, not on a country lookup. Near a border, NWS may
return "not found"; FCC then uses MET Norway and marks the reading as a backup.

Administrators can choose a provider explicitly under **Settings → Colour scheme
and household display appearance → Weather & countryside scenes**. An explicit
NWS choice still falls back to MET Norway. An explicit MET Norway choice does
not use NWS.

## Provider terms

### US National Weather Service

- Free open data, no account, free for any purpose.
- A unique `User-Agent` is required. FCC sends
  `FamilyCommandCenter/<version> (<contact>)`. The contact defaults to the
  project's published support address; set `FCC_WEATHER_CONTACT` to the
  operator's email or public support URL when one is available.
- Current conditions come from the first hourly period. The older daily
  forecast periods are a fallback when the NWS hourly product is unavailable;
  those periods are labelled Today/Tonight and are not used as a current
  reading when hourly data exists.
- The public rate limit is not published. FCC queues NWS requests across
  locations at a modest per-server pace, honors `Retry-After` after HTTP 429,
  retries a limited request once (about five seconds when the header is absent),
  caches answers and allows one refresh per location.
- Attribution is shown in the app. NWS data is public domain; do not imply NOAA
  endorsement.

References: <https://www.weather.gov/documentation/services-web-api> and
<https://www.weather.gov/disclaimer>.

### MET Norway Locationforecast 2.0

- Data is free, including commercial use, under CC BY 4.0.
- Requests must identify the application and a contact. Set
  `FCC_WEATHER_CONTACT` to a real email address or public support URL on a public
  server. A generic or missing User-Agent can be blocked. MET Norway refuses
  reserved `example.com`, `example.org` and `example.net` contacts with HTTP
  403; FCC falls back to its published project contact if one is configured.
- Keep total traffic below **20 requests per second across all installations**,
  not 20 per household. Do not send HEAD followed by GET. Truncate coordinates
  to four decimal places.
- Cache at least **30 minutes in the Nordic region** and **3 hours elsewhere**.
  Never repeat a request before the response `Expires` time; use
  `If-Modified-Since`.
- Add a random delay to scheduled refreshes. Do not refresh on the hour.
- Show MET Norway and CC BY 4.0 attribution. State that FCC derives condition
  groups and rounds displayed values.

FCC sends one MET request at a time per server, waits at least one second between
them, stores the response in the shared SQLite cache, and refreshes after the
longer of the provider `Expires` time and the regional minimum. A random pause
of up to five minutes (Nordic) or ten minutes (world) follows expiry.

At 10,000 mostly non-Nordic households this averages less than one request per
second; at 10,000 Nordic households, a 30-minute cache averages about 5.5
requests per second. Jitter prevents a burst at the same minute. A 10,000-household
US deployment averages about 5.5 NWS requests per second at the 30-minute cache
(the points lookup is cached for a day and the hourly forecast is one request);
the NWS limit is unpublished, so monitor it and seek an agreement before growing
substantially beyond that. A staged rollout also avoids a synchronized first
request from every installation. Larger fleets must monitor their aggregate
traffic; the public limit is collective, so a central shared cache or a provider
agreement is required beyond that scale.

References: <https://docs.api.met.no/doc/TermsOfService> and
<https://docs.api.met.no/doc/locationforecast/FAQ>.

### Open-Meteo (optional)

The hosted free Open-Meteo API is **non-commercial only**. A commercial product
needs an Open-Meteo subscription and its customer endpoint. FCC supports this as
an explicit integration:

```bash
# Commercial key; requests go to customer-api.open-meteo.com
export FCC_OPEN_METEO_API_KEY='...'

# Explicitly allow the free public endpoint. Only for a non-commercial install
# or a test. Do not use this for a monetized distribution.
export FCC_OPEN_METEO_ALLOW_FREE=1
```

Open-Meteo is never selected automatically. If it is selected without a key or
free-mode flag, the settings save is refused with a clear message. If an old
setting still names it, FCC falls back to the automatic free providers and marks
the reading as a backup.

References: <https://open-meteo.com/en/terms> and
<https://open-meteo.com/en/pricing>.

## Location search

Location search uses an operator-configured Nominatim-compatible service, not
Open-Meteo. Set `FCC_GEOCODING_URL` to a search endpoint the operator is entitled
to use. Until configured, use latitude and longitude under **Advanced**. A
street address is not needed.

FCC sends the typed place text and an identifying User-Agent, caches results
for one day, and allows at most one new search per second per household server.
The public OpenStreetMap Nominatim service has an application-wide one-request-
per-second limit shared across installations; this local throttle cannot enforce
that collective cap. It is disabled by default. A small deployment may explicitly
opt in with `FCC_NOMINATIM_ALLOW_PUBLIC=1` only when it complies with the public
service policy. A distributed or growing FCC product should use a suitable
provider agreement or self-hosted service. Results retain OpenStreetMap and ODbL
attribution; any additional provider terms also apply.

References: <https://nominatim.org/release-docs/latest/api/Search/> and
<https://www.openstreetmap.org/copyright> and
<https://operations.osmfoundation.org/policies/nominatim/>.

## Server-side cache

`display_weather_cache` stores one row per rounded location, independent of
provider preference, display units and household time zone. Every phone,
tablet, TV and kiosk on the same server reads the same row, and only one refresh
runs for a location at a time. The cache lives in SQLite, so a TV or phone
reload, and an FCC restart, reuse a valid forecast without a provider request.
The snapshot keeps source temperature units and timestamped forecast periods;
the server converts units and builds local forecast dates for the current
setting on every read. Switching units or time zone therefore reuses the valid
reading without a new request. A provider-preference change reuses the reading
when the cached provider is still in the selected chain; otherwise FCC refreshes
for the newly selected provider. Backup-provider status is also derived from
the current chain, so an explicit MET Norway selection is not marked as backup.
A corrupt or old-schema row triggers a refresh instead of waiting for its saved
refresh time; the MET request gate still applies.

| Provider | Minimum cache | Extra rule |
| --- | --- | --- |
| NWS | 30 minutes | Use the response `Expires` time when it is later |
| MET Norway | 30 minutes Nordic, 3 hours elsewhere | Use the later of `Expires` and the regional minimum |
| Open-Meteo | 15 minutes | Use the response `Expires` time when it is later |

A refresh is scheduled at the cache expiry plus a random pause. A failed or
malformed refresh keeps the last good reading and its original `last update`
timestamp. For MET Norway the minimum is enforced per rounded location, so
switching units, provider preference or time zone, or using it as a US fallback,
cannot fetch the same location again sooner. A valid cached forecast for that
location is reused instead when the current preference chain allows it. That
request gate is stored in SQLite and also
applies after a failed or broken reply; it lasts 30 minutes in the Nordic
region, 3 hours elsewhere, and until a later response `Expires` time, including
a broken reply that carries one.
The badge marks the reading **last update**; a US reading may
show **backup provider** when MET Norway supplied it. After 24 hours without a
successful update the reading is discarded and the display uses the clear-sky
fallback. Administrators can see the active provider, backup status and last
successful update under **Settings → Data & backups → Run diagnostics**. When no
reading is usable, diagnostics show weather unavailable and the clear-sky
fallback; the last provider is shown only as history. Solar phase and all
existing animations continue to use the same fields as before.

## User-Agent and privacy

Set `FCC_WEATHER_CONTACT` to the operator's contact email or support URL:

```bash
export FCC_WEATHER_CONTACT='weather@yourhousehold.org'
# or
export FCC_WEATHER_CONTACT='https://yourhousehold.org/support'
```

Use an address or domain you control. MET Norway refuses reserved example
domains with HTTP 403. When the value is empty, or names an `example.com`,
`example.org` or `example.net` address, FCC uses its published project contact
rather than sending a bare application name. The default is suitable for a
personal or LAN-only install; a public server should set its own contact so MET
Norway can reach the operator.

FCC sends only the application version and this contact in the User-Agent. It
sends the selected coordinates to the weather provider; Open-Meteo also receives
the display temperature unit. It does not send household names, profiles,
events, sessions or credentials.
The configured search service receives the text typed in location search and
the identifying User-Agent, including the operator or project support contact.
As with other network services, providers also receive connection metadata such
as the server's public IP address.

## Checks

```bash
npm run typecheck
npx tsx --tsconfig tsconfig.web.json --test tests/weather-providers.test.ts
npx tsx --tsconfig tsconfig.web.json --test tests/display-weather.test.ts tests/weather-location.test.ts
```

The tests cover automatic US and international selection, NWS-to-MET fallback,
cache sharing and expiry, reload and restart reuse, the persistent MET location
gate (including a later `Expires` time and Nordic minimum), reuse after unit or
time-zone changes (including forecast dates regrouped for the new time zone),
provider-preference reuse within the chain and forced refresh outside it,
backup status recomputed from the current chain, corrupt-row refresh,
concurrent settings for one location, broken-response retention with its
original timestamp, the optional Open-Meteo endpoint, User-Agent identification
and Nominatim search.
