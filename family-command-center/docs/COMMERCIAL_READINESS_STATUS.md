# Commercial readiness status — working snapshot

**Date:** December 27, 2026 (updated from the December 16, 2026 snapshot; the gate rows below now follow the 1.0.1 build commits)  
**Gate document:** [COMMERCIAL-RELEASE-READINESS.md](../COMMERCIAL-RELEASE-READINESS.md) (v1.0, December 14, 2026)  
**Candidate under review:** FCC 1.0.1, commits `0124a13` (release prepare), `13aa646` (FCC OS storage guard) and `dab9d17` (build record). Packages and FCC OS ISO are built in `release/1.0.1/`; the earlier 1.0.0 build is in `release/1.0.0/`. The December 16 rows were written for 0.9.9, base `f3dcddf` plus the visual/kiosk change set.  
**Related records:** [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md), [KIOSK_STUDIO_RECONCILIATION.md](KIOSK_STUDIO_RECONCILIATION.md), [VISUAL-REFINEMENT-STATUS.md](VISUAL-REFINEMENT-STATUS.md), [REVIEW_2026-12-13.md](REVIEW_2026-12-13.md)

**1.0.3 safety delta (December 27, 2026):** FCC 1.0.3 masks the private ICS feed address and saved provider client IDs, disables manager-dependent Server setup actions while disconnected, and adds sensitive-screen notes. The VAPID private key moved to `data/push-vapid.json`; new snapshots exclude it and old snapshots still restore. Push status, test send and subscribed devices are in Notifications; re-login re-registers the browser. Multi-zone alert banners are summarized server-side; My Reading links to Carribrary without SSO; automatic backups have retention and failure status. Source checks: `npm run typecheck` passed; `npm test` ran 457 tests with 456 pass, 1 skipped and 0 fail; `npm run build`, `tests/browser/push-notifications.mjs` and `tests/browser/settings-safety.mjs` passed. 1.0.3 packages are in `release/1.0.3/`; no FCC OS ISO is included. The 1.0.3 UI changes were not re-tested on a real phone, and Android/TV apps still have no closed-app push. No gate PASS is claimed.

**1.0.2 Web Push delta (December 27, 2026):** FCC 1.0.2 adds self-hosted browser Web Push and a background reminder/alert scheduler. Source checks: `npm run typecheck` passed; `npm test` ran 453 tests with 452 pass, 1 skipped and 0 fail; `npm run build` passed; `tests/browser/push-notifications.mjs` and `tests/browser/android-notifications.mjs` passed. `npm run package` built 12 artifacts in `release/1.0.2/`, and `sha256sum -c SHA256SUMS` passed for all 12; no FCC OS ISO is in that folder. Real-phone closed-app browser push passed on December 27, 2026 on a Samsung Galaxy S26 Plus (SM-S947U) in Chrome with the browser closed from recents against Droid 1.0.2; the standing browser-push limit is lifted. Open gaps: Android and TV apps have no closed-app push, and `tests/browser/tizen-display.mjs` and `tests/browser/tv-weather.mjs` failed in this environment with kiosk-fixture and Chrome navigation errors. No gate PASS is claimed.

## How to read this snapshot

`COMMERCIAL-RELEASE-READINESS.md` owns the gate definitions, priorities and PASS
rules. It states that it is a proposed control document, not a completed audit,
and requires PASS on the exact signed release candidate plus owner sign-off
(`LAUNCH-05`).

**This snapshot marks no gate PASS.** The table is a status delta keyed by gate
ID for areas touched by recent kiosk, visual and release work; unlisted gates
remain open as written in the gate document. No release was published.
`release/1.0.1/` holds the 1.0.1 packages and `FCC-OS-Live-1.0.1-amd64.iso`;
`release/1.0.0/` holds the earlier build. On December 27, 2026, `sha256sum -c
SHA256SUMS` in `release/1.0.1/` passed for all 13 entries. The packages are not
signed candidates and no fresh-install/upgrade evidence is recorded here.

## Status delta

