# Family Command Center

A self-hosted household operating system: one shared dashboard for appointments,
chores, groceries, bills and trips, on every screen in the house — phones, tablets,
laptops, and the living-room Samsung TV.

- **Self-hosted core.** Household records live on your own server and core local
  features need no vendor cloud account. Optional weather, calendar and other
  integrations contact their providers and need internet access.
- **Your data stays yours.** One SQLite file on your computer, with one-command
  backups, restore, and a full JSON export.
- **Real accounts and permissions.** Parents and children get different access,
  and the server enforces it — hiding a button is not the security model.
- **Web + installable PWA, Android, Fire tablets, Google TV, Fire TV, Roku, Samsung Tizen, Windows, macOS, Linux and Raspberry Pi packages**, plus the FCC OS appliance image, all built from the same code.

The visual design follows the seven approved mockups in `Assets/` (dashboard,
calendar, chores, groceries, bills, trips, settings).

Current release: **1.0.3**.

**Versioning:** every rebuild gets a new version. Patch releases are small fixes,
minor releases add features, and major releases are rewrites. The version in
`package.json` is stamped into the web UI, installers, Android, Google TV, Roku
and Tizen builds.

---

## Requirements

- **Node.js 22.5 or newer** for a source checkout or the server tarball (the
  server uses the built-in `node:sqlite` module, so there is no native module to
  compile). Node 24/26 both work. The `.deb`, `.exe`, macOS app and AppImage
  include their own runtime, and the Raspberry Pi archive brings Node 22 and
  Caddy for arm64.
- A computer that stays on and reachable on your home network — a small Linux box,
  a Raspberry Pi 4/5, an old laptop, or a NAS Docker container.
- Any modern browser for the web and PWA clients.
- Optional: a Samsung Tizen, Google TV/Android TV, Fire TV or Roku television, or a Fire tablet (see [`docs/TV.md`](docs/TV.md), [`docs/ROKU_AND_GOOGLE_TV.md`](docs/ROKU_AND_GOOGLE_TV.md) and [`docs/FIRE_OS.md`](docs/FIRE_OS.md)).

## Install and run

```bash
git clone https://github.com/MadZombie83/Family-Command-Center.git
cd Family-Command-Center/family-command-center
npm install
npm run build
npm start
```

`npm start` prints the addresses it is reachable on, for example:

```
Family Command Center listening on http://localhost:8123 (LAN: http://192.168.1.20:8123)
```

Open that LAN address on any device in the house. The first visit shows a guided
setup wizard with one simple question per screen. It asks for your family name,
your name, a password, an optional 4–8 digit PIN for quick sign-in on shared
screens, your time zone (already picked from your device), whether to add example
data, and which modules to keep active in the same tile organizer as
**Settings → Modules**. You can review and edit each answer before you finish.
Example data is never loaded automatically, and real households start empty.

Then:

- **Phones/tablets:** open the address in the browser and choose "Add to Home
  Screen" (iOS Safari) or "Install app" (Android/desktop Chrome), or sideload
  the Android app from a release (`npm run package`).
- **TV:** Samsung Tizen — [`docs/TV.md`](docs/TV.md); Google TV/Android TV and Roku — [`docs/ROKU_AND_GOOGLE_TV.md`](docs/ROKU_AND_GOOGLE_TV.md); Fire TV and Fire tablets — [`docs/FIRE_OS.md`](docs/FIRE_OS.md).

### Installing from a release

**Desktop packages need no terminal.** On Windows and Linux, install the package
and a notification-area tray icon starts the server. Right-click it to open the
app, stop, restart or start the server, or open **Server & Caddy settings**. The
same setup page is under **Settings → Server setup** in the app, including on
macOS; Debian and Windows also put a Server Setup entry in the Start menu. That
page configures public HTTPS/Caddy and Google/Microsoft
credentials with no config file or command line. If Caddy is already installed,
choose **Use an existing Caddy installation** and pick the detected program
instead of installing or reading Caddy documentation.

