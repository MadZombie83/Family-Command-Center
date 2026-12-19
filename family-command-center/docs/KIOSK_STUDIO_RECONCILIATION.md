# Kiosk Studio reconciliation — IMPLEMENTATION.md against current source

**Date:** December 16, 2026  
**Candidate:** FCC 0.9.9, base commit `f3dcddf` plus the visual/kiosk change set (baseline was 0.9.8 at `181cd46` plus its then-current tree)  
**Specification:** [IMPLEMENTATION.md](../IMPLEMENTATION.md) (original handoff, written against the FCC 0.9.0 baseline)  
**Current behavior:** [KIOSK_STUDIO.md](KIOSK_STUDIO.md)  
**Design priority:** [FCC-VISUAL-REFINEMENT-BUFFY-HANDOFF.md](../Assets/FCC-Buffy-Visual-Handoff-and-Mockups/FCC-VISUAL-REFINEMENT-BUFFY-HANDOFF.md)  
**Release gates:** [COMMERCIAL-RELEASE-READINESS.md](../COMMERCIAL-RELEASE-READINESS.md) (v1.0, December 14, 2026)  
**Current gate snapshot:** [COMMERCIAL_READINESS_STATUS.md](COMMERCIAL_READINESS_STATUS.md)

## Scope and method

This record compares the original Kiosk Studio specification with the current
source and existing verification. It does not treat the specification's
unchecked boxes or earlier status notes as current. It does not certify a
release.

The root `IMPLEMENTATION.md` is the canonical copy. It is byte-identical to the
supplied asset copy at `Assets/FCC-Kiosk-Studio-Reference/IMPLEMENTATION.md`
(md5 `38db786a0318d24e19559e036cc19b8f`). The supplied archive
`FCC-Missing-Documentation.zip` is unchanged.

Status words used below:

- **IMPLEMENTED** — present in source and covered by source or browser tests;
  physical or commercial acceptance may still be open.
- **PARTIAL** — some required behavior is present, with a named limitation.
- **NOT IMPLEMENTED** — absent from current source.
- **CONFLICT** — the original specification and a newer product or design
  decision disagree. The newer behavior was preserved; the owner must approve
  any change to it.
- **DEFERRED (OPTIONAL)** — the specification labels the item optional, or it
  is outside the three current priorities.
- **BLOCKED** — needs hardware, signing, network evidence or owner approval.

This reconciliation first recorded findings only. A follow-up pass implemented
the selected non-conflicting items: per-page calendar month/week/day views, the
Kitchen recipe details and reviewed ingredient-to-groceries workflow, module
access/interaction declarations with calendar page options, and per-page
display visibility. Section 4 lists what remains optional, unverified or
blocked. No release gate is cleared by this pass.

## 1. Reported conflicts (not changed)

