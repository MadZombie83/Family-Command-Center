# Visual refinement status — FCC 0.9.9 (captured on the 0.9.8 source, December 16, 2026)

Source handoff: `Assets/FCC-Buffy-Visual-Handoff-and-Mockups/FCC-VISUAL-REFINEMENT-BUFFY-HANDOFF.md`.
Baseline and source inventory: [VISUAL-BASELINE.md](VISUAL-BASELINE.md).
Screenshots and capture data: [docs/qa/visual-refinement/0.9.8-2026-12-16/](qa/visual-refinement/0.9.8-2026-12-16/README.md).
Release gates: [COMMERCIAL-RELEASE-READINESS.md](../COMMERCIAL-RELEASE-READINESS.md); [current gate snapshot](COMMERCIAL_READINESS_STATUS.md).
Kiosk Studio specification review: [IMPLEMENTATION.md](../IMPLEMENTATION.md) and [KIOSK_STUDIO_RECONCILIATION.md](KIOSK_STUDIO_RECONCILIATION.md).

All records use the handoff status vocabulary: NOT STARTED, IN PROGRESS,
IMPLEMENTED, PASS, FAIL, BLOCKED or N/A. The visual refinement was implemented
and verified before the version bump to 0.9.9. Capture files, JSON records and
the temporary package hashes below keep their original 0.9.8 labels from that
run; the same UI is included in the 0.9.9 packages in `release/0.9.9/`.
**Implementation base** is `8723f42`; the visual/kiosk changes were committed
with their documentation and evidence after the module manager (`61d6837`),
brand logos (`364a424`) and guided setup (`f3dcddf`). The baseline evidence was
captured from `181cd46` plus its then-current working tree. **Candidate** for
the evidence below was version 0.9.8; the release version is 0.9.9. `IMPLEMENTED` means the code and
automated/browser evidence exist, but a required acceptance check is still open;
`PASS` requires all listed checks to be verified.

This was an evolution pass on the existing FCC design. It did not replace the
design language, artwork, themes, white-label settings, permissions, navigation
or data. The visual changes were developed beside the existing TV and kiosk
work and committed together. `release/0.9.8/` was not changed.

A final December 16 follow-up reviewed the four reference mockups against the
captures and fixed the remaining television readability gap in the Family
overview: the compact calendar now stacks a full-width month grid above a
full-width, scrollable agenda instead of squeezing both into a half-width
column. The month agenda now adds an **Earlier this month** section, so every
event in the month (not only today and upcoming) has a full-title TV row. The
visual harness checks the stacked layout, title width, line count and full-month
agenda coverage. It also sends remote D-pad key events from the live TV focus
into the overflowing calendar panel and confirms the scroll reaches an
**Earlier this month** row; the regression fixture adds one earlier-month
event (9 extra events) for that check. The agenda empty-state and heading logic
was fixed for past-only and today-only months, and the kitchen browser test
covers both cases. The Tizen browser regression's stale Open-Meteo mock was
updated to the current hourly schema so the remote PIN/weather simulation runs
deterministically offline. Existing artwork, themes, white-label settings and
PIN code were preserved.

## Requirement records

