# FCC visual refinement — baseline assessment

**Date:** December 16, 2026  
**Candidate version:** 0.9.8 (baseline captured before the 0.9.9 release; the refinement ships in 0.9.9)  
**Base commit:** `181cd46` (`feat: add scene packs, weather providers, and release updates`)  
**Working tree at baseline:** existing uncommitted weather, TV, guided-setup and asset changes were present before this work and were preserved. The visual-refinement changes were captured in that working tree and were committed with the visual/kiosk change set.  
**Handoff:** [FCC-VISUAL-REFINEMENT-BUFFY-HANDOFF.md](../Assets/FCC-Buffy-Visual-Handoff-and-Mockups/FCC-VISUAL-REFINEMENT-BUFFY-HANDOFF.md)  
**Final follow-up:** Weather work was committed in `8723f42` after this baseline. A December 16 follow-up reviewed the reference concepts again and fixed the squeezed Family overview TV calendar (stacked full-width grid and agenda) and added earlier-month full-title agenda rows; see [VISUAL-REFINEMENT-STATUS.md](VISUAL-REFINEMENT-STATUS.md) and the final captures in [qa/visual-refinement/0.9.8-2026-12-16/](qa/visual-refinement/0.9.8-2026-12-16/README.md). The baseline measurements and table below remain the pre-refinement record.  
**Reference concepts reviewed:** `Assets/FCC-Buffy-Visual-Handoff-and-Mockups/mockups/concept-01.png` through `concept-04.png`, compared with the 0.9.8 screenshot archive in `demo/screenshots-2026-12-15/` (including `02`, `03`, `30`, `31`, `38`, `39`, `46`, `47`, `48`).

The handoff references `COMMERCIAL-RELEASE-READINESS.md` and `IMPLEMENTATION.md`. Both were recovered on December 16, 2026 and now sit at the repository root: [COMMERCIAL-RELEASE-READINESS.md](../COMMERCIAL-RELEASE-READINESS.md) (v1.0, December 14, 2026) and [IMPLEMENTATION.md](../IMPLEMENTATION.md) (original Kiosk Studio specification). The baseline and visual work were made before those files arrived. The handoff remains the design-priority source, the readiness document sets release gates ([current snapshot](COMMERCIAL_READINESS_STATUS.md)), and the old specification is reconciled against current source in [KIOSK_STUDIO_RECONCILIATION.md](KIOSK_STUDIO_RECONCILIATION.md). Existing references remain the [December 13 source review](REVIEW_2026-12-13.md), [development status](DEVELOPMENT_STATUS.md), [artwork provenance](ARTWORK_PROVENANCE.md) and [legal notes](LEGAL.md). No release was published and no existing file under `release/0.9.8/` was overwritten.

## 1. Inventory of the relevant implementation

