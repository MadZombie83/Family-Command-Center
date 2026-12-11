# Third-party notices

Family Command Center is self-hosted software that bundles a small number of
third-party runtimes and libraries so the household machine does not need a
build toolchain or a network connection.

This file is a summary. The licence texts that ship with each component are the
authoritative terms and are retained in the release packages.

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

The MIT terms applicable to Node.js are reproduced below. Other MIT-licensed
packages retain their own copyright notices in the packaged `node_modules`
directories.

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

## Fonts

The three bundled typefaces are self-hosted so the app works offline. Each is
licensed under the SIL Open Font License 1.1:

| Family | Designer/source | Licence |
| --- | --- | --- |
| Inter | Rasmus Andersson — https://rsms.me/inter/ | SIL OFL 1.1 |
| Source Serif 4 | Adobe — https://github.com/adobe-fonts/source-serif | SIL OFL 1.1 |
| Atkinson Hyperlegible Next | Braille Institute — https://www.brailleinstitute.org/fonts/ | SIL OFL 1.1 |

The full licence files are included by the `@fontsource-variable` packages in
`node_modules` and are copied into the built app's font assets.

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

Weather data are obtained only after enabling the configured Open-Meteo adapter.
Data attribution: https://open-meteo.com/ . Data license: CC BY 4.0,
https://creativecommons.org/licenses/by/4.0/ . FCC groups condition codes and
rounds displayed temperatures. Provider terms: https://open-meteo.com/en/terms .
The public endpoint is intended for non-commercial use; commercial provider
arrangements are a separate deployment choice. Open-Meteo server source code
was not incorporated into FCC.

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

Weather location search uses Open-Meteo's geocoding API with GeoNames location
data. Attribution appears beside the search control. API documentation and
source-data attribution: https://open-meteo.com/en/docs/geocoding-api . No
geocoding provider source code or full location database is bundled in FCC.