| ID | Original specification | Current source or newer decision | Evidence | Action |
| --- | --- | --- | --- | --- |
| C-01 | Keep a single-page kiosk and multi-page mode opt-in; preserve existing behavior for users who do not enable it. | Kiosk Studio is the only kiosk setup and is always on. There is no enable switch or legacy kiosk path. | `shared/kiosk-studio.ts`: `defaultKioskStudio().enabled = true`, `normalizeKioskStudio()` forces `enabled: true`; `web/src/pages/Kiosk.tsx` always renders `StudioKioskPage`; `tests/kiosk-studio.test.ts` asserts the forced value. Newer product decision recorded in `docs/RELEASE_NOTES.md` (0.13.0). | Preserve the newer design. Restoring an opt-in mode is an owner decision. |
| C-02 | Keep the existing dashboard/panel choices when migrating; do not force bills into a configuration that excluded them. The 0.13.0 release note also claimed the old kiosk keeps its panels as Home. | The old panel chooser and `kioskPanels` setting were removed in 0.13.1, and current source has no importer for `kioskPanels`. Normalization only upgrades one exact, untouched Studio overview page (`Household overview`, `two-columns`, `appointments` + `chores`) to the newer `Family overview` (`chores` + `calendar`). A direct upgrade from a pre-Studio build does not import saved legacy panels. | `shared/kiosk-studio.ts` `migrateLegacyOverview()` and `normalizeKioskStudio()`; `grep` of current source finds `kioskPanels` only in historical notes. `tests/kiosk-studio.test.ts` covers the single untouched-overview case. | Preserve the newer default. Owner must decide whether a one-time legacy `kioskPanels` importer is needed for direct upgrades. |
| C-03 | Seven presets; suggested initial profile of five active pages with a 210-second nominal cycle; Home keeps the four-panel household overview. | Eight presets: the seven reference presets plus **Cookbook** (`dwellSeconds: 60`, enabled). Default Home is **Family overview** (two columns: chores + calendar). Default enabled pages are six: overview 60 s, calendar 30 s, chores 30 s, kitchen 30 s, cookbook 60 s and weather 60 s = 270 s nominal. New profile page sets add **My day** first and make it Home only when the household pages do not already contain a My day module; if one already exists, the household Home is kept. | `shared/kiosk-studio.ts` `KIOSK_PRESETS`, `defaultKioskStudio()`, `newProfilePageSet()`; `tests/kiosk-studio.test.ts` default and profile tests. | Keep the newer presets and defaults. The current docs now say eight presets instead of seven. |
| C-04 | Preserve personalized TV mode as a separate existing mode. | A person signed in on a TV now gets the Kiosk Studio pages, with their own chores and calendar and, when no pages were saved, the household pages plus a **My day** page as Home unless the household pages already contain a My day module. The fixed personal screen is gone. | `docs/RELEASE_NOTES.md` 0.9.6; `web/src/App.tsx` routes signed-in TV viewers to `KioskPage`; `kioskStudioForSignedInProfile()`; `tests/kiosk-studio.test.ts` and `tests/kiosk-studio-route.test.ts`. | Newer behavior is an improvement, not a duplicate. Keep it. |
| C-05 | Family calendar: “color-coded family members and upcoming events.” | TV/kiosk calendar uses category-first event accents (matching desktop) with member colours on avatars and in the member legend. There is no stored member-colour-mode setting. | `docs/VISUAL-REFINEMENT-STATUS.md` documented deviation; `web/src/components/kiosk/KioskPanels.tsx`; `shared/themes.ts` `eventAccentColor()`; visual tests. | The visual refinement handoff is the newer design priority and explicitly calls for category accents. Preserve it; this is not an old-spec regression. |

## 2. Specification section review

