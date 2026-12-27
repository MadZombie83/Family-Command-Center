# Development status — family messaging and official emergency alerts

Source handoff received November 23, 2026 (target 0.7.0+). Release packaging is
left to the owner: this file records what exists, what was built, and what is
next so an interrupted session can resume without re-inspecting everything.

## Current status (1.0.3, December 27, 2026)

This is still the November 23 messaging and alerts handoff. FCC 1.0.3 is a
safety and surfacing patch: secrets are masked in Connections and Server setup,
the VAPID private key moved to `data/push-vapid.json` and is excluded from new
snapshots, push status and subscribed devices live in Notifications, multi-zone
alert banners stay one line, My Reading links to Carribrary, and automatic
backups have retention and failure status. FCC 1.0.2 added self-hosted browser
Web Push for closed apps, a background reminder and NWS alert scheduler, and
updated honest-limit copy: closed-app push is browser-only, passed automated,
headless-browser and real-phone closed-app checks on a Samsung Galaxy S26 Plus,
and still has no Android/TV closed-app push. FCC 1.0.1 added opt-in LAN
HTTPS, Family Frame upload and storage controls, Kiosk Studio text scaling,
shared spending totals across Bills, dashboard and kiosk, scene pack removal and
security hardening; 1.0.0 added all-device household appearance,
delete actions for household records and TV screens, and TV/narrow-column
layout fixes; 0.9.9 added the module organizer, guided first-run setup with the
module step, Carribrary and Dishweaver marks, Kiosk Studio refinements and
visual readability work; 0.9.8 added the wall Cookbook page and 0.9.7 added
reading covers and the durable personal appearance. The messaging and alert
model below is unchanged. Windows, macOS, Linux, Raspberry Pi, Android, Google
TV, Tizen, Roku and the FCC OS images ship from this source. The open items in
"Not in the codebase yet" are still open.

Last updated **December 3, 2026** for the content below; current status checked
**December 27, 2026** for 1.0.3.
See [MESSAGING_AND_ALERTS.md](MESSAGING_AND_ALERTS.md) for the data model,
permission rules, lifecycle guarantees and verification. Visual refinement (verified before the 0.9.9 version bump; V-00 to V-04 partial,
with screenshots and checks) is recorded in
[VISUAL-REFINEMENT-STATUS.md](VISUAL-REFINEMENT-STATUS.md) and
[VISUAL-BASELINE.md](VISUAL-BASELINE.md). The recovered source documents now sit
at the repository root: [COMMERCIAL-RELEASE-READINESS.md](../COMMERCIAL-RELEASE-READINESS.md)
(release gates), [IMPLEMENTATION.md](../IMPLEMENTATION.md) (original Kiosk Studio
specification), [KIOSK_STUDIO_RECONCILIATION.md](KIOSK_STUDIO_RECONCILIATION.md)
(reconciliation and reported conflicts) and
[COMMERCIAL_READINESS_STATUS.md](COMMERCIAL_READINESS_STATUS.md) (gate snapshot;
no gate marked PASS).

## Inspected inventory (what FCC already has)

| Area | Reality in the source |
| --- | --- |
| Household, auth | SQLite household row, password/PIN login, sessions table, same-origin checks on mutations, `assertSameOrigin` on every write route |
| Roles | `admin`, `parent`, `child`, `guest` in `shared/types.ts`; a permission table in `shared/permissions.ts` with per-role defaults and explicit per-profile grants. Server-side `requirePermission` guards every route; UI hiding is never the control |
| Devices | Phone QR approval plus pairing codes (`server/routes/pairing.ts`, `device-connect.ts`), revocable device grants, TV profiles, optional child PINs and the no-PIN read-only Family overview |
| Live sync | Server-Sent Events at `/api/sync/stream`; scope names (`chores`, `bills`, `settings`, …) drive `useResource` refreshes |
| Notifications | `notifications` table, `server/services/notifications.ts` generates chore/bill/event reminders (quiet hours respected), `GET /api/notifications`, read/read-all, an `admin/test-notification` endpoint. 0.8.0 added open-device delivery. 1.0.2 adds self-hosted Web Push (`server/services/push.ts`, `server/routes/push.ts`, migration 34 `push_subscriptions`, VAPID key in `data/push-vapid.json` with legacy migration from `meta`, service worker `push`/`notificationclick` handlers) and `server/services/notification-scheduler.ts` background reminders and NWS alert refreshes |
| Calendars | Google and Microsoft OAuth connections, subscribed ICS feeds, guest invitations for one event, all-day support, per-profile visibility |
| Routine modules | Chores and rewards, groceries, cookbook and meal planner, bills with a finance unlock, trips |
| Weather | Automatic NWS (US) / MET Norway (worldwide), provider-specific shared SQLite cache with random refresh, NWS-to-MET fallback, optional Open-Meteo commercial key, local solar phase, 16 local countryside images, ten WMO conditions, wind/precipitation/daylight, an icon badge and an animated sky from the supplied weather pack; protected original and household landscape scene packs stored in SQLite, with template download, ZIP import, editable copies, per-scene replacement and removal (an in-use pack returns the background to the original pack) |
| Display | Canvas renderer for 16 seasonal scenes, kiosk panels and rotation, display protection, TV read-only mode and Exit confirmation |
| Offline | Device-scoped change queue with safe replay, cached resources, service worker shell with Web Push `push` and `notificationclick` handlers |
| Ops | One-command backup/restore/export, diagnostics, installers for Linux, Windows and macOS, Raspberry Pi archive and card image, Android and Google TV apps, Tizen widget, Roku sideload package and FCC OS images |