| Gate | Status | Evidence and open action |
| --- | --- | --- |
| BUILD-03 | IN PROGRESS | `release/1.0.1/` contains 12 packages, `FCC-OS-Live-1.0.1-amd64.iso` and `SHA256SUMS`; all 13 checksums matched on December 27, 2026. `release/1.0.0/` also exists. The FCC OS boot harness passed two UEFI runs on the 1.0.1 ISO (temporary live boot and the persisted-volume refusal check). Earlier `dist/` and extracted `.deb`/`.tar.gz` browser checks passed. Signing, fresh-install and upgrade tests on the exact candidate are still open. |
| BUILD-06 | IN PROGRESS | The December 20 source check recorded `npm audit` (full and production) with 0 known vulnerabilities and a secret-pattern scan with no matches, as recorded in [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md). Re-run dependency, secret and image scans on the signed release candidate and its artifacts. |
| LEGAL-02, LEGAL-03, LEGAL-04 | IN PROGRESS | Artwork origin is recorded in [ARTWORK_PROVENANCE.md](ARTWORK_PROVENANCE.md); weather defaults and Open-Meteo opt-in rules are in `docs/WEATHER_PROVIDERS.md`. Complete legal/rights review and prove no unauthorized Open-Meteo request in the package. |
| WX-01 | IN PROGRESS (source + package presence) | Working tree has NWS/MET Norway selection, fallback and override with source tests; both adapters are present in the freshly built `.deb` and `.tar.gz` server trees. Clean-install signed-package behavior across supported/unsupported geography remains. |
| WX-02, WX-03 | BLOCKED / NOT VERIFIED | Source docs/tests exist. Capture clean-install/upgrade package evidence and sanitized real upstream NWS and MET Norway responses. |
| WX-04 | IN PROGRESS (source) | Shared SQLite cache survives TV/phone reloads and FCC restarts; one cache row and refresh run per rounded location. Source tests cover the persistent MET request gate (3 hours for a U.S. location including fallback, 30 minutes Nordic, longer `Expires` time), reuse with unit conversion or forecast regrouping after a unit or time-zone change, reuse within the current provider chain and refresh for an override outside it, backup status recomputed from the current chain, corrupt-row refresh, concurrent settings sharing one request, broken replies keeping the last good forecast and original timestamp, conditional refresh, and an NWS alert outage or malformed feature entry staying stale rather than “no alerts” even when MET supplies weather. Validate on the signed package and real upstream traffic. |
| SEC-03, SEC-04, SEC-06 | IN PROGRESS | Kiosk route applies `requireAuth`; route tests cover server-side filtering, `private, no-store`, finance/trip stripping, self-edit and stale saves; editor/manager tests cover preview permission. Earlier source review covers prior fixes. Independent security testing (`SEC-12`) is still required. |
| SEC-12 | NOT DONE | Adversarial and independent security review before broad paid launch. |
| CORE-06 | PARTIAL | Kiosk finance lock and trip money/confirmation stripping have route tests. Broader financial accuracy/privacy and shared-screen acceptance remain. |
| TV-01, TV-02, TV-03 | BLOCKED | `tests/browser/tizen-display.mjs` passed all 10 browser-simulation checks on the pre-bump visual-refinement tree (numeric keypad, Backspace, focus, child permissions, slides/timing, alerts, settings, weather/effects with mocked Open-Meteo hourly payload); not rerun on the rebuilt 0.9.9 packages. Physical Samsung TV PIN/remote/focus testing on the signed candidate remains. |
| TV-05, TV-06 | PARTIAL | Model/editor/route tests cover display independence and stale-save conflict; docs describe per-display behavior. Physical per-device, portrait/landscape, reconnect and remote-editing acceptance remain. |
| TV-07, TV-08 | PARTIAL / BLOCKED | Pre-bump V-02 browser evidence (not rerun on the rebuilt 0.9.9 packages): full TV calendar 60/40 split (1078px grid / 718px agenda), 39/39 agenda rows with 0 clipped, all 39 month events including Earlier this month; Family overview calendar stacked full-width (876px grid + agenda), 14px chips median 11 characters, 21px agenda titles min 581px wide max 2 lines; remote D-pad scroll reaches the Earlier this month row; same checks passed on temporary pre-bump extracted `.deb` and `.tar.gz` packages. Couch-distance, overscan, resolutions, suspend/resume, firmware and hours-long playback remain. |
| UI-01, UI-02, UI-03 | IN PROGRESS | Visual V-01, V-02 and V-03 are implemented; V-04 is in progress; final TV overview calendar stacking, earlier-month full-title agenda rows and past-only/today-only agenda edge states were added; artwork, themes, white-label, scenes and PIN entry were preserved. Screen-reader/WCAG design-target audit, OS text scaling, native shells and physical display checks remain; no accessibility certification is claimed. |
| UI-04 | NOT CHECKED HERE | Weather pack import/export exists in source/docs per project records. Verify format, limits, versioning, fallback, removal and invalid-pack recovery on the package, or disable/do not advertise it. |
| QA-04 | NOT DONE | No 24–72 h real-device soak; only a short Chrome performance reference. |
| QA-06 | IN PROGRESS | December 20, 1.0.1 source suite: 447 tests, 446 pass, 1 skipped, 0 fail, with typecheck and build passing. December 27 run from the moved `/path/to/user/Family Command Center` path: 448 tests, 447 pass, 1 skipped (the live Carribrary check), 0 fail. Browser TV weather, scene-pack and FCC OS checks were recorded on December 20. Exact-candidate P0 regression evidence on signed packages remains. |
| DIST-01 | BLOCKED | Unsigned generic 1.0.1 `.wgt` is in `release/1.0.1/` (checksum verified). Samsung signing identity, Seller Office checklist and real-device install/update remain. |
| LAUNCH-01, LAUNCH-05 | BLOCKED | All applicable P0 items must PASS on the exact release; P1 items passed or owner-approved; release-owner sign-off remains. |