| Section | Status | Current implementation and notes |
| --- | --- | --- |
| 1. Objective and scope | **PARTIAL / CONFLICT C-01, C-04** | Multi-page Kiosk Studio is the single shared household display for web/PWA, TVs and kiosk shells; non-kiosk app and Tizen profile navigation remain. The normal app still uses its own four-panel dashboard. Always-on Studio and Studio-based signed-in TV pages replace the older opt-in/separate-mode design. |
| 2. Existing baseline to preserve | **PARTIAL / CONFLICT C-02** | Themes, artwork, weather/seasonal renderer, viewport, dimming, pixel shift, screen-off, appearance publishing and Tizen scaffolding remain. The old selectable panel chooser is gone. |
| 3. Seven presets | **IMPLEMENTED (live data) / PARTIAL (optional presets) / CONFLICT C-03, C-05** | Presets: Family overview, Family calendar, Chores & rewards, Kitchen, Cookbook (added), Household finances (locked by default, finance privacy), Trips & camping (skip when empty), Weather & ambient; **Custom page** creates an empty page. All render live data; screenshots use a synthetic demo household, not production placeholders. Family calendar now supports a per-page **Month, Week or Day** view (`options.calendar.view`, default Month). Week shows seven days from the configured week start and Day shows today's agenda, using the six-week `calendar` feed window. Kitchen keeps `meals`, `groceries` and `inventory`; its meals module now shows tonight's saved recipe ingredients, method and notes, and offers a reviewed ingredient-to-groceries action when the signed-in profile may view recipes and edit groceries on an interactive screen. The dinner module and an open Cookbook recipe also offer that action. Optional **announcements** preset is not implemented. Optional **photo slideshow** is superseded by the newer **Family Frame** module (`photos`), which can be placed on any page or made Home; there is no dedicated Photo slideshow preset. |
| 4. Layout library and modules | **PARTIAL** | Six layouts: full, two columns, four panels, main + sidebar, main + bottom, six panels. Module registry: `personal`, `appointments`, `calendar`, `chores`, `goals`, `groceries`, `inventory`, `meals`, `recipe`, `cookbook`, `bills`, `budgets`, `trips`, `packing`, `weather`, `clock`, `photos`. Schema and normalization reject unsupported or duplicate modules; responsive preview and scrollable panels exist. Every module now declares supported slot sizes, a minimum access policy (`any`, `view_recipes`, `view_finances`) and interaction capability (`read-only` or `actions`); the Page Manager shows this summary, and Cookbook/recipe review use it for client gating while server permissions remain authoritative. Pages have a validated `options` object; currently `options.calendar.view` (`month`/`week`/`day`, default month) is supported and unknown values are repaired. No other per-module options are implemented. |
| 5. Kiosk Page Manager | **PARTIAL** | Admin-only Settings → Kiosk Studio editor supports add preset/custom, rename, enable/disable, duplicate, delete (Home protected), keyboard/touch arrow reorder, layout and module assignment, dwell 15–300 s (clamped 10–600 in model/API), transition, per-page weekday/time schedule, skip-empty, manual-only, required access, Home, finance lock, and nominal rotation display. A page with the calendar module has a **Calendar view** selector (Month, Week, Day). Non-Home pages can be limited with **Visible on displays** checkboxes when named displays exist: the household default plus each named display (all checked means every screen; at least one screen stays checked; a single named display can be selected while hiding the household default; Home is always global). Revision-checked save refuses stale rewrites and keeps the draft. Gaps: preview uses saved state (not unsaved draft) at 16:9/4:3/portrait targets; the optional reusable room-preset library is absent, though **Add display** clones the active profile; no other per-module options exist besides calendar view. |
| 6. Per-device / room configuration | **PARTIAL** | Household default plus up to eight named displays with independent pages, Home, navigation and pause timing, selected by `?display=<key>` and remembered in local storage. A page may also be restricted with `visibleOnDisplays`: an empty list shows on every screen, while a restricted list names the allowed screens (using the internal `default` marker for the household default and display IDs for named displays). Home is forced global and normalization clears any limit on it; normalization also drops stale or duplicate IDs and falls back to every screen when none remain. Profile page sets are a newer extra feature (manager sets or allows self-edit; profile wins over room display). Display keys are labels, not authorization; server permissions remain authoritative. No automatic device detection or reusable room preset library. |
| 8. Navigation, interaction and alerts | **PARTIAL** | Touch swipe from non-control areas, pager dots/Home, keyboard arrows/Home, TV focus, Back (closes recipe/dialog/photos before exit), manual/automatic/hybrid modes, interaction and dialog pause, hidden-tab pause, one rotation timer, transitions and reduced motion are present. Ingredient review is now available from the Kitchen meals module, the dinner module and an open Cookbook recipe when a signed-in profile on an interactive screen has `edit_groceries` and recipe access. It reuses IngredientReview (`/api/meal-ingredients/preview` and `/transfer`, plus `GET /api/groceries`), pauses rotation while open and refreshes the feed after save. Interactive TV allowlists add those two POSTs and the grocery GET; the grocery read requires an interactive screen and `edit_groceries`, and profile permissions and the TV editing lock still apply, so display-only, signed-out and family-mode screens stay blocked. Browser checks cover Back closing the review and then the open recipe without leaving the kiosk. Official weather alert strip and Severe/Extreme rotation pause are present. Household emergency messages and announcements remain in Messages and are **not** surfaced or acknowledged in the kiosk. There is no official-alert acknowledgement flow in the current source; the existing Alerts page remains the detailed text source. Feed uses `private, no-store`, profile filtering and cache eviction. |
| 7. Optional intelligent scheduling | **PARTIAL / DEFERRED (OPTIONAL)** | Per-page optional weekday + single local-time window, supporting overnight windows, household timezone, DST, and no-match fallback. Named schedule profiles (for example Morning briefing/Evening briefing) and priority between overlapping admin-defined schedule profiles are not implemented. Multiple pages whose individual windows overlap simply remain eligible together. Schedule never grants access, and Home obeys its own schedule/access. |
| 8. Navigation, interaction and alerts | **PARTIAL** | Touch swipe from non-control areas, pager dots/Home, keyboard arrows/Home, TV focus, Back (closes recipe/dialog/photos before exit), manual/automatic/hybrid modes, interaction and dialog pause, hidden-tab pause, one rotation timer, transitions and reduced motion are present. Official weather alert strip and Severe/Extreme rotation pause are present. Household emergency messages and announcements remain in Messages and are **not** surfaced or acknowledged in the kiosk. There is no official-alert acknowledgement flow in the current source; the existing Alerts page remains the detailed text source. Feed uses `private, no-store`, profile filtering and cache eviction. |
| 9. Implementation approach | **PARTIAL / CONFLICT C-02** | Versioned schema v1 (`KIOSK_STUDIO_VERSION`), single normalized model shared by server, editor and display, idempotent repair, one Studio feed, one rotation effect, permission filtering via existing services, and tests exist. Migration is idempotent for schema normalization and the untouched overview upgrade, but there is no legacy `kioskPanels` import. Hardware and long-soak validation remain open. |
| 10. Acceptance checklist | See table below. | No item is treated as PASS merely because this file says so. |
| 11. Delivery instructions | **PARTIAL** | Existing/reused capabilities, changed files, tests, screenshots and limitations are documented here and in `docs/KIOSK_STUDIO.md`; owner approval is still needed for substantive deviations and hardware/commercial acceptance. No release packaging was run for this reconciliation. |