## Not in the codebase yet

- Safety check-ins and preparedness plans (household emergency broadcasts and
  their confirmations now exist inside messaging).
- Native closed-app push for the Android and TV apps. Browser Web Push exists in
  1.0.2; Android WebView and TV clients still receive notifications only while
  the app is open.
- IPAWS or state/local alert feeds beyond what the NWS relays; no alert history
  view beyond the current lifecycle.

## Milestones

| # | Milestone | Status |
| --- | --- | --- |
| 1 | Architecture review and this inventory | Done (this file) |
| 2 | Family messaging MVP (direct, groups, announcements, permissions, history, live delivery) | Done: conversations, members, messages, receipts, SSE delivery and `/messages` |
| 3 | Official NWS alerts MVP (server-side ingestion, geo targeting, lifecycle, watch/warning views) | Done: saved places, NWS zone polling, cached lifecycle, banner and `/alerts` |
| 4 | Unified notification infrastructure (messages + alerts, per-device delivery status) | Done for producers: messages and Severe/Extreme alerts write the shared notification table; per-device status is still the OS's own |
| 5 | Emergency coordination (broadcasts, acknowledgements, check-ins, plans) | Partial: announcements and emergency broadcasts with per-person confirmations ship; check-ins and preparedness plans do not |
| 6 | Visual integration of weather/alerts | Done: routine weather art, icons, ambient scenes, and alert-driven tornado, flood and wildfire warnings that pause seasonal showings |
| 7 | Broader alert sources (IPAWS access, state/local feeds) | Not started; access requirements unverified |
| 8 | Hardening and regression testing | Ongoing. The 241 of 242 count is the November 23 baseline, not the 1.0.1 result; run `npm test` for the current count. Typecheck passes for 1.0.1. |

## Alert-driven sky (December 2, 2026)

- `web/src/lib/alert-scene.ts` maps the active NWS snapshot to a hazard scene.
  Only an Extreme or Severe alert whose **event name** is a tornado, flood or
  wildfire warning (or emergency) selects one. Watches, advisories, Red Flag
  warnings, severe thunderstorm warnings and unrelated warnings never do, so the
  artwork cannot imply a hazard the weather service did not publish.
- `DisplayVisuals` passes that hazard to `weather-scene`, which draws the hazard
  plate as the sky. Seasonal showings are cleared and none starts while it is
  active. The scene needs no weather location, so an alert still reaches a
  display whose ambient weather is switched off; a live reading's real rain or
  snow keeps falling over the plate.
- A stale snapshot keeps the last official scene until the alert expires or a
  successful refresh ends it, matching the banner's rule that an outage is never
  an all-clear. Reduced motion, low power, a hidden tab and the kiosk screen-off
  still stop it, and the banner and Alerts page remain the worded source.
- The banner, the sky and the Alerts page share
  `web/src/lib/alerts-feed.ts`: one snapshot, one in-flight request and one poll
  while any reader is mounted. A failed poll keeps the last official copy. A
  personal TV view does not activate the feed at all, so it still reads only its
  own display.
- Decorative showings now wait for `IDLE_WINDOW_MS` (60 seconds) with no
  pointer, key, wheel or touch input — the kiosk's own inactivity window, now
  shared from `web/src/lib/idle.ts` so the two cannot drift. `useIdle` owns the
  effects clock; a showing already on screen finishes, and an official hazard
  pauses showings regardless of idle time.

## LAN HTTPS origin (December 20, 2026)

