# Commercial readiness status — working snapshot

**Date:** December 16, 2026  
**Gate document:** [COMMERCIAL-RELEASE-READINESS.md](../COMMERCIAL-RELEASE-READINESS.md) (v1.0, December 14, 2026)  
**Candidate under review:** FCC 0.9.9, base commit `f3dcddf` plus the visual/kiosk change set (baseline was captured at `181cd46` plus its then-current tree)  
**Related records:** [KIOSK_STUDIO_RECONCILIATION.md](KIOSK_STUDIO_RECONCILIATION.md), [VISUAL-REFINEMENT-STATUS.md](VISUAL-REFINEMENT-STATUS.md), [REVIEW_2026-12-13.md](REVIEW_2026-12-13.md)

## How to read this snapshot

`COMMERCIAL-RELEASE-READINESS.md` owns the gate definitions, priorities and PASS
rules. It states that it is a proposed control document, not a completed audit,
and requires PASS on the exact signed release candidate plus owner sign-off
(`LAUNCH-05`).

**This snapshot marks no gate PASS.** The table is a status delta keyed by gate
ID for areas touched by recent kiosk/visual work; unlisted gates remain open as
written in the gate document. No release was published. The 0.9.9 packages were
built into `release/0.9.9/`; `release/0.9.8/` was not changed.

## Status delta

| Gate | Status | Evidence and open action |
| --- | --- | --- |
| BUILD-03 | IN PROGRESS | The 0.9.9 packages and `SHA256SUMS` are in `release/0.9.9/`. Earlier temporary `.deb`, Linux `.tar.gz` and unsigned `.wgt` verification packages were built from the pre-commit visual-refinement tree; extracted `.deb` and `.tar.gz` both served and passed the full visual browser harness with `--assert`, and packaged server trees contain the NWS/MET adapters. Build and test the exact signed release candidate and record hashes. |
| BUILD-06 | NOT CHECKED HERE | Earlier [December 13 source review](REVIEW_2026-12-13.md) recorded a clean npm audit then. Re-run secret/dependency/image scans on the candidate. |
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
| QA-06 | IN PROGRESS | 0.9.9 source suite: 364 tests, 363 pass, 1 skipped, 0 fail (includes focused visual tests 4/4). The visual browser harness (including remote D-pad scroll), Tizen 10/10 simulation, and kiosk calendar edge-case/cookbook browser checks ran on the pre-bump visual-refinement tree and temporary `.deb`/`.tar.gz` packages; they were not rerun on the rebuilt 0.9.9 packages. Evidence is in [VISUAL-REFINEMENT-STATUS.md](VISUAL-REFINEMENT-STATUS.md). Exact-candidate P0 regression evidence remains. |
| DIST-01 | BLOCKED | Unsigned generic `.wgt` was rebuilt and inspected (config version 0.9.9, no preset server). Samsung signing identity, Seller Office checklist and real-device install/update remain. |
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

1. Build and test the exact signed release candidate for each included channel
   and record hashes (`BUILD-03`, `DIST-01`, `TV-01`–`TV-03`).
2. Capture clean-package weather evidence and confirm no unauthorized Open-Meteo
   request (`WX-02`, `WX-03`, `LEGAL-04`).
3. Complete legal/artwork/licence review and independent security review
   (`LEGAL-*`, `SEC-12`).
4. Decide open Kiosk Studio product questions: legacy `kioskPanels` migration,
   announcements/emergency-message surface, named schedule profiles, calendar
   view choice, Kitchen recipe actions and room-preset library.
5. Run physical-device accessibility, remote/PIN, soak and restore acceptance
   before owner sign-off (`TV-*`, `UI-02`, `QA-04`, `LAUNCH-05`).