| ID | Status | Commit | Candidate | Platform | Evidence | Issue | Next action |
| --- | --- | --- | --- | --- | --- | --- | --- |
| V-00 | PASS | `181cd46` + pre-commit tree | 0.9.8 | Repository (all platforms) | `docs/VISUAL-BASELINE.md`; `docs/qa/visual-refinement/0.9.8-2026-12-16/before/` (13 PNGs + `capture-before.json`); source inventory of tokens, calendar, dashboard, kiosk, themes, focus and PIN code | The handoff documents were recovered after this baseline was made; the baseline originally relied on `docs/REVIEW_2026-12-13.md` and `docs/DEVELOPMENT_STATUS.md` | Source records now link `COMMERCIAL-RELEASE-READINESS.md`, `IMPLEMENTATION.md` and each reconciliation record |
| V-01 | IMPLEMENTED | `8723f42` + visual/kiosk changes | 0.9.8 | Web: desktop, phone, TV browser preview | Final `after/` month/week/day/agenda light/dark/custom captures; 8 category values in dark and light; 12.5px month chips; 6px accent bars; unit tests prove 8 stored colours clear 3:1 against panel, panel2 and blended event surface for all 6 built-in themes; live auto switch changes marker and keeps 5.28:1 (dark) / 3.45:1 (light) | Room-distance reading and screen-reader review need a person; TV grid chips for long titles are ellipsized, but every month event (including earlier this month) now has a full-title row in the agenda and keeps `title`/ARIA text | Human distance check and screen-reader pass on desktop/TV |
| V-02 | IMPLEMENTED | `8723f42` + visual/kiosk changes | 0.9.8 | TV/kiosk browser preview (1920×1080 logical) | TV calendar 60/40 split (1078px grid / 718px agenda); 0 of 39 agenda titles clipped; 6 rows visible, body scrolls; agenda lists all 39 month events including an **Earlier this month** section; 19px chips, 10px bars, 25px agenda titles; 17px category + member legends (8 categories, 4 members); Family overview compact calendar now stacks an 876px full-width month grid above an 876px scrollable agenda (14px chips, median 11 visible characters; 21px agenda titles, minimum 581px wide, max 2 lines; all 39 events); remote D-pad check moves focus from the live TV control into the calendar scroll region (5 ArrowDown scroll steps, scrollTop 0→3085) and brings the Earlier this month row into view; past-only and today-only agenda headings/empty states are covered by the kitchen browser test; `tizen-display.mjs` passed all 10 checks including remote number PIN, Backspace, arrow keypad, masked dots, focus, child permissions, slides/timing, weather/effects, alerts, settings | Physical Samsung Tizen signing/install and hardware remote/PIN entry not done; earlier-month TV month-grid chips are still ellipsized but their full titles are reachable in the agenda | Sign the `.wgt` and test on the physical TV, remote and seating distance |
| V-03 | IMPLEMENTED | `8723f42` + visual/kiosk changes | 0.9.8 | Web: phone widths 320/360/390/430; 640px 200% zoom reflow | Final `after/`, `packaged-deb/` and `packaged-tar/` captures confirm phone stats 2×2 (bottom 285px, was 483px); first event at 370px (was 567px); action bar static at page end (was sticky 184px); 46px action targets; 44px nav/tab/chip targets; safe-area padding; no horizontal document overflow at 4 widths or at 640 CSS px (200% zoom of 1280px); bottom clearance check passes | Android/PWA/iOS shells not tested; root-font probe barely moves px-based text, so OS text-size scaling is not verified | Test on native phone shells and with real OS text scaling/zoom |
| V-04 | IN PROGRESS | `8723f42` + visual/kiosk changes | 0.9.8 | Web: all 6 built-in themes, custom palette, light/dark auto | Shared event tokens `--event-surface`, `--event-surface-hover`, accent width tokens, radius; `eventAccentColor()` now takes active panel/panel2/event-surface backdrops; reactive `useThemeTokens` / `useEventAccent` hook used by Calendar, Dashboard and Kiosk; live auto light/dark switch verified; legend roles and row member names in ARIA labels; 4 unit tests cover all themes and a custom panel | Token consolidation for non-calendar modules is not done; real OS text scaling and accessibility certification are not verified | Continue token/accessibility work in the P2 pass; run a real accessibility audit |
| V-05 | NOT STARTED | — | 0.9.8 | Desktop dashboard/calendar | Existing four-panel dashboard, counts, actions and all calendar views are preserved and verified in `after/` | Not a defect blocker; P2 polish for quieter hierarchy was deferred so cosmetic work does not displace commercial gates | Revisit after commercial blockers and V-04 are complete |
| V-06 | NOT STARTED | — | 0.9.8 | Kiosk pages, child views | Existing kiosk pages and child flows remain unchanged and pass the TV simulation | Deferred; broad kiosk restyling is high-touch and not needed for the V-01/V-02/V-03 fixes | Plan per-page TV layouts after V-02 hardware review |
| V-07 | NOT STARTED | — | 0.9.8 | Settings, first-run | Existing settings/setup flows and guided-setup work were preserved | Deferred to avoid conflicting with the guided-setup changes | Revisit with the setup-wizard owner |
| V-08 | NOT STARTED | — | 0.9.8 | Cookbook, shopping, finances, trips, other modules | No regressions introduced; these modules use existing tokens and functionality | Large-scope P2 module polish; deferred | Schedule as its own pass with its own screenshots/tests |
| V-09 | NOT STARTED | — | 0.9.8 | Modern Slate, Warm Home, environmental visibility | Themes and artwork were preserved; shared event tokens now emit light/dark event surfaces for all 6 themes | Preset redesign needs design approval and is P2 | Review presets and environmental visibility after V-08 |
| V-10 | BLOCKED | `8723f42` + visual/kiosk changes | 0.9.8 | All release targets | Source typecheck/build/tests; full browser harness with `--assert` on `dist/`, extracted `.deb` and extracted `.tar.gz`; `.wgt` build/inspection; NWS/MET adapters present in packaged server trees | Native-device QA, signing, store checks and owner sign-off are not done | Owner review, signed packages, native-device QA, then release decision |