| Area | Existing paths and behaviour |
| --- | --- |
| Theme tokens | `shared/themes.ts`: six built-in `ThemeTokens` sets (`slate`, `warm`, `forest`, `sunset`, `midnight`, `contrast`), custom theme shape, contrast checks, `tokensToCss()`. `web/src/lib/appearance.ts` resolves theme, background, tint, blur and panel opacity per device or for a managed display; `applyTheme()` writes CSS variables and `data-theme` / `data-theme-mode` to `<html>`. |
| CSS tokens and shells | `web/src/styles/base.css`: colour, surface, status and radius variables, focus ring, reduced-motion rule, header/sidebar/main shells, mobile padding. `web/src/styles/appearance.css`: theme-driven panel/header/sidebar backgrounds and opacity. |
| Shared components | `web/src/styles/components.css`: `.panel`, `.stat`, `.stat-row`, `.dashboard-grid`, `.row-item*`, `.action-bar*`, phone sidebar/bottom navigation, header. `web/src/styles/pages.css`: `.calendar-layout`, `.cal-*`, `.week-*`, `.agenda-*`, `.tabs`, page head, dashboard greeting. |
| Dashboard | `web/src/pages/Dashboard.tsx`: greeting, weather badge, four `.stat` cards, approved four-panel dashboard (Appointments, Chores, Groceries, Upcoming Bills), and a three-button `.action-bar`. Appointments used category colour bars; Upcoming did not; the first stat displayed "Today / Today". |
| Calendar | `web/src/pages/Calendar.tsx`: month, week, day and agenda views, member filter chips, selected-day panel, Coming up panel, category legend, edit/add modal. Existing event colours already came from category colours (`eventCategories`) with 4–5 px leading accents. |
| TV/kiosk calendar | `web/src/components/kiosk/KioskPanels.tsx` (`CalendarPanel`): month grid plus "Coming up" agenda, family legend, use of Kiosk Studio pages. At baseline `eventColor()` was **member-first** (first participant's profile colour, falling back to category), unlike desktop category-first semantics. Multiple participants were not shown as avatars on the calendar. |
| Kiosk Studio and TV shell | `web/src/pages/KioskStudio.tsx`: page layouts, fixed 1920×1080 scaled canvas, rotation/manual paging, focus handling, PIN and display protection. `web/src/styles/kiosk.css` and `web/src/styles/kiosk-studio.css`: panel grid, slide transitions, scaled readable type, agenda/chip geometry. `web/src/styles/tv.css`: TV-mode type, fixed action footer, focus ring. |
| Mobile navigation/actions | At ≤860 px `.sidebar` becomes a fixed 68 px bottom rail with horizontal scrolling tabs. At ≤720 px `.action-bar` became a three-button sticky full-width shelf above the bottom rail. |
| Themes/customization | `web/src/pages/Settings.tsx` and appearance components edit theme, background, tint, opacity, branding, scene packs and display visuals. `web/src/lib/tv-mode.ts` and TV shells retain the locked TV mode. |
| Verification assets | Unit/API/security tests in `tests/*.test.ts`; source browser regression `tests/browser/tizen-display.mjs` (TV/kiosk focus, keypad and PIN privacy, slides/timing, weather/effects, alerts, settings). Baseline screenshot archive in `demo/screenshots-2026-12-15/`. |

### Theme and token baseline

- The default dark theme is `slate` (`#202832` background, `#283440` panel, `#dde7e8` text, `#46ada7` teal accent); the default light theme is `warm` (cream surfaces, `#55483f` text, sage/terracotta accents). `midnight`, `forest`, `sunset` and `contrast` are also supported, plus user-defined custom theme tokens.
- Existing status-text tokens are derived with `statusTextColor()` so tinted pills clear 4.5:1. Status surfaces and repairs were not changed.
- Breakpoints that affect this work: sidebar → bottom rail at 860 px; action shelf → phone layout at 720 px; dashboard and stat layout at 900/1150/1180 px; calendar layout at 1180 px and month-phone layout at 640 px; TV/kiosk uses a 1920×1080 logical canvas scaled by Kiosk Studio.
- Focus uses `:focus-visible` with `var(--focus)`; TV mode adds 4 px outline/glow and Kiosk Studio has its own spatial focus engine. The physical-remote PIN keypad uses a stationary selector and masked dots; this code was not modified.

## 2. Baseline evidence and measurements

The harness is [tests/browser/visual-refinement.mjs](../tests/browser/visual-refinement.mjs). It runs the built server and built client from `dist/` (not Vite), in a disposable temporary data directory, and seeds the same synthetic fixture for before and after:

- Household **The Maple House**, timezone `America/New_York`, admin Alex + Sam, Emma, Liam (four members with existing avatars/colours).
- Sample household data plus eight extra events so all eight default categories appear (`family`, `sports`, `school`, `activities`, `health`, `work`, `holiday`, `birthday`), including long titles, a multi-day all-day event, overlapping events, and events on today.
- Capture date: December 15, 2026 in America/New_York (the JSON records `today`). Fixture dates are generated relative to the capture day, so re-running on another day shifts the calendar dates rather than reproducing identical pixels. Viewports: 1600×1000 desktop, 430×932 phone (Emulation mobile), 1920×1080 TV/kiosk; warm light theme and dark slate; one custom solid background with 55% tint and 92% panels.
- Animations stopped only for deterministic screenshots. No production data, external weather provider or network service is used.

Raw measurements are recorded in [before/capture-before.json](qa/visual-refinement/0.9.8-2026-12-16/before/capture-before.json); after measurements are in [after/capture-after.json](qa/visual-refinement/0.9.8-2026-12-16/after/capture-after.json).

| Baseline capture | File |
| --- | --- |
| Desktop dashboard, dark | [before/desktop-dashboard-dark.png](qa/visual-refinement/0.9.8-2026-12-16/before/desktop-dashboard-dark.png) |
| Desktop calendar month, dark | [before/desktop-calendar-month-dark.png](qa/visual-refinement/0.9.8-2026-12-16/before/desktop-calendar-month-dark.png) |
| Desktop calendar week (actual week view), dark | [before/desktop-calendar-week-dark.png](qa/visual-refinement/0.9.8-2026-12-16/before/desktop-calendar-week-dark.png) |
| Desktop calendar day, dark | [before/desktop-calendar-day-dark.png](qa/visual-refinement/0.9.8-2026-12-16/before/desktop-calendar-day-dark.png) |
| Desktop calendar agenda, dark | [before/desktop-calendar-agenda-dark.png](qa/visual-refinement/0.9.8-2026-12-16/before/desktop-calendar-agenda-dark.png) |
| Desktop calendar month, warm light | [before/desktop-calendar-month-light.png](qa/visual-refinement/0.9.8-2026-12-16/before/desktop-calendar-month-light.png) |
| Desktop calendar month, custom solid background | [before/desktop-calendar-month-custom-bg.png](qa/visual-refinement/0.9.8-2026-12-16/before/desktop-calendar-month-custom-bg.png) |
| Phone dashboard, dark | [before/phone-dashboard-dark.png](qa/visual-refinement/0.9.8-2026-12-16/before/phone-dashboard-dark.png) |
| Phone dashboard, warm light | [before/phone-dashboard-light.png](qa/visual-refinement/0.9.8-2026-12-16/before/phone-dashboard-light.png) |
| Phone calendar, dark | [before/phone-calendar-dark.png](qa/visual-refinement/0.9.8-2026-12-16/before/phone-calendar-dark.png) |
| TV overview, dark | [before/tv-overview-dark.png](qa/visual-refinement/0.9.8-2026-12-16/before/tv-overview-dark.png) |
| TV family calendar, dark | [before/tv-calendar-dark.png](qa/visual-refinement/0.9.8-2026-12-16/before/tv-calendar-dark.png) |
| TV family calendar, warm light | [before/tv-calendar-light.png](qa/visual-refinement/0.9.8-2026-12-16/before/tv-calendar-light.png) |

The archive's `46-calendar-week.png` ambiguity was checked: the previous archive filename showed month controls; the harness now clicks the actual **Week** tab and asserts `.week-grid` exists before capturing.

### Confirmed baseline gaps

| Area | Defect measured or seen | Why it matters |
| --- | --- | --- |
| TV/kiosk calendar | `.kiosk-agenda` was 254 px wide (CSS cap 360 px, 31%); agenda title 18 px with `white-space: nowrap` + ellipsis; all **39/39** agenda titles were clipped; month chip 14 px with 4 px bar; date number 16 px; legend 12 px. | Event names were unreadable from seating distance and the agenda wasted the large canvas. |
| TV/kiosk colour semantics | Event accents came from the first member's colour, while desktop used category colour; no member avatars on calendar entries; legend was family-only. | A colour meant different things on TV and desktop, and multi-member events showed one arbitrary person. |
| Desktop calendar | Month chips 10.5 px, 78 px cells; 4 px accent; row bar 5 px; view tabs sat in the panel footer below the grid; light-theme legend text used raw category colours. | Text was small and low-contrast in places; switching views on a phone required scrolling past the grid. |
| Phone dashboard | `.stat-row` collapsed to **one column** at ≤900 px: four cards of 81 px each stacked to y = 483; first event at y = 567. Sticky `.action-bar` was 184 px tall at y = 672–856, sitting over the schedule pane and in front of the bottom rail (y = 864–932). First summary displayed "Today / Today". | Schedule content was pushed down and obscured by persistent actions. |
| Phone calendar | Month chips 10.5 px with full titles clipped inside ~58 px cells; the sticky three-button action shelf covered the lower grid/selected-day content; tabs were below the grid; action buttons 46 px but stacked full width. | Dates and events were hard to read, and actions covered content. |
| Light/custom themes | Raw category colours were used for legend text and event stripes; some colours fail 3:1 against cream panels (for example sky/amber/violet). | Category meaning could disappear in Warm Home/light custom themes. |
| Action availability | Dashboard and calendar each had three actions (`Add Event`, assign/switch view/chore, open grocery list/agenda). These were preserved in the refinement. | Existing actions, role gating and disabled read-only states must remain reachable. |

## 3. Reference concept comparison

The four mockups were used as direction, not copied pixel-for-pixel:

- **Kept from FCC:** four approved dashboard panels, real logo/wordmark, approved artwork and scene assets, all themes, avatars/roles, category and member metadata, filters, all calendar views, event modal, fixed TV shell chrome, Kiosk Studio pages and page rotation.
- **Adopted direction:** neutral event surfaces with strong leading category bars, compact 2×2 phone summaries, schedule-first phone hierarchy, in-flow compact actions, a wider 60/40 TV calendar split with large wrapping agenda rows and visible member avatars.
- **Rejected from mockups:** dots-only months on desktop/TV (FCC keeps text on desktop and large-format TV months, with full details in the selected-day/agenda), invented dates/content/avatars, filled pastel event blocks, removal of panels/actions, and replacement artwork.

## 4. Preservation and constraints observed

- Existing artwork, logos, scene packs, display effects, themes and branding were not modified.
- Stored category and member colours are never rewritten; display-safe variants are derived only for rendering, and custom/user colours continue to flow through the existing appearance system.
- Calendars still use household event metadata, category IDs, imported read-only feeds, recurrence, member filters, and existing edit/permission rules.
- Weather provider routing and compliance were not changed; they remain a separate release-readiness workstream.
- The physical-remote PIN entry, stationary selector, masked dots and TV focus/slide engine were not changed; they are re-checked by `tests/browser/tizen-display.mjs`.
- Results and remaining blockers are tracked in [VISUAL-REFINEMENT-STATUS.md](VISUAL-REFINEMENT-STATUS.md).