## 3. Acceptance checklist status

| # | Requirement | Status | Evidence and limit |
| --- | --- | --- | --- |
| 1 | Original single-page kiosk preserved after upgrade, including panel settings, dimming, pixel shift, transition and branding | **CONFLICT / PARTIAL** | Display protection and appearance are preserved. Always-on Studio replaces the switch; legacy `kioskPanels` are not imported (C-01, C-02). |
| 2 | Seven presets use live FCC data; no placeholder household data ships | **IMPLEMENTED (live data; eight presets per C-03)** | Eight presets use existing services through `/api/kiosk/studio`; demo screenshots seed synthetic data only. Calendar month/week/day views and the Kitchen recipe/ingredient workflow are covered by model, route, manager and browser tests; optional announcements/photo slideshow presets remain under section 4. |
| 3 | All six layouts supported with compatible modules, readable layout, empty/overflow states | **IMPLEMENTED** | Layout/module registry, schema checks, `KioskScrollBody`, empty states, responsive preview; `tests/kiosk-studio.test.ts`, `tests/kiosk-scroll-body.test.ts`, visual browser evidence. |
| 4 | Admin can create, rename, edit, duplicate, reorder, enable, disable, remove; changes survive reload/restart | **PARTIAL** | Page Manager and editor helpers; mounted manager tests; route save/revision tests. Settings persist in SQLite, but a full process-restart test was not run in this pass. |
| 5 | Safe Home fallback; disabled, empty, unauthorized and out-of-schedule pages are not rotated | **IMPLEMENTED** | `eligiblePages()` filters enabled, schedule, finance lock, access, display visibility and skip-empty, then falls back to Home only if Home's schedule/access/finance state allows; tests cover locked, empty, scheduled, access-denied and display-limited Home behavior. Home cannot be limited to displays, and normalization clears the flag. |
| 6 | Manual, automatic and hybrid navigation; configurable dwell; interaction pause and idle resume; no duplicate timers | **IMPLEMENTED** | One rotation `useEffect`; manual mode schedules nothing; automatic mode disables browsing; hybrid supports both; interaction/dialog/hidden-tab pauses. Browser simulation (`tizen-display.mjs`) covers slides/timing; source inspection covers timer ownership. |
| 7 | Touch, keyboard and TV remote navigation without interfering with controls or profile selection | **IMPLEMENTED (browser-simulated)** | Swipe ignores interactive targets; pager, Home, Back and focus handling in `KioskStudio.tsx`; `tizen-display.mjs` passed 10 checks including focus, keypad, child permissions and slides. Physical remote and touch hardware are open. |
| 8 | Per-display configurations independent; shared appearance still works | **IMPLEMENTED** | Display page sets normalized independently; `kioskStudioForDisplay`; per-page `visibleOnDisplays` filters eligibility for the active display key with empty meaning all; tests for fallback, independence and display visibility; upstream appearance publishing preserved; explicit `?display=` key only. |
| 9 | Scheduling handles local timezone, midnight, overlapping windows, DST and no-match fallback | **PARTIAL** | Source tests cover weekdays, timezone, overnight windows, DST and no-match. Schedule model is one window per page; named schedule profiles/priority overlap rules are absent (optional section 7). |
| 10 | Finance and private data protected server-side, not by CSS; no leaks in cache, transitions, previews, idle state or restricted profiles | **IMPLEMENTED (Studio feed) / acceptance open** | `/api/kiosk/studio` applies `requireAuth`, sends `cache-control: private, no-store`, filters through existing permissions/dashboard builder, zeroes finance and trip money/confirmations for a locked shared TV, and preview bypass requires `manage_household`. Recipe snapshots are attached to meal entries only when the profile has `view_recipes`; ingredient review routes and interactive TV actions still require the profile's permissions. Client clears any old cache entry. Route tests cover no-store, finance/trip stripping, full lists, signed-in TV filtering, recipe permission, self-edit and stale saves; TV interaction tests cover interactive ingredient review, display-only refusal and the grocery-read permission gate; preview permission is covered in editor/manager helper tests. Full session-expiry and idle acceptance is not recorded here. |
| 11 | Official alerts and emergency messages follow severity/acknowledgment rules and rotation resumes safely | **PARTIAL** | Official NWS alert strip, severity display and Severe/Extreme rotation pause exist; weather scene hazard and resume behavior were checked with a mocked Severe warning. Kiosk has no household emergency-message or acknowledgment banner; messages stay in Messages. No official-alert acknowledgement flow exists in current source. |
| 12 | Sleep/dimming, offline behavior, reconnection and restart work without page jumps or settings loss | **PARTIAL** | Existing dim/screen-off windows, wake, pixel shift, stale banner and single timer are present; Android/Chrome shell sleep semantics and long offline/reconnect were not tested in this reconciliation. |
| 13 | Existing server, Android, PWA, Tizen and non-kiosk behavior regression-tested; FCC OS/Pi hardware tested | **PARTIAL / BLOCKED** | Source test suite and browser simulations pass; physical Tizen, Android, FCC OS and Pi acceptance is not done. Commercial gates TV-01/02/03 and DIST-01 are open. |
| 14 | Approved weather/seasonal artwork unchanged; reduced motion and low power retained | **IMPLEMENTED** | Existing renderer and artwork reused; `tests/ambient-scene.test.ts`, `tests/ambient-weather.test.ts`; visual refinement preserved assets. |
| 15 | Long-duration rotation has no uncontrolled memory growth, repeated jobs or responsiveness loss; measured | **NOT IMPLEMENTED (unverified)** | No long soak exists. Only a short Chrome performance reference (1.5 s sample, 11 MB heap, 866 DOM nodes) is recorded; QA-04 soak remains open. |
| 16 | Document setup, supported platforms, limitations and migration | **IMPLEMENTED** | `docs/KIOSK_STUDIO.md` and this reconciliation updated for calendar views, Kitchen recipe/ingredient workflow, module declarations/options and per-page display visibility; remaining limits are recorded below. |

