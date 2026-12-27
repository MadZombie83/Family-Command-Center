# Source publication record

Prepared December 11, 2026 from FCC source version **0.9.8**.

The repository uses a root project overview, feature list, screenshot gallery,
support/security/contribution guidance and an application source subfolder,
following Carribrary's repository layout. Application behavior was not changed
by wrapping the source in this layout.

This is a fresh source snapshot, not a push of private development Git history.
Runtime databases, private configuration, environment values, backups, signing
material, SDKs, node_modules, built packages, ISOs, developer logs, raw handoff
archives and editor/agent metadata are excluded. Private local absolute paths in
included documentation are replaced with portable examples. Third-party notices
and runtime artwork needed to build FCC are retained.

No release/tag automation is installed. No preview or stable GitHub Release,
APK/installer/ISO upload, store submission or price change is part of this work.
FCC now uses the FCC Source-Available Proprietary License, version 1.0,
following the owner’s licensing decision. Carribrary-specific pricing and
companion entitlements are not copied to FCC.

The source is supplied for development review. Existing test/validation documents
are historical records, not a claim that this exact snapshot or every physical
platform has passed a new acceptance run. See the platform-specific limits.

## December 13, 2026 update

Refreshed the sanitized application snapshot after reviewing current weather,
Fire/TV, help, license-delivery and security changes. See
[review results](family-command-center/docs/REVIEW_2026-12-13.md).
Source version remains 0.9.8; no package rebuild or version bump was performed.
The repository remains private and no release, tag or built package was created.

## ISO licensing integration — December 13, 2026

Added the existing-ISO audit, source collection tools, small inventories and
ChatGPT artwork provenance/use records. ISO staging now validates the local
compliance bundle, checks the payload runtimes/dependency lockfile, and includes
notices in both the installed system and the readable ISO root. Remastering
requires the staged-license directory and validates its checksums.

No image or package was built. The local multi-gigabyte compliance/source bundle
is excluded from this repository; another build host must restore it or supply
FCC_OS_LICENSE_BUNDLE. Final ISO package changes require a new audit before
distribution. No source offer, public release, tag or binary upload was created.

## 1.0.0 release source — December 18, 2026

Updated the application source and documentation for the 1.0.0 release with the
existing release packages. The snapshot includes the server-side kiosk lock and
Family Frame photo upload and photo picker changes present in the packaged
application. Packaging outputs, household data and private local history are
excluded from the source tree.

## Public repository and unified downloads — December 20, 2026

Family Command Center is now a public repository and the single published home for its source, release notes and downloads. The 1.0.0 preview release in [GitHub Releases](https://github.com/MadZombie83/Family-Command-Center/releases) holds every package, checksum and the split FCC OS live ISO parts. The separate Family-Command-Center-Downloads repository was retired after its downloads moved here. The repository keeps the Carribrary-style layout and the FCC Source-Available Proprietary License, version 1.0.

## 1.0.2 source and packages — December 27, 2026

Updated the application source and documentation for 1.0.2. The snapshot includes
the 1.0.1 changes (opt-in LAN HTTPS, Family Frame upload and storage controls,
Kiosk Studio text scaling, shared spending totals, scene pack removal and security
hardening) and the 1.0.2 self-hosted browser Web Push, local VAPID keys, session-bound
subscriptions, background reminder and weather-alert scheduler, and updated
honest-limit documentation. The VAPID contact defaults to the project support
address and can be set with `FCC_PUSH_SUBJECT` or `pushSubject`.

The 1.0.2 preview release holds the Linux, Windows, macOS, Raspberry Pi, Android,
Google TV, Roku and Tizen packages plus SHA-256 checksums. No FCC OS ISO is part
of this build. Browser push passed automated, headless-browser and real-phone
closed-app checks (Samsung Galaxy S26 Plus / Chrome, browser closed from
recents, Droid 1.0.2, December 27, 2026). The Android app and TV clients do not
receive closed-app push. Runtime databases, household data, signing material,
built packages and private local history remain excluded from the source tree.

## 1.0.3 safety patch — December 27, 2026

Updated the application source and documentation for 1.0.3. The patch masks
private feed and credential values on screen, moves the Web Push VAPID private
key to `data/push-vapid.json` and excludes it from new snapshots while old
snapshots still restore, puts push status and subscribed devices in
Notifications, summarizes multi-zone alert banners, adds an Open Carribrary
link without SSO, and adds scheduled backups with retention and failure status.
The 1.0.3 preview release holds the same package set and SHA-256 checksums as
1.0.2; no FCC OS ISO is included. Typecheck, 457 tests (456 pass, 1 skipped),
build and headless Chrome safety/push checks passed. The 1.0.3 UI changes were
not re-tested on a real phone.