`npm run package` writes prebuilt Linux, Raspberry Pi, Windows and macOS
packages, Android and Google TV APKs, the Tizen `.wgt` and the Roku sideload ZIP
into `release/<version>/`, so each release keeps its own folder and checksums.
The Android and Google TV APKs need an Android SDK and JDK 17+, and the Windows
`.exe` needs NSIS. The scripts check `--sdk`/`--jdk`/`--nsis`, `ANDROID_SDK_ROOT`,
`ANDROID_HOME`, `JAVA_HOME` and `MAKENSIS`, then the checkout's local
`.tools/android-sdk`, `.tools/jdk17` and `.tools/nsis` folders, then standard
locations. A build without them skips that artifact instead of shipping an
older one. The Raspberry Pi card image is built
separately with `npm run raspberry-pi:image`. The FCC OS ISO and PC image are
built with `platform/fcc-os/live/build-live.sh`; see
[`platform/fcc-os/README.md`](platform/fcc-os/README.md). The desktop packages contain
the built app, its production dependencies and the runtime, so the household
machine does not need Node.js installed:

```bash
# Linux server
tar xzf family-command-center-*-linux.tar.gz && cd family-command-center-*
bash scripts/install.sh

# Raspberry Pi 3/4/5 or Zero 2 W, 64-bit Raspberry Pi OS
# (Node 22 and arm64 Caddy are already in the archive)
tar xzf family-command-center-*-raspberry-pi-arm64.tar.gz
cd family-command-center-*-raspberry-pi-arm64
bash install-raspberry-pi.sh

# Raspberry Pi from the card image: write the .img, boot, then run fcc-install
# (needs a 16 GB card; Raspberry Pi OS Lite 64-bit with FCC already on it)

# PC that boots straight into FCC OS: write the image to a USB stick or disk
sudo dd if=FCC-OS-PC-amd64.img of=/dev/sdX bs=4M status=progress oflag=sync
# For a virtual machine or a disc, rejoin the split ISO parts
# (see docs/INSTALL.md#release-packages)

# Linux desktop: double-click the AppImage, or install the .deb

# Linux desktop, sandboxed
flatpak install --user family-command-center-*-x86_64.flatpak
flatpak run org.familycommandcenter.FamilyCommandCenter

# Windows: double-click family-command-center-*-windows-setup.exe
# Debian/Ubuntu: double-click family-command-center-*-amd64.deb
# macOS: unzip family-command-center-*-macos-universal.zip and open the .app
# Android phone/tablet: install family-command-center-*-android.apk
# Google TV / Android TV: adb install -r family-command-center-*-google-tv.apk
# Amazon Fire tablet and Fire TV: build with npm run amazon:build (docs/FIRE_OS.md)
# Roku: sideload family-command-center-*-roku.zip in developer mode
```

See [`docs/INSTALL.md`](docs/INSTALL.md) for the Android app, Windows
installer, firewall and uninstall details. Upgrades are in place: run the new
installer/package over the old one; there is no uninstall step. The household
database and HTTPS settings are kept. See
[`docs/UPGRADING.md`](docs/UPGRADING.md) for every platform.

## Everyday commands

| Command | What it does |
| --- | --- |
| `npm start` | Run the built server (production use) |
| `npm run dev` | Run API + web dev servers with live reload (web on :5173) |
| `npm run build` | Build the web app and compile the server into `dist/` |
| `npm test` | Run the automated test suite |
| `npm run typecheck` | Type-check server and web code |
| `npm run backup` | Write a consistent snapshot of the database |
| `npm run restore -- latest` | Restore the newest snapshot |
| `npm run tizen:build` | Assemble the Samsung TV `.wgt` package |
| `npm run android:build` | Build the sideloadable Android APK (needs an Android SDK + JDK) |
| `npm run amazon:build` | Build the Fire tablet and Fire TV APKs (add `-- --release` for a store build) |
| `npm run package` | Build the Linux, Raspberry Pi, Windows, macOS, Android, Google TV, Roku and Tizen packages into `release/<version>/` (Android/Google TV need an SDK, the `.exe` needs NSIS) |
| `npm run linux:build` | Build the AppImage and Flatpak bundles only |
| `npm run raspberry-pi:build` | Build the Raspberry Pi (arm64) server archive only |
| `npm run raspberry-pi:image` | Build the Raspberry Pi SD-card image (Pi OS Lite 64-bit with FCC on it) |
| `bash platform/fcc-os/live/build-live.sh …` | Build the FCC OS ISO and PC image (needs the Debian Live base ISO; see `platform/fcc-os/README.md`) |
| `bash scripts/install.sh` | Install as a systemd user service (Node check, build, unit, start) |
| `bash scripts/install-tizen.sh` | Build, check and install the TV package via the Tizen CLI |
| `FCC_SOAK_SECRET=… node scripts/soak.mjs` | Short load/soak check with latency percentiles |