## 4. Remaining gaps and deviations that are not conflicts

The selected non-conflicting gaps—calendar view choice, Kitchen recipe details
and ingredient-to-groceries workflow, module access/interaction declarations and
calendar options, and per-page display visibility—are now implemented and
covered by source and browser tests. The items below remain and are recorded for
owner decisions or later evidence:

- **Household emergency messages and announcements in the kiosk:** absent from
  the kiosk feed and pages. The specification mentions emergency broadcasts in
  section 8 and labels an announcements preset optional. Messaging already has
  announcements and emergency confirmations in the Messages page.
- **Additional per-module options:** the only validated per-module option is
  `options.calendar.view` (`month`, `week` or `day`). There is no generic
  per-module option editor for other modules. Module declarations are metadata
  shown in the Page Manager and used by Cookbook/recipe review client gating;
  server permissions remain authoritative. The Kitchen preset keeps its existing
  `meals`, `groceries` and `inventory` slots rather than adding a separate recipe
  slot; recipe details render inside the meals and dinner modules.
- **Named schedule profiles and priority overlap rules:** the current model has
  one optional weekday/time window per page; it does not define named playlists
  such as “Morning briefing”.
- **Reusable room preset library and automatic display detection:** named
  displays use an explicit `?display=<key>` key remembered by that browser;
  display creation clones the active profile. A one-time migration from legacy
  `kioskPanels` is also absent (C-02).