### V-04 remaining scope note

The shared event tokens and contrast-safe category/member accents are complete
for calendar, dashboard and kiosk event UI across all built-in themes and
custom palettes. The broader V-04 token/accessibility sweep (settings, forms,
other pages, color-vision and screen-reader certification) remains in progress.

## Documented deviation from baseline and mockups

- **TV accent semantics:** the product has no stored "member-colour mode".
  Baseline TV event accents were member-first (first participant's colour,
  falling back to category), while desktop was category-first. The refinement
  makes TV category-first to match desktop, keeps member colours on avatars and
  the member legend, and preserves unknown-category fallback. This is a
  deliberate, documented alignment, not a silent change to a user preference.
- **Old Kiosk Studio spec:** `IMPLEMENTATION.md` describes member-coded family
  calendars. The newer visual handoff sets category accents with member avatars
  and labels as the design priority; the implementation follows the handoff and
  this conflict is recorded in
  [KIOSK_STUDIO_RECONCILIATION.md](KIOSK_STUDIO_RECONCILIATION.md).
- **Concept mockups:** not copied pixel-for-pixel. Kept FCC's text-bearing month
  views, real data, four dashboard panels, all three actions, themes, artwork
  and avatars. Rejected dots-only months, pastel block fills, invented content
  and removed panels.

## Measured before and after (same Maple House fixture)

| Check | Before | After |
| --- | --- | --- |
| Phone 430px dashboard stats | 1 column, bottom 483px | 2×2, bottom 285px |
| Phone 430px first event top | 567px | 370px |
| Phone 430px action bar | sticky, 184px tall | static at page end, 100px tall |
| Phone widths 320/360/390/430 | sticky actions; bottom rail scrolls sideways by design | no horizontal document overflow; action bar static; bottom clearance passes (bottom rail remains an intentional horizontal scroller) |
| 200% zoom reflow (640 CSS px) | not tested | no horizontal overflow on dashboard or calendar; actions static |
| Desktop month chip font | 10.5px | 12.5px |
| Desktop month accents | 4px raw category colors (some fail 3:1 on cream) | 6px display-safe accents; 8 distinct category values in dark and light; ≥3:1 on all 6 themes' panels and event surfaces |
| Tooltip/legend colour | raw stored colour | `eventAccentColor` display-only variant; stored colours untouched |
| Live auto theme switch | markers stayed dark-mode colour | marker changes `rgb(56,189,248)` → `rgb(39,132,173)`; 5.28:1 dark / 3.45:1 light |
| TV calendar columns | agenda 254px | 1078px grid / 718px agenda (60/40) |
| TV agenda titles clipped | 39 of 39 | 0 of 39 (6 visible, body scrolls; all 39 month events including earlier-month rows) |
| TV month events reachable in agenda | today and upcoming only | all month events: Today, Coming up and Earlier this month; remote D-pad scroll reaches the Earlier this month row (scrollTop 0→3085) |
| TV agenda edge states | false empty text could appear with earlier-only events; empty Upcoming heading could appear with today-only events | past-only and today-only headings/empty states corrected and covered by `kiosk-calendar-kitchen.mjs` |
| TV chip font / accent bar | 14px / 4px | 19px / 10px on full calendar; 14px / 6px on Family overview |
| TV legends | small member legend only | 8 categories + 4 members, 17px legend text |
| TV Family overview calendar | narrow half-width split squeezed agenda titles; earlier compact pass had 6 median visible chip characters at 11.5px | stacked full-width grid and agenda (876px each); 31 chips, 14px, median 11 visible characters; 21px agenda titles, minimum 581px wide, max 2 lines; all 39 events scrollable |
| Browser exceptions | — | 0 in source after, packaged `.deb` and packaged `.tar.gz` runs |

