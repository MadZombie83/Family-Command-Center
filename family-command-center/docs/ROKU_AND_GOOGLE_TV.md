# Roku and Google TV clients — development handoff

December 9, 2026; packaged for 0.9.8 on December 11, 2026, 0.9.9 on December 16, 2026 and 1.0.0 on December 17, 2026; a 1.0.1 candidate was prepared on December 20, 2026. The Google TV APK
and Roku sideload ZIP are built by `npm run package`; neither is a store package
and neither has been installed on physical TV hardware. Existing phone, Tizen
and appliance setup work is preserved. Builders read the current `package.json`
at build time, so a release does not need a version edit here.

## Google TV / Android TV

A separate application ID, `com.familycommandcenter.tv`, prevents the TV from
inheriting an Android phone's saved address or privileged browser session. Its
Leanback launcher, landscape activity, banner and optional touchscreen manifest
are in `android/tv/`. It requests network/multicast access, not camera or
notification permissions.

The native connection screen searches `_fcc._tcp` for 12 seconds using the same
bounded discovery helper as the phone. Several servers can be listed; selecting
one checks its health endpoint before saving it. Manual local HTTP/public HTTPS
addresses remain available. Packaged files contain no household hostname.

The TV opens `/tv-connect` directly so an unapproved TV receives phone-approval
QR pairing even over public HTTPS. Approved devices open the existing FCC web TV
interface: profile picker, then the Kiosk Studio display for the person who
signed in, with that person's own chores and calendar. The Family overview keeps
the household view. Weather and the server-published appearance apply to both. Google TV's user-agent
marker and persisted shell flag keep TV mode locked through navigation/reloads.
An expired/revoked managed TV returns to QR pairing instead of a phone login.

- D-pad/OK use FCC's existing web spatial navigation; the setup screen also has
  explicit Up/Down/OK handling and visible focus.
- Back returns through FCC; on the QR screen it offers change server/exit.
- Connection settings and Exit are reachable on the profile selector, including
  remotes without a Menu key. Menu, where available, offers profile/server/exit.
- Returning to the foreground opens profile selection again.
- TLS failures return to setup; certificates are never bypassed. Top-level
  navigation is restricted to the selected origin and bundled setup page.
- The device needs a working Android System WebView. A missing provider gets a
  native explanation with a usable Back/Exit path, not a blank screen.

Build:

```sh
npm run google-tv:build
adb install -r android/build-google-tv/family-command-center-google-tv.apk
```

Amazon Fire TV uses the same TV shell with a Fire OS 5+ minimum and a separate
output. See [`FIRE_OS.md`](FIRE_OS.md).

`npm run package` also builds this APK when an Android SDK is found.

This build flavor has its own output directory and uses the existing persistent
Android signing key; it does not overwrite the phone APK. The current script
produces a sideload APK, debug-signed by default. Google Play submission,
release-signing/AAB work and store acceptance have not been completed.

## Roku

Roku is a native BrightScript/SceneGraph client in `roku/`, not a WebView port.

1. Enter the local HTTP or public HTTPS server address once. A bare private IP
   gets FCC's default 8123 port; complete URLs use their explicit/default port.
2. Scan the TV approval QR using a signed-in parent's FCC phone, compare its code
   and approve it. There is no parent password or invitation token baked in.
3. Select a personal profile, or Family overview. Adults and children with a
   PIN or password require it; the Family overview opens without a secret. A
   wrong secret does not erase the device approval.
4. Navigate the read-only list with Up/Down/OK; select a row for its details.
   Back returns to profiles. Options switches profile or changes the server.

Personal display includes today's/overdue/upcoming chores, points, savings goal,
reward catalog and relevant dates. Family overview includes calendar, household
chores and shopping for the whole household. It has no edit or check-off action.
Data refreshes every 30 seconds; interrupted connections retain the last display
with a retry notice. Session revocation removes approval and returns to pairing.
Profile switching clears the old display before locking it on the server. No
previous adult view is restored on app launch.

### Manual Roku acceptance: Family overview

Run this on a paired Roku with a phone. The automated Roku test checks the API
and the scene source, not the scene on the device.

- [ ] Open **Options → Switch profile**. Confirm **Family overview** is listed.
- [ ] Select **Family overview**. Confirm no PIN or password dialog opens.
- [ ] Confirm the display shows the household name, calendar, chores for more
  than one member, and the shopping list.