- **Photo slideshow:** the newer Family Frame (`photos`) module provides the
  photo page capability; the older optional “Photo slideshow” preset name is not
  present. Family Frame startup/idle photo behavior remains its own TV setting.
- **Preview of unsaved draft:** the Page Manager preview renders the saved page,
  theme and display key; it does not render uncommitted edits.
- **Device and performance acceptance:** physical Samsung/PIN/remote tests,
  native phone/tablet/TV shells, FCC OS touchscreen, Pi kiosk, long soak and
  real accessibility audit are not done. No release gate is marked PASS.

## 5. Checks run for this reconciliation and follow-up implementation

- Source inspection of `shared/kiosk-studio.ts`,
  `shared/kiosk-studio-editor.ts`, `web/src/pages/KioskStudio.tsx`,
  `web/src/pages/Kiosk.tsx`, `web/src/App.tsx`, `web/src/lib/spatial.ts`,
  `web/src/components/KioskStudioManager.tsx`,
  `web/src/components/kiosk/KioskPanels.tsx`, `server/routes/kiosk.ts`,
  `server/auth/tv-interaction.ts`, `server/auth/guards.ts`,
  `server/services/household.ts` and `server/db.ts`.
- Focused kiosk/TV/meal source tests: **86 tests, 86 pass, 0 fail** across
  twelve files (`kiosk-studio`, `kiosk-studio-editor`, `kiosk-studio-manager`,
  `kiosk-viewport`, `kiosk-scroll-body`, `kiosk-calendar`,
  `kiosk-studio-route`, `ambient-scene`, `ambient-weather`, `tv-interaction`,
  `meal-planning`, `family-read-only`). New tests cover calendar view
  validation/cloning/repair, display visibility eligibility and editor
  toggles (including the household default, one-display limit and stale IDs),
  module declarations, six-week calendar feed data, recipe snapshot
  permission, mounted Page Manager calendar/visibility editing, and interactive
  TV ingredient review/transfer with display-only and grocery-read permission
  refusal.
- Full source suite: **364 tests, 363 pass, 1 skipped, 0 fail** (final December 16 run after integration).
- `node --import tsx tests/browser/kiosk-calendar-kitchen.mjs` built the web
  bundle and passed headless Chromium checks for week view (seven day columns,
  events across the week, member avatars and legend), day view (today only),
  month view, Kitchen saved recipe details and action, and the ingredient
  review dialog adding the checked items to groceries. It also verified that
  Back closes the ingredient review first and then the open recipe without
  leaving the kiosk, that display-only mode hides the action, and that a profile
  without recipe access sees a notice with no recipe ingredients or action. Temporary screenshots were inspected and
  removed; this is browser simulation, not physical-device certification.
- `node --import tsx tests/browser/kiosk-cookbook.mjs` passed after updating its
  TV sign-in step for the current profile-PIN picker: a signed-in TV child sees
  the Cookbook list, opens recipes with and without a photo, reads ingredients
  and method at TV size, keeps rotation paused while a recipe is open, returns
  with Back while leaving the kiosk open, resumes rotation and exits on the next
  Back.
- Existing browser evidence from the visual refinement pass is in
  `docs/qa/visual-refinement/0.9.8-2026-12-16/`; it is browser evidence, not
  physical-device or commercial certification.
- `npm run typecheck` passed after the implementation and test edits.