Full values are in `capture-before.json`, `capture-after.json`,
`capture-packaged-deb.json` and `capture-packaged-tar.json` under
`docs/qa/visual-refinement/0.9.8-2026-12-16/`.
The final `after` and packaged JSONs record `today`, `sourceCommit`,
`nodeRuntime`, `chrome`, the D-pad trace and all check results. The older
`before/capture-before.json` baseline has the original capture/check fields
only (no `sourceCommit`, `nodeRuntime`, `chrome`, `zoom200` or
`liveThemeSwitch`).

## Commands and checks run

| Check | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm run build` | Passed |
| Full unit test suite via `npm run test` (visual-refinement snapshot; integrated 0.9.9 suite later: 364 tests, 363 pass, 1 skipped, 0 fail) | 332 tests: 331 pass, 1 skipped, 0 fail |
| Focused `tests/visual-refinement.test.ts` | 4 of 4 passed |
| Browser harness `tests/browser/visual-refinement.mjs --assert` against `dist/` | Passed: 13 captures, 4 phone widths, 200% zoom reflow, live auto-theme switch, stacked Family overview calendar, all 39 month events in agenda, remote D-pad scroll reached the Earlier this month row, 0 browser exceptions |
| Browser harness `--assert` against freshly extracted `.deb` + bundled Node v22.23.5 | Passed: 13 captures, 4 phone widths, same checks including remote D-pad scroll, 0 browser exceptions |
| Browser harness `--assert` against freshly extracted Linux `.tar.gz` + system Node | Passed: 13 captures, 4 phone widths, same checks including remote D-pad scroll, 0 browser exceptions |
| `tests/browser/tizen-display.mjs` (browser simulation, re-run on final code with current Open-Meteo mock schema) | Passed all 10 checks: remote numeric PIN, Backspace, arrow keypad, masked dots, focus, child permissions, slides/timing, weather/effects, alerts, settings |
| `tests/browser/kiosk-calendar-kitchen.mjs` | Passed: week/day/month views, Earlier this month full-title agenda row, month agenda event count matches panel count, past-only agenda without false empty state, today-only agenda without empty heading, Kitchen recipe/ingredient review, Back handling, display-only and recipe-permission gates |
| `tests/browser/kiosk-cookbook.mjs` | Passed: signed-in TV cookbook list, no-photo recipe, recipe reading size, pause/resume, Back behavior |
| `.wgt` inspection | Generic unsigned package; config version 0.9.8; `config.js` has no preset server; contains `LICENSE.txt`, `THIRD_PARTY_NOTICES.md`, `icon.png`, `config.xml`, `index.html`, `shell.js`, `shell.css` |
| `.deb` inspection | Control `Package: family-command-center`, `Version: 0.9.8`, `Architecture: amd64`; extracted and served the full browser harness; NWS/MET adapters present in packaged server tree |
| `.tar.gz` inspection | Extracted and served the full browser harness; NWS/MET adapters present in packaged server tree |

The `tizen-display.mjs` performance reference (1.5 s sample, 4 showings, 1.501 s
main-thread, 20 MB heap, 868 DOM nodes) comes from the Chrome source preview,
not a physical TV.

## Fresh verification packages (not release artifacts)

Built in `/tmp/fcc-pkg-verify/artifacts` from the final application code
(`dist/server`, `dist/web`, production `node_modules`, bundled Node for the
`.deb`, and docs) to check the real package path without touching
`release/0.9.8/`. They are temporary test builds, not
signed release deliverables, and are not kept after temporary cleanup. Their
hashes are recorded in the evidence README table because the files were deleted.

| Package | Size | SHA-256 |
| --- | --- | --- |
| `family-command-center-0.9.8-amd64.deb` | 127,242,734 bytes (~121 MiB) | `8a29880d57325b0b727bf6c69677a42ccbc3b001441b7dc72bc9453ad17a5a4f` |
| `family-command-center-0.9.8-linux.tar.gz` | 106,846,645 bytes (~102 MiB) | `f69307a4aeaa04a03796b5ebf81359bb862f8d47aee9ea4f2bc4b88ae54fc719` |
| `family-command-center-0.9.8-tizen.wgt` (unsigned, generic) | 309,887 bytes (~303 KiB) | `d4cacc4e39d26ad3cb1172ff84b9fe0da7fe42ea59a01253bf2b95a042d8350b` |

## Preserved behavior and regression notes

- The final follow-up fixed the TV Family overview calendar squeeze and added
  an Earlier this month full-title agenda section; it did not change the
  full-calendar 60/40 split, TV event colors, artwork or data semantics. It
  also fixed false empty-state text for past-only agendas and empty headings
  for today-only or past-only agendas.
- Themes, white-label settings, custom background, household roles,
  permissions, member avatars, scene packs and weather behavior were not
  removed or renamed.
- Stored category and member colours are unchanged; `eventAccentColor` only
  changes the displayed marker colour and now reacts to the active theme and
  live light/dark switches.
- TV remote handling, PIN keypad, focus engine and slide timings were checked
  in the browser simulation and passed; the overview calendar layout and
  remote D-pad scrolling to an Earlier this month row are now asserted by the
  visual harness. The browser regression uses a current mocked Open-Meteo
  hourly payload and does not contact real providers.
- The existing setup, weather and TV work in the source tree was preserved.

## Not checked and still blocked

- Physical Samsung Tizen signing, install and hardware remote/PIN entry.
- Normal seating-distance review of TV type and colour by a person.
- Real OS text zoom/OS font-size scaling, screen reader and accessibility
  certification. Browser zoom/reflow was checked at 640 CSS px and 4 phone
  widths; the root-font-size probe is informational only because sizes use px.
- Android, Google TV, PWA, iOS and other native shells.
- Low-end TV long-running performance.
- Commercial release gates: [COMMERCIAL-RELEASE-READINESS.md](../COMMERCIAL-RELEASE-READINESS.md)
  is recovered and authoritative for gates; no gate is marked PASS by this
  visual work. Fresh temporary `.deb` and `.tar.gz` packages ran the browser
  harness and contain the NWS/MET adapters, but clean-install signed-package
  real-network traffic was not tested here. Other open items include physical
  TV PIN/remote acceptance, Samsung signing/store checks, legal and licence
  review, independent security testing, owner sign-off and open items in
  `docs/REVIEW_2026-12-13.md`. The gate snapshot is
  [COMMERCIAL_READINESS_STATUS.md](COMMERCIAL_READINESS_STATUS.md).
- Kiosk Studio spec: [IMPLEMENTATION.md](../IMPLEMENTATION.md) is reconciled
  against current source in
  [KIOSK_STUDIO_RECONCILIATION.md](KIOSK_STUDIO_RECONCILIATION.md). Its older
  opt-in/legacy-panel requirements conflict with newer always-on Studio behavior
  and were not reverted.

## Deferred items

V-05 to V-09 are P2 and were deferred with the reasons in the table: the
original dashboard/calendar hierarchy, other kiosk pages, settings/first-run,
remaining modules and theme presets have no blocking visual defect from this
pass, and touching them would widen risk and conflict with other in-progress
work while commercial blockers remain open. V-04 is in progress:
event tokens and contrast-safe accents are done and tested across themes; the
rest of the shared token/accessibility sweep remains.