## What is implemented

**Today**

- Dashboard with the four approved panels (appointments, chores, groceries,
  bills), live-updating across devices.
- Module organizer: **Settings → Modules** lets a household manager turn modules
  on or off and reorder active and inactive tiles. Disabled modules leave
  navigation and Kiosk Studio. Their API routes return `module_disabled`; Weather
  stays reachable for its settings, and Rewards keeps its existing toggle
  response. Their data and settings stay safe. Per-profile and per-display
  visibility remains separate.
- Calendar: month/week/day/agenda views, per-person filters, categories, all-day
  and timed events, recurrence (daily/weekly/monthly/yearly) with "this event" or
  "whole series" edits, cancellations, and an ICS feed for other calendar apps.
- Chores: per-person assignment, recurring schedules, automatic rotations,
  parent approval, points, and completion history.
- Groceries: shared lists, categories, quantities, in-store shopping mode,
  low-stock inventory, and a weekly meal plan that pushes ingredients into the
  list.
- Bills: recurring bills, autopay vs. confirmed payment, overdue warnings,
  category budgets, expense history, and finance privacy for shared screens.
- Trips: itinerary, reservations, packing lists with owned/to-buy items, trip
  budget, meal plan, and one-tap promotion of packing needs into the shopping
  list or into someone's chore list.
- Messages: direct and group conversations, parent-written announcements and
  emergency broadcasts that each member confirms, with unread badges and live
  delivery over the household server. Guests are never included, and a TV can
  read but not write.
- Official weather alerts: save the places your household watches; the server
  polls the US National Weather Service, keeps the last official copy, and shows
  an active alert as a banner on every screen and as a list on the Alerts page.
  A Severe or Extreme tornado, flood or wildfire warning also replaces the sky
  with the matching scene and pauses seasonal decorations. An unreachable feed
  is labelled stale — never presented as an all-clear.
- Subscribed calendars: paste an `.ics` address from a school, club or work
  calendar and its events appear on the household calendar as read-only entries,
  refreshed hourly. They are copied onto this server, so a feed stays visible
  when the source is unreachable, and nothing about the household is sent to it.
- Two-way calendar connections: connect a calendar you own through Google
  Calendar, Microsoft 365 or CalDAV (Apple, Fastmail, Nextcloud) and add or
  delete events there. Every parent and administrator can connect a separate
  account, so more than one family member can add a calendar; all connections
  appear together on the shared household calendar. Parents can edit and delete;
  children can add only. Read-only school/club subscriptions remain separate and
  cannot be written back to. OAuth tokens and CalDAV app passwords are encrypted
  at rest. **Settings → Connections** shows the exact callback URL and status for
  each provider; publish the Google OAuth app before connecting to avoid Google's
  7-day Testing-mode reauthorization. The full click-by-click setup is in
  [`docs/CALENDAR_SYNC.md`](docs/CALENDAR_SYNC.md) and in-app Help.
- Private Carribrary reading: each FCC profile can link its own Carribrary
  borrower account with an expiring, single-use code. My Reading shows current
  titles, pages, ratings, the annual goal, active loans, due dates and holds.
  Due-soon and overdue loans create one private inbox reminder for that reader;
  a return resolves the reminder. Notes and full history stay in Carribrary’s
  encrypted list. Carribrary remains the source of truth, stale edits are
  refused, retries are idempotent, and a link can be revoked from either side.
  The token is encrypted on the FCC server and scoped to that one reader. Page
  updates are written to Carribrary's own reading list, so both views show the
  same entry. Shared TVs and other profiles get no reading data. See
  [`docs/CARRIBRARY_READING.md`](docs/CARRIBRARY_READING.md).
