# Family Command Center

Developed by **Chezburber Studios**. Support: **chezburbermerch@gmail.com**.

FCC is a self-hosted household organizer: calendar, chores and rewards, groceries,
recipes and meal planning, bills, trips, family messaging, weather and shared TV displays.
Keep the household server on your own computer; phones, browsers and TVs connect to it.

[Features](FEATURES.md) · [Screenshots](SCREENSHOTS.md) · [Support](SUPPORT.md) · [Security](SECURITY.md)

## Release 1.0.3

Current source version: **1.0.3**. Get the server packages, Android and Google TV
APKs, Roku ZIP, Tizen widget, and SHA-256 checksums from [GitHub Releases](https://github.com/MadZombie83/Family-Command-Center/releases).
This patch keeps secrets masked on screen, moves the Web Push private key out of
database backups, shows push status and subscribed devices in Notifications,
keeps multi-zone weather banners to one line, adds an **Open Carribrary** link,
and adds scheduled automatic backups with retention and failure status.
Platform-specific installation instructions are in the [installation guide](family-command-center/docs/INSTALL.md).

[![FCC household overview with sample data](docs/screenshots/household-overview.png)](SCREENSHOTS.md)

## Source layout

The application lives in [`family-command-center/`](family-command-center/).
Its backend, shared models, web/PWA, Android, TV clients and FCC OS deployment
code remain together. Runtime data, credentials, signing keys, local tools,
build outputs and private development history are excluded.

- [Build and run from source](family-command-center/README.md)
- [Installation and networking](family-command-center/docs/INSTALL.md)
- [Connect phones and TVs](family-command-center/docs/CONNECTIONS.md)
- [Kiosk Studio](family-command-center/docs/KIOSK_STUDIO.md)
- [Roku and Google TV status](family-command-center/docs/ROKU_AND_GOOGLE_TV.md)
- [FCC OS prototype](family-command-center/platform/fcc-os/README.md)
- [Backups and restore](family-command-center/docs/BACKUP.md)

```sh
git clone https://github.com/MadZombie83/Family-Command-Center.git
cd Family-Command-Center/family-command-center
npm ci
npm run build
npm start
```

Source builders need the supported Node runtime and any platform-specific tools
listed in the build guides. For an installer, use GitHub Releases.

## Reviewed source update — December 13, 2026

The 0.9.8 source update added NWS/MET Norway weather providers, optional
Open-Meteo, Fire tablet/TV build flavors and reviewed connection/help/security
fixes. See the [review record](family-command-center/docs/REVIEW_2026-12-13.md)
and [weather setup](family-command-center/docs/WEATHER_PROVIDERS.md).
The owner has confirmed ChatGPT as the origin of supplied FCC artwork; see the
[artwork provenance record](family-command-center/docs/ARTWORK_PROVENANCE.md).
The [FCC OS licensing guide](family-command-center/platform/fcc-os/licensing/README.md)
records the ISO audit, collected matching source and automatic notice inclusion
for future builds. Large source archives are retained separately from Git.
Final-image verification and recipient source access remain release steps.

## Status and limits

Google TV reuses FCC's web TV interface. Roku is an initial native read-only
client with a smaller feature set. FCC OS remains an engineering prototype;
installation, recovery, physical hardware and persistence acceptance are tracked
separately. Android discovery and all TV clients require appropriate server builds.
Browser Web Push can notify a closed browser over HTTPS without an FCC cloud
account. A real-phone closed-app test passed on a Samsung Galaxy S26 Plus with
Chrome closed from recents. The Android app and TV clients do not receive
closed-app push. Reelcipe recipes
sync both ways, while meal editing remains in FCC.

FCC can link private reading progress to [Carribrary](https://github.com/MadZombie83/Carribrary)
with explicit reader consent; the apps remain independent.

## Licensing and feedback

FCC uses the **FCC Source-Available Proprietary License, version 1.0**.
Source inspection and private household builds are permitted. Resale, public
redistribution, rebranding for distribution, and hosted or organizational use
require separate written permission. Current development software is available
for personal, noncommercial household use; future pricing remains undecided.
See [LICENSE.txt](LICENSE.txt) for the full terms. Third-party components retain
their own licenses.

See the application’s [third-party notices](family-command-center/THIRD_PARTY_NOTICES.md).

Use [Issues](https://github.com/MadZombie83/Family-Command-Center/issues/new/choose)
for reproducible bugs and testing feedback. Do not post household records,
passwords, private invitation links, pairing codes, backups or signing files.
Report security concerns privately as described in [Security](SECURITY.md).
