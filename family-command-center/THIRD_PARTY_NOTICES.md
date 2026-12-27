# Third-party notices

Family Command Center is self-hosted software that bundles a small number of
third-party runtimes and libraries so the household machine does not need a
build toolchain or a network connection.

This file is a summary. The licence texts that ship with each component are the
authoritative terms. FCC-original material is governed by `LICENSE.txt`; that
proprietary license does not restrict separately licensed third-party components.
The web build publishes the full frontend dependency/font texts at
`licenses/frontend-dependencies.txt`, plus this summary and `LICENSE.txt` under
`licenses/`. These notices remain separate from optional FCC branding settings.

## Caddy

- **Component:** Caddy 2.11.9, the automatic HTTPS reverse proxy used only when
  public HTTPS is enabled.
- **Licence:** Apache License 2.0.
- **Copyright:** Matt Holt and the Caddy contributors.
- **Source:** https://github.com/caddyserver/caddy
- **Licence text in the package:** `caddy/LICENSE` (Linux and Windows packages),
  or `Family Command Center.app/Contents/Resources/app/caddy/LICENSE` (macOS).

The Caddy binary is redistributed unmodified. Its licence and attribution are
kept beside the binary in every package that contains it.

## Node.js

- **Component:** Node.js 22 runtime, bundled in the desktop installers and the
  Windows server archive.
- **Licence:** MIT.
- **Copyright:** Node.js contributors.
- **Source:** https://github.com/nodejs/node
- **Licence text:** https://github.com/nodejs/node/blob/main/LICENSE

The complete LICENSE from the exact bundled Node distribution, including its
embedded third-party libraries, is retained as `docs/licenses/node-LICENSE.txt`
by binary-only desktop builders. The Raspberry Pi archive retains `node/LICENSE`.
A manually supplied Node binary requires its matching license via
`FCC_NODE_LICENSE` when the distribution LICENSE is not beside the binary or
one directory above it. The short MIT grant below does not replace that file.
Other packages retain their own notices in packaged `node_modules`.