- Guest invitations: share a single event with someone outside the household
  through a link. They see that one event, answer going / maybe / can't make it,
  and leave a note — no account, and the link can be revoked or left to expire.
- Profiles and permissions, notifications, offline queueing with safe replay,
  backup/restore/export, and diagnostics. Device notifications are per device:
  browsers use their own permission, and the Android app uses a native channel
  (Android 13+ asks at first enable) so alerts reach the phone instead of
  silently failing. In a browser with Web Push over HTTPS, alerts can also
  arrive while FCC is closed: the server creates the reminder or weather alert
  in the background and sends an encrypted payload through the browser maker's
  push service, with no FCC cloud account or subscription. The Android app and
  TV clients do not receive closed-app push. Closed-app browser push passed
  automated, headless-browser and real-phone checks (Samsung Galaxy S26 Plus,
  Chrome, browser closed from recents).
- TV pairing: scan the TV's QR with a signed-in parent's phone and approve it;
  a pairing code remains available as a fallback. Approved devices are listed
  and can be revoked from **Settings → Devices**.
- TV profiles: choose an avatar for personal chores, points, rewards and dates.
  Adult views require their PIN or password. Remote arrows reach scrolling
  content; OK selects, Blue switches profiles and Red returns home.
- Weather that is part of the dashboard: an icon-led badge with a three-day
  forecast, ten conditions, and a sky that actually rains, snows, fogs up or
  flashes when the weather does. NWS and MET Norway are the free defaults, with
  no account or subscription; Open-Meteo is optional for licensed commercial
  use. Weather animation has its own switch and an intensity setting, and it is
  drawn under the seasonal scenes.
- Optional seasonal celebrations: local cartoon art and the pack's own animation
  frames in sixteen animated canvas scenes, individual effect controls, previews,
  and reduced-motion/low-power handling. Both features start disabled.
- Kiosk wall display: pages from Kiosk Studio, with minute-by-minute updates,
  whole-interface pixel shifting, scheduled dimming and a screen-off overlay.
  Display protection is optional and independent of the selected theme; it
  reduces static-image exposure but is not a guarantee against OLED burn-in.
- Family Frame: a photo frame on the TV the household already has. One
  press of a kiosk tile opens a full-screen slideshow of a family album; Back
  returns. Albums live on the household server. A relative outside the home can
  add photos through a one-album upload link that cannot read anything back, and
  the owner can revoke it or require approval. GPS and other photo metadata is
  removed before storage. Each TV keeps its own album and startup/idle setting,
  off by default, and can be deleted from the screen list without deleting its
  photos. See [`docs/FAMILY_FRAME.md`](docs/FAMILY_FRAME.md).
- FCC Kiosk Studio: the kiosk itself. One Settings heading holds a playlist of
  up to twelve household pages, eight presets and custom layouts, per-page
  dwell, transitions, schedules, skip-empty rules, manual-only pages, access
  guards and display protection (rotation, transition, pixel shift, dimming and
  screen off). Also includes independent named display profiles opened with
  `?display=<key>`, a permission-filtered display feed, finance lock handling, a
  target-size preview, an animated countryside weather page, **Family Frame** as
  a page, and **Launch kiosk**. A profile a manager allows edits its own pages in
  the same Kiosk Studio entry. See [`docs/KIOSK_STUDIO.md`](docs/KIOSK_STUDIO.md).
- Appearance: six color schemes — **Modern Slate** (default dark),
  **Warm Home** (default light), **Forest**, **Sunset**, **Midnight Blue** and a
  **High Contrast** accessibility scheme — plus a custom editor for the accent,
  background, panels, text, borders and focus ring, all checked for contrast.
  Backgrounds can follow the scheme, use a built-in gradient or solid colour, or
  be your own photo, with an adjustable readability layer, prepared blur and
  panel opacity. Devices can also follow their own light/dark setting. By
  default, every phone and computer keeps its own look. A household manager
  decides in **Settings → Branding & Appearance** whether TVs and kiosks follow
  the saved household look (the default) or keep the look saved on each screen,
  with the switch **Use this device's themes and colors on connected devices**.
  **Apply to TVs and kiosks** publishes the household look and leaves the
  manager's own phone or computer on its private look. **Apply to all devices**
  publishes the look and turns on **Use the household look on all devices**, so
  phones, computers, TVs and kiosks all follow it. Turn that switch off to let
  phones and computers use their private looks again. Use **Save on this device
  only** to keep a private look on the manager's phone or computer.