The server can serve a separate LAN HTTPS address on the home network. See
[ARCHITECTURE.md](ARCHITECTURE.md#lan-https) for the configuration, certificate
checks, listener, reload and request-boundary rules. The Server setup card and
certificate reload are covered by `tests/local-https.test.ts`,
`tests/local-https-ui.test.ts` and `tests/local-https-browser.test.ts`.
Automated tests pass. Not deployed; real phone tests remain unverified.

## Verification record — December 20, 2026

After restoring `HEAD` to `4e14218`, these checks passed on the current
working tree:

- `npm run typecheck`, `npm test` (447 tests: 446 passed, 1 skipped, 0 failed)
  and `npm run build`.
- `sh platform/fcc-os/tests/check.sh`: 30 Node tests and 15 Python tests.
- `npm run test:browser:tv-weather` and `npm run test:browser:scene-packs`.
- Production and full `npm audit`: 0 known vulnerabilities.
- Secret-pattern scan: no matches.

The repeatable public-source staging step is in
[PUBLISHING.md](PUBLISHING.md); it does not commit, push or publish. A review
stage from this uncommitted tree passed `--verify` (install, typecheck, tests
and build) with 1,081 files, no absolute home paths and no parked Cast/Alexa
files.
The 1.0.1 source changes are in commit `0124a13` (`release: prepare 1.0.1`).
On that commit, `npm run typecheck`, `npm test` (447 tests: 446 passed, 1
skipped, 0 failed) and `npm run build` passed. The 1.0.1 packages and the FCC OS
ISO are built in `release/1.0.1/`: 12 package files and
`FCC-OS-Live-1.0.1-amd64.iso` (SHA-256
`1f1ccc5e98bc9753cea0259e5766aa98bce57977a8692fb1ef762e7d88e3c2e9`), with
`SHA256SUMS`; every checksum matches. Commit `13aa646` makes the FCC OS storage
guard name the missing persistence volume and Temporary live mode when systemd
bind-mounts the storage paths; `sh platform/fcc-os/tests/check.sh` passed (30
Node tests and 15 Python tests), and the ISO was rebuilt from that commit. The
FCC OS boot harness passed two UEFI runs on the rebuilt ISO, one at a time: a
temporary boot (`/api/health` reported version 1.0.1 and the kiosk painted its
screen) and the persistent-entry refusal control (FCC did not start without a
persistence volume, and the startup screen named the missing `fcc-persistence`
volume and Temporary live mode). The first refusal attempt on the rebuilt ISO
left a blank white startup page and failed; the repeat with the same image
passed. The ISO is not split into parts for GitHub upload and has no
final-image license audit yet. The next release work is a fresh-install and
upgrade check, then publishing after owner approval.

## State record — December 27, 2026

The project moved to `/path/to/family-command-center`, and
`/path/to/user/Family Command Center` is now a symlink to that path. The old
copy on the home disk was deleted. From the symlink path on the 1.0.1 working
tree (HEAD `dab9d17`): `pwd -P` resolves to the new path, `package.json` is
version 1.0.1, `git status` lists only the same 4 modified scripts/tests, and
`npm run typecheck` passed. `npm test`: 448 tests, 447 pass, 1 skipped (the live
Carribrary check), 0 fail. `sha256sum -c SHA256SUMS` in `release/1.0.1/` passed
for all 13 entries (12 packages and the ISO). The 1.0.1 build is a release
candidate record only; it is not signed and no fresh-install/upgrade run is
recorded. The remaining release next steps stay as above.

### 1.0.3 safety and surfacing state — December 27, 2026

FCC 1.0.3 masks the private ICS feed address and saved provider client IDs,
disables manager-dependent Server setup actions while the desktop manager is
disconnected, and adds sensitive-screen notes. The VAPID private key moved from
SQLite `meta` to the owner-only file `data/push-vapid.json`; legacy rows migrate
on start, new snapshots exclude the key, and old snapshots still restore. Push
status, test send and the subscribed-devices list are in Settings → Notifications;
re-login re-registers the browser subscription against the new session. The
alert banner uses the server-summarized zone list and the Alerts page shows the
full area. My Reading links to Carribrary without SSO. Scheduled backups run
from household settings with retention and last success/failure status in Data
& backups; restore remains command-line only. Checks: `npm run typecheck` passed;
`npm test` ran 457 tests with 456 pass, 1 skipped and 0 fail; `npm run build`
passed; `tests/browser/push-notifications.mjs` and
`tests/browser/settings-safety.mjs` passed in headless Chrome. All 1.0.3
packages are in `release/1.0.3/` with `SHA256SUMS`; no FCC OS ISO is included.
These UI changes were not re-tested on a real phone in this pass.

### 1.0.2 Web Push state — December 27, 2026

FCC 1.0.2 adds self-hosted browser Web Push (local VAPID keys, migration 34
`push_subscriptions`, service worker push handler) and a background reminder
and NWS alert scheduler. From the working tree on the symlink path:
`npm run typecheck` passed; `npm test` ran 453 tests with 452 pass, 1 skipped
(the live Carribrary check) and 0 fail; `npm run build` passed. Browser checks
`tests/browser/push-notifications.mjs` (headless Chrome: subscribe, Settings
push test, server notification payload, service-worker notification display,
reload and logout cleanup) and `tests/browser/android-notifications.mjs`
passed. `tests/browser/tizen-display.mjs` now passes after its kiosk checks were
updated for the current My day layout, the family-overview slots wait, and the
kiosk-lock unlock step that lets the test browser act as a computer after the TV
part. `tests/browser/tv-weather.mjs` now passes; its earlier Chrome `Inspected
target navigated or closed` error was a reload race in its wait helper. Neither
failure was caused by the push change. The default VAPID contact is the project
support address (`mailto:chezburbermerch@gmail.com`), not a localhost address
that Apple rejects; an operator can set `FCC_PUSH_SUBJECT` or `pushSubject` to
an `https:` URL or `mailto:` address. `npm run package` built
12 artifacts in `release/1.0.2/` and `sha256sum -c SHA256SUMS` passed for all
12. No FCC OS ISO is in `release/1.0.2/`; that build stays separate. Real-phone
closed-app browser push is verified. On December 27, 2026, with Droid updated
to 1.0.2 and a Samsung Galaxy S26 Plus (SM-S947U) on Android Chrome using
`https://hilsbosfcc.duckdns.org`, Derrick's browser allowed notifications and
registered Web Push (FCM). Chrome was closed from recents (no Chrome task
remained); the server then dispatched a test push and the phone showed the
Chrome notification `Family Command Center` / `Push notifications are working
on this device.` within about 4 seconds. The Droid database recorded
`last_success_at` at 05:41:10 UTC with `failure_count` 0. The standing limit for
browser closed-app push is lifted; the Android app and TV apps still have no
closed-app push.

Phone bottom menu: the 1.0.1 source and packages include the 6-item bottom tab
bar and place the weather data credit above it at phone widths, with a browser
check in `tests/browser/tv-weather.mjs`. A December 27 phone screenshot still
showed the older 5-icon scrolling menu with the credit covering it, which is
the pre-1.0.1 UI; check that the household server and the phone's cached app
are on 1.0.1.

## What 0.8.0 changed that the next milestones depend on

- `WeatherCondition` is the single condition vocabulary (ten values) used by the
  API, badge, icons and renderer; alert severity must stay a separate input, not
  a new condition.
- `web/src/lib/weather-scene.ts` accepts an `emergency` field
  (`flood | tornado | wildfire`) and draws the matching plate.
  `web/src/lib/alert-scene.ts` now supplies it from the official snapshot (see
  above), so the caller still owns the claim.
- The canvas renderer now draws weather beneath seasonal scenes and exposes
  `setWeather` / `setScenesPaused`, so an alert banner can pause decorations
  without touching the sky.
- `web/src/lib/notifications.ts` is the only notification entry point. A future
  messaging or alert producer should call it instead of touching the Web API
  directly, because the Android shell routes through a native channel.
- `useDeviceNotifications` converts new unread household notifications into
  system alerts while a screen is open. `web/src/lib/push.ts` registers
  browsers for Web Push, and `server/services/notification-scheduler.ts` runs
  reminder generation and NWS alert refreshes without a browser open.
- `server/services/push.ts` owns VAPID keys, subscriptions, receipt filtering
  and quiet hours. A new notification producer should call `createNotification`
  so push is scheduled; urgent kinds (`emergency_message`, `weather_alert`,
  `test`) override quiet hours.

## Rules carried forward (from the handoff)

1. Preserve working behaviour; do not refactor unrelated modules.
2. Do not regenerate the approved artwork; convert it, do not redraw it.
3. Do not invent official warnings, and never present household messages as
   government alerts.
4. Label cached or stale data honestly; an unreachable source is not a new
   warning.
5. Enforce every permission server-side and test privilege escalation.
6. Keep messaging usable on the LAN when the internet is down.
7. Do not run release packaging or installers; the owner builds.

## Known limitations to state in the next release notes

- Browser Web Push works over HTTPS with a supporting service-worker browser;
  the encrypted payload passes through the browser maker's push service, which
  sees the endpoint and timing but not the text. There is no FCC cloud account.
  Automated, headless-browser and real-phone checks pass (Samsung Galaxy S26
  Plus, Chrome closed from recents, Droid 1.0.2); the standing limit for
  browser closed-app push is lifted.
- Android and TV apps have no closed-app push; notifications arrive only while
  FCC is open on those devices.
- Android notifications depend on the runtime permission; the app reports the
  state but cannot grant it silently.
- Routine weather ambience is decorative and never asserts a hazard. The
  alert-driven scene is decoration for an official warning, never the warning
  itself; the banner and Alerts page carry the text.
- The alert-driven sky covers NWS tornado, flood and wildfire warnings only.
  Other warnings remain text in the banner and Alerts page, and the scene is
  decoration, never the warning itself.