```text
MIT License

Copyright (c) Node.js contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## JavaScript libraries

The production bundle includes MIT-licensed libraries, including React, React
DOM, React Router, Fastify, `@fastify/static` and Zod. Their copyright notices
and licence texts remain in the packaged `node_modules` directories.

Local server discovery uses `@homebridge/ciao` (MIT, copyright 2020 Andreas
Bauer), from https://github.com/homebridge/ciao. Its licence is retained in
`node_modules/@homebridge/ciao/LICENSE` and `docs/licenses/ciao.txt`.

Browser Web Push uses `web-push` 3.6.7 (Mozilla Public License 2.0, copyright
2015 Marco Castelluccio), from https://github.com/web-push-libs/web-push. Its
licence text is retained in `node_modules/web-push/LICENSE` and
`docs/licenses/web-push.txt`. Its MIT-licensed dependencies (`asn1.js`,
`http_ece`, `https-proxy-agent`, `jws`, `minimist`) keep their licence files in
the packaged `node_modules` directories.

## Fonts

The three bundled typefaces are self-hosted so the app works offline. Each is
licensed under the SIL Open Font License 1.1:

| Family | Designer/source | Licence |
| --- | --- | --- |
| Inter | Rasmus Andersson — https://rsms.me/inter/ | SIL OFL 1.1 |
| Source Serif 4 | Adobe — https://github.com/adobe-fonts/source-serif | SIL OFL 1.1 |
| Atkinson Hyperlegible Next | Braille Institute — https://www.brailleinstitute.org/fonts/ | SIL OFL 1.1 |

The full licence files from the installed `@fontsource-variable` packages are
included in `licenses/frontend-dependencies.txt` in the built web client. Their
original copyright and reserved-font-name notices are retained.

## Calendar provider documentation

The Google and Microsoft setup instructions in `docs/CALENDAR_SYNC.md` and the
in-app Help link to the providers' own documentation. Google Calendar, Google
Cloud, Microsoft 365, Microsoft Entra and Microsoft Graph are trademarks of
their respective owners. Their terms and API policies apply to any integration;
this project does not claim endorsement by either provider.

## QR Code Generator

- Component qrcode-generator 2.0.4, used locally to render household invitation QR codes.
- Copyright 2009 Kazuhiko Arase.
- Licence MIT, reproduced in `docs/licenses/qrcode-generator.txt`.
- Source https://github.com/kazuhikoarase/qrcode-generator.

## ZXing QR decoder (Android)

- **Component:** ZXing core 3.5.4, bundled into the Android app for local QR scanning.
- **Licence:** Apache License 2.0.
- **Source:** https://github.com/zxing/zxing
- **Licence text:** `docs/licenses/zxing.txt` and Android asset `zxing-LICENSE.txt`.

The build verifies the pinned decoder JAR's SHA-256. Camera frames are decoded on
the device; the library does not upload images or scanned invitations.

## Optional display weather and owner-supplied landscapes

Weather data are obtained only after enabling weather. Automatic selection uses
the US National Weather Service in the US and MET Norway elsewhere. NWS-produced
forecast data are public domain unless otherwise identified; this does not cover
third-party content or NOAA/NWS branding (https://www.weather.gov/disclaimer).
MET Norway forecast data are credited under CC BY 4.0 (https://www.met.no/;
https://api.met.no/doc/License). MET Norway service terms:
https://api.met.no/doc/TermsOfService . FCC converts units, groups provider
conditions and summarizes forecasts; the displayed result is FCC's presentation,
not an unmodified official government product. Visible credits and license links
identify the actual provider, including fallback data. See
`docs/licenses/weather-data.txt`. Open-Meteo is an optional integration for an
appropriately licensed commercial key; the free hosted endpoint is
non-commercial only (https://open-meteo.com/en/terms). No provider source code
is incorporated into FCC.

Bundled owner-supplied/generated artwork remains excluded from FCC's proprietary
license grant. The owner confirmed on December 13, 2026 that all supplied FCC artwork was
generated with ChatGPT. See `docs/ARTWORK_PROVENANCE.md` for the declaration and
applicable terms reference, and `docs/ARTWORK_USE_NOTICE.md` for its separate use
permission. Fonts and imported/user/provider content remain separate.

The seasonal display plates were supplied by the owner as
`FCC_Seasonal_Animation_Transparent_Sprites` and
`FCC_Missing_Seasonal_Effects_Sprites`, with their manifests kept beside the
assets in `Assets/`. They are cropped, downscaled and re-encoded as WebP for the
bundle; no license claim is made over them and nothing is fetched at runtime.

The owner supplied `FCC_Countryside_Weather_Pack_v1.zip`. Its manifest and source
notes are preserved under `web/public/weather/countryside-v1`. The preview set
contains sixteen 1280×720 WebP images. Their supplied attribution is retained;
FCC does not assert a new license for that artwork or copy Mango Display assets.
All seasonal vector decorations in `EffectArt.tsx` are original FCC code.

Optional location search uses an operator-configured Nominatim-compatible service.
OpenStreetMap-based results are credited to OpenStreetMap contributors (ODbL),
with the copyright/license link beside the search control:
https://www.openstreetmap.org/copyright . A custom provider's additional data
terms apply separately; use OSM-compatible data with this adapter. No geocoder
source code or full location database is bundled in FCC.

The OSMF public endpoint requires explicit `FCC_NOMINATIM_ALLOW_PUBLIC=1` opt-in.
Its usage policy (https://operations.osmfoundation.org/policies/nominatim/)
requires manual end-user searches, identification, attribution and caching; it
forbids autocomplete and sets an absolute application-wide limit of one request
per second across all users. Per-household throttling alone cannot guarantee
that collective limit. Distributed or commercial deployments should configure
`FCC_GEOCODING_URL` for an appropriately provisioned service; changing it does
not require a client update. Never submit confidential/personal address data.
Manual coordinates remain available without a geocoder.