- [ ] Confirm there are no edit or check-off controls. Section headings do
  nothing; data rows open details only.
- [ ] On the phone, turn **Settings → TV editing lock** off. Reopen the Family
  overview; confirm it still has no edit controls.
- [ ] Select a parent or a child with a PIN/password. Confirm the secret dialog
  opens. Select a child without a secret; confirm it opens directly.
- [ ] Press Back from the Family overview. Confirm the chooser opens. Relaunch the
  app; confirm it starts at the chooser, not the previous adult display.

Built-in/custom palette colors come from the same shared theme module as the
web app. The native endpoint reuses existing permission-filtered household/day
services. It exposes no write action, financial payload, credential hash or
other viewer's personal data. QR PNGs are generated locally on FCC and kept in
Roku's temporary app storage. The server origin and revocable TV session are
stored in the app registry; adult PINs/passwords are not persisted. HTTPS uses
Roku's CA bundle and certificate checks. Session cookies are domain/secure scoped.

This first Roku client does **not** render the web dashboard, Kiosk Studio
compositions, custom-photo effects, weather/seasonal canvas animation, or all
other web modules. It has no automatic server discovery yet. Emoji display
depends on the device font. Hardware QA is still required, including cookie
persistence across relaunch and QR scanning on an actual television.

Build:

```sh
npm run roku:build
# Optional new destination (existing paths are refused):
node scripts/build-roku.mjs /path/to/new-fcc-roku.zip
```

`npm run package` also builds the Roku ZIP.

The builder stamps all three version fields from `package.json`, copies the
approved launcher icon, and creates a developer-mode sideload source ZIP. It is
not an encrypted/signed Roku store package. Store graphics, device-side
packaging/signing and certification remain separate work. Target modern Roku
firmware with Standard keyboard/PIN dialogs and secure-cookie support (OS 12+).

## Server and shared changes

Rebuild the server as well as the new TV clients:

- `GET /api/tv/display` is a TV-only, `private, no-store` native presentation.
  Locked/unavailable profiles are refused. Child data is scoped server-side.
- Existing device pairing, session revocation and TV profile endpoints are reused.
  No alternate authentication scheme or database migration was added.
- Pairing start now returns `qrPng` alongside the unchanged existing `qr` field;
  the PNG includes the full QR matrix and quiet zone for native image nodes.
- Theme definitions moved to `shared/themes.ts`; the old web module re-exports
  them, preserving existing imports. Roku cannot drift to a second palette map.

## Validation and remaining checks

Passed: Android Java source compilation (SDK 36), TV vector-resource compilation,
BrightScript parsing/validation with package creation/staging disabled, script
syntax checks, and shared typecheck. The native PNG was independently decoded
by Java ImageIO + ZXing to the exact approval URL. Automated TV tests cover
unapproved redemption, bearer/cookie TV grants, wrong PIN, locked viewers,
sibling-data isolation, deactivation/revocation, read-only enforcement, shared
custom colors, PNG pixels/quiet zone and Google TV discovery/selection/focus.

The December 9 broad suite run recorded 224 passes, one skipped live Carribrary
contract and one cancelled reading-UI test. The reading UI passed all nine tests
when rerun alone; the original broad run remains recorded with its cancellation.
The 1.0.0 release packages were built from the 1.0.0 source; the 1.0.1 candidate is not packaged yet. See the release checks.
See `.temp/native-tv-regressions.log` for the actual run.

Neither client has been sideloaded/tested on physical Roku/Google TV hardware.
Before distribution, verify remote-only setup and long-list navigation, local
HTTP and public HTTPS pairing, QR readability, profile/PIN/password switching,
sleep/resume, network interruption/restart, appearance changes, grant revocation
and app relaunch. Google TV additionally needs a representative WebView version
and a remote without colored/Menu buttons. Roku needs real dialog, cookie,
registry and image-node validation; static analysis is not a device emulator.

References: [Android TV app requirements](https://developer.android.com/training/tv/get-started/create),
[Roku SceneGraph](https://developer.roku.com/dev/docs/scenegraph),
[Roku networking/cookies](https://developer.roku.com/dev/docs/ifhttpagent),
[Roku image nodes](https://developer.roku.com/dev/docs/poster).