- Weather and time landscape packs: the protected original 16-image countryside
  pack and up to ten household packs, with a downloadable ZIP template, editable
  copies, per-scene photo replacement and ZIP upload. Photos are stored in the
  household database and included in database backups. See
  [`docs/TV_PROFILES_AND_VISUALS.md`](docs/TV_PROFILES_AND_VISUALS.md).
- Theme-aware identity: the shipped logo and splash screen are layered SVG drawn
  from the current colour tokens, so every scheme — including a family's custom
  one — gets matching artwork with no rebuild and no colour filters. Uploaded
  logo and welcome images replace the drawn artwork. The saved scheme is applied
  before first paint, so a light-themed device never flashes the dark default.
- White-label branding: an administrator can rename the installation, add a
  logo, launcher icon and welcome image, choose a tagline, welcome message and
  dashboard greeting, and pick one of four bundled typefaces from
  **Settings → Branding & Appearance → Branding**. It applies to the header,
  welcome and loading screens, browser tab, installed web app manifest and TV
  shell, is validated and resized before upload, can be exported, imported or
  reset to **Family Command Center**, and can hide the product credit entirely.
  See [`docs/BRANDING.md`](docs/BRANDING.md).

**Deliberately not built yet** (see the phasing in `docs/ARCHITECTURE.md`):
email delivery, native closed-app push for the Android and TV apps, and
smart-assistant integrations. The database and API leave room for each of
them, and none is required for the app to work.

## Documentation

- [`COMMERCIAL-RELEASE-READINESS.md`](COMMERCIAL-RELEASE-READINESS.md) — proposed commercial release gates and known priorities (v1.0, December 14, 2026; not a completed audit); [0.9.9 gate snapshot](docs/COMMERCIAL_READINESS_STATUS.md)
- [`IMPLEMENTATION.md`](IMPLEMENTATION.md) — original Kiosk Studio implementation specification; current behavior in [`docs/KIOSK_STUDIO.md`](docs/KIOSK_STUDIO.md) and reconciliation in [`docs/KIOSK_STUDIO_RECONCILIATION.md`](docs/KIOSK_STUDIO_RECONCILIATION.md)
- [`docs/VISUAL-REFINEMENT-STATUS.md`](docs/VISUAL-REFINEMENT-STATUS.md) — visual refinement status, evidence and blockers (captured before the 0.9.9 version bump); [baseline](docs/VISUAL-BASELINE.md)
- [`docs/INSTALL.md`](docs/INSTALL.md) — install, run as a service, HTTPS, remote access
- [`docs/CADDY_WITH_OTHER_APPS.md`](docs/CADDY_WITH_OTHER_APPS.md) — run FCC and another app behind one existing Caddy service
- [`docs/UPGRADING.md`](docs/UPGRADING.md) — in-place upgrades for every package, without uninstalling
- [`docs/CALENDAR_SYNC.md`](docs/CALENDAR_SYNC.md) — click-by-click Google, Microsoft 365 and CalDAV setup, permissions and credential storage
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — stack decisions, data model, sync, security
- [`docs/BACKUP.md`](docs/BACKUP.md) — backups, restore, moving to new hardware
- [`docs/MESSAGING_AND_ALERTS.md`](docs/MESSAGING_AND_ALERTS.md) — family messages, confirmations, NWS alert ingestion, lifecycle rules and limits
- [`docs/FAMILY_FRAME.md`](docs/FAMILY_FRAME.md) — the TV photo frame: albums, guest upload links, approval, per-TV startup and photo privacy
- [`docs/TV.md`](docs/TV.md) — Samsung Tizen build, signing, install, remote keys
- [`docs/ROKU_AND_GOOGLE_TV.md`](docs/ROKU_AND_GOOGLE_TV.md) — Google TV and native Roku clients, build commands, validation and current limits
- [`docs/FIRE_OS.md`](docs/FIRE_OS.md) — Fire tablet and Fire TV APKs, release signing, Amazon Appstore checklist and review access
- [`docs/TV_PROFILES_AND_VISUALS.md`](docs/TV_PROFILES_AND_VISUALS.md) — personal TV views, calendar visibility, weather and seasonal effects; [`docs/WEATHER_PROVIDERS.md`](docs/WEATHER_PROVIDERS.md) — free NWS/MET Norway weather, cache rules, attribution and the optional Open-Meteo key
- [`docs/DISPLAY_EXPANSION_AUDIT.md`](docs/DISPLAY_EXPANSION_AUDIT.md) — display feature audit and next priorities
- [`docs/BRANDING.md`](docs/BRANDING.md) — white-label name, logo, fonts, export/import, platform limits
- [`docs/LEGAL.md`](docs/LEGAL.md) — distribution, privacy-policy and terms checklist; the in-app pages are templates, not legal advice
- [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) — bundled Caddy/Node/font/library licences and attributions