Unlisted gate groups stay open as written in the gate document. Nothing above
advances gate status beyond source or browser-simulation evidence.

## Priority and requirement resolutions

- **Release gates outrank visual polish.** The commercial document sets P0/P1
  gates; the visual handoff sets design priorities. V-01 to V-03 are
  implemented, V-04 is in progress, and P2 items V-05 to V-09 stay deferred so
  they do not displace P0 gates. Final TV overview calendar stacking and
  earlier-month full-title agenda fixes are recorded in the visual status.
- **Old Kiosk Studio spec vs newer source.** Always-on Studio, Family overview
  Home, Cookbook/My day/Family Frame additions, Studio-based signed-in TV pages
  and category-first TV calendar accents are newer working behavior. They were
  preserved, not reverted. Conflicts and gaps are in
  [KIOSK_STUDIO_RECONCILIATION.md](KIOSK_STUDIO_RECONCILIATION.md).
- **Design priority.** Where the old spec says “color-coded family members” and
  the newer visual handoff sets category accents with member avatars and labels,
  the handoff governs. This is documented, not a regression.
- **No release-readiness claim.** No gate is marked PASS without exact-candidate
  evidence; P0 in an exposed feature is not waived.

## Immediate owner/next steps

1. The 1.0.1 packages and FCC OS ISO are built and their checksums match. Do a
   fresh-install and upgrade check, finish the final-image ISO license audit,
   then publish after owner approval ([DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md)).
2. Sign and test the exact release candidate for each included channel
   (`BUILD-03`, `DIST-01`, `TV-01`–`TV-03`).
3. Capture clean-package weather evidence and confirm no unauthorized Open-Meteo
   request (`WX-02`, `WX-03`, `LEGAL-04`).
4. Complete legal/artwork/licence review and independent security review
   (`LEGAL-*`, `SEC-12`).
5. Decide open Kiosk Studio product questions: legacy `kioskPanels` migration,
   announcements/emergency-message surface, named schedule profiles and
   room-preset library.
6. Run physical-device accessibility, remote/PIN, soak and restore acceptance
   before owner sign-off (`TV-*`, `UI-02`, `QA-04`, `LAUNCH-05`).

## Phone bottom menu status

The 1.0.1 source and packages include the new 6-item bottom tab bar
(`mobile-tabs`) and put the weather data credit above it on phone widths
(`web/src/styles/display-visuals.css`), with a browser check in
`tests/browser/tv-weather.mjs`. A December 27 phone screenshot still showed the
older 5-icon scrolling menu with the credit over it; that is the pre-1.0.1 web
UI. Confirm the household server and the phone's cached app are on 1.0.1 before
closing this item.