## Project layout

```
server/            Fastify API, database, services, routes
shared/            Types and permission rules shared by server and web
web/               React app + PWA assets (manifest, service worker, icons)
tizen/             Samsung TV shell packaged by scripts/build-tizen.mjs
android/           Thin WebView shell packaged by scripts/build-android.mjs
linux/             AppImage/Flatpak launcher, desktop entry and icons
scripts/           Dev runner, icons, backup/restore, installers, release packaging
tests/             node:test suites (API, recurrence, backup)
docs/              Installation, architecture, backup, TV guides
data/              Your database and backups (created at runtime, git-ignored)
config/            Optional fcc.config.json (git-ignored; see the example)
```

## Notes on safety

- Sessions are random 256-bit tokens in `HttpOnly`, `SameSite=Lax` cookies;
  passwords and PINs are stored as salted scrypt hashes.
- Every mutating API call checks the session's permission on the server.
- Financial data is withheld from TV sessions until a parent enters their PIN,
  and that decision is made on the server, not in the browser.
- Nothing is sent anywhere: no telemetry, no fonts or scripts from CDNs, no
  external calls at all unless you later configure an integration.

Family Command Center is built for one household per server. Do not expose the
internal Node port directly to the internet; use a VPN or the installer's
optional Caddy HTTPS mode described in `docs/INSTALL.md`.

## Cookbook, goals and invitations

The source now includes a household Cookbook with manual entry, reviewed website
imports, private photos, search, favorites and categories. Every recipe has a
category; a recipe with none goes to Miscellaneous, and the family can add its
own category names. Recipes connect to the weekly meal
plan with saved cooking details, serving adjustments and reviewed grocery transfers.
Chores include point goals and
parent-reviewed rewards. Settings includes editing existing profiles, a searchable
emoji avatar picker and QR codes for private household invitations. TVs connect
by scanning their QR with a signed-in parent’s phone and tapping Approve TV.

Dishweaver (formerly Reelcipe) on Android pairs with FCC once by QR code and then
keeps recipes and the weekly meal plan in sync on its own; see
[Dishweaver sync](docs/REELCIPE_SYNC.md).

See [Cookbook usage and scope](docs/COOKBOOK.md),
[household workflows](docs/HOUSEHOLD_WORKFLOWS.md),
[the feature comparison and plan](docs/FEATURE_REVIEW.md) and
[release verification and remaining work](docs/RELEASE_NOTES.md).

See [Connect devices](docs/CONNECTIONS.md) for local/public addresses, connection QR codes, native invitation handoff and generic distribution builds.

The Android app includes Scan QR code for server setup, accepting invitations inside the app, and approving TVs. QR camera frames remain on the device.

FCC OS is an additional Linux appliance deployment under active development.
See the [engineering prototype and live-image instructions](platform/fcc-os/README.md)
and [repository audit and implementation plan](platform/fcc-os/docs/AUDIT_AND_PLAN.md).

## Licensing

FCC uses the **FCC Source-Available Proprietary License, version 1.0**.
Source inspection and private household builds are permitted. Resale, public
redistribution, rebranding for distribution, and hosted or organizational use
require separate written permission. Current development software is available
for personal, noncommercial household use; future pricing remains undecided.
See [LICENSE.txt](LICENSE.txt) for the full terms. Third-party components retain
their own licenses.
