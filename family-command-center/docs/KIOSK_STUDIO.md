# FCC Kiosk Studio

FCC Kiosk Studio is the kiosk. It owns the pages, the layouts and what each
screen opens to. There is no second kiosk setup: `/?kiosk=1` always renders the
Studio pages, and **Launch kiosk** in Settings → Kiosk Studio shows the result on
this screen.

Settings → Kiosk Studio is one heading. It holds the pages, and below them
**Display protection**: rotation interval, transition, pixel shift, scheduled
dimming and scheduled screen off. There is no second kiosk settings page. Display
protection looks after the screen; the pages decide what the screen shows.

Everything around the kiosk still applies: themes, artwork, transitions,
dimming, pixel shift, TV locks and the device builds. TVs and kiosks show the
household look unless **Settings → Branding & Appearance** turns **Use this
device's themes and colors on connected devices** off; then each screen keeps the
look saved on that screen. Phones and computers always keep their own look.

**Launch kiosk** shows the saved result while you keep editing. A profile whose
manager allowed it changes only its own pages in the same **Kiosk Studio** entry,
which then shows that profile's pages and nothing else. There is no separate
**My kiosk** page.

## Two screens at once

Saving sends the page revision the editor started from. If another screen saved
first, the server refuses the save with a message instead of overwriting the
newer pages: *“These pages changed on another screen. Reload to get the latest
pages, then make your change again.”* The draft stays on screen, so nothing
typed is lost.

## Page presets

| Page | Default | Dwell | What it shows |
| --- | --- | --- | --- |
| Family overview | On, Home | 60s | Everyone's chores and the full calendar, side by side. Editable like any other page. |
| Family calendar | On | 30s | Full month grid with family colours, today, and the next events. |
| Chores & rewards | On | 30s | Per-person chores, completion, points and reward goal progress. |
| Kitchen | On | 30s | Tonight's dinner, the week's meal plan, shopping list and low-stock pantry. |
| Household finances | Off | 30s | Upcoming bills, paid/due totals, remaining budget and budget lines. Locked unless the device may see finances. |
| Trips & camping | Off | 30s | Next trip countdown, packing progress, preparation tasks, itinerary and camp meals. Skipped while no trip is planned. |
| Weather & ambient | On | 60s | Large clock and date, current conditions, forecast and attribution over the approved countryside artwork, layered with FCC's live weather animation and the household's seasonal scenes. |

Screenshots of every page are in [`docs/kiosk-studio/`](kiosk-studio/). They
were taken at 1800 × 1010 from a seeded demo household, not production data,
except the two Weather captures (09–10), which use the real 1920 × 1080 and
1080 × 1920 target viewports.

## Layouts and modules

Six layout templates are available, each declaring the slots it offers:

- **Full screen** — one full-height module.
- **Two columns** — two equal modules.
- **Four panels** — the existing 2 × 2 dashboard.
- **Main + sidebar** — a dominant left module and two stacked right modules.
- **Main + bottom** — a dominant top module and two lower modules.
- **Six panels** — a 3 × 2 grid.

The module registry is shared by the display and the Page Manager. It includes
**Family Frame**, the family photo album: one picture at a time, taken from the
album chosen for that screen. Put it on a page, or make that page Home so the
screen opens in photos.
appointments, full calendar, chores & rewards, goals & points, groceries, low
stock, tonight's dinner, **cookbook**, upcoming bills, budgets & spending, trips,
packing, weather, clock. Every module declares which slot sizes it supports. The
manager only offers compatible modules and rejects an incompatible assignment,
so an unsupported combination cannot reach a display.

The **Cookbook** module lists the saved recipes from the Cookbook, sorted by
title. Touch a recipe, or move to it with a TV remote and press OK, to read the
servings, time, ingredients, method and saved photo on the screen. On a
full-screen page the open recipe uses large type, with ingredients and method
side by side and the photo beside them. While a recipe is open the page stops
rotating, so the wall waits for the cook. **Back** closes the open
recipe and returns to the list; the next **Back** leaves the kiosk as usual.
Rotation starts again after the quiet spell. A profile that may not see recipes
sees a short message instead. The **Cookbook** preset is a full-screen page that
holds this module, so it can be Home or part of the rotation.

Pages may use any preset as a starting point or start empty as a **Custom
page**. Modules can be swapped, slots left empty, and the same module cannot
appear twice on one page.

## Page Manager

Administrators find it under **Settings → Kiosk Studio** (the section is gated on the household-management permission).
The editor works on a local draft: **Save pages** publishes it to every display,
**Discard** drops it. Nothing changes on an active kiosk until save.

- Add a preset or custom page, rename it, enable/disable it, duplicate it,
  reorder it with the arrow buttons (keyboard and touch accessible), or delete
  it. The Home page stays enabled, cannot be deleted, and cannot require a
  finance unlock or restricted access, so it is a safe fallback whenever its
  schedule allows.
- Set dwell time (15 seconds to 5 minutes), a page-level transition override,
  optional weekday/time schedule, **Skip when empty**, **Home page**,
  **Manual only**, **Requires access**, and **Financial — skip while locked**.
- See the enabled-page count, nominal full rotation and navigation mode while
  editing.
- **Preview this page** opens a modal at 16:9, 4:3 or portrait proportions using
  the saved settings and current theme. Preview never changes the live playlist.
- Choose **Household default** or an independent named display above the page
  list. **Add display** clones the profile currently being edited into a new
  profile; the selector edits only that profile and shows its `?display=` key.
- **Restore suggested pages** returns the seven reference presets; saving is
  still required.

The navigation mode controls rotation:

- **Hybrid** — rotates automatically and lets people browse.
- **Automatic** — rotates only; the pager, swipes and arrow keys do not browse. Home stays available as a safe return.
- **Manual** — never switches on its own.

## Display behavior

A kiosk opens at Home, or at `?kiosk=1&page=<page-id>` for a deep link. People
can move with the on-screen pager, swipe, `Home`, or the left/right arrow keys.
A touch, swipe or key press pauses automatic rotation for the configured
**Pause after interaction** window. Rotation also pauses while a dialog is open
or the browser tab is hidden. Reduced-motion preferences turn page transitions
into fades.

**Manual-only** pages remain in the pager but are skipped by automatic rotation.
**Requires access** hides a page from profiles without the chosen permission
before it can appear. **Automatic** mode is rotate-only: the pager, arrows and
swipes do not browse, while Home remains an escape hatch.

### Named displays

The household default applies everywhere. A display profile is opened with
`?kiosk=1&display=<key>`; that screen remembers the key in local storage on its
next load, so a wall tablet can be bookmarked or kiosked once. Each named
display has its own pages, Home, navigation mode and pause duration. Changing
one display never rewrites another or the household default. The key is a room
label, not a security boundary: permissions are still checked for the signed-in
profile.

### Profile pages

A person who signs in on the TV always gets Kiosk Studio: the saved pages,
rotation, layouts and display protection, never a separate fixed screen. A
household manager edits any profile's pages in **Settings → Kiosk Studio**:
choose `Profile · <name>` in the **Editing** selector. The pages start as a copy
of the household pages plus that profile's own My day page; after that the
profile's own Home, navigation mode, pause and rotation apply on every screen
where that profile signs in. A room display key still sets the baseline, and the
signed-in profile's pages win over it.

`Let <name> change their own pages` decides who is in charge. **Off**, only a
household manager changes that profile's pages. **On**, the profile edits them
in **Settings → Kiosk Studio** on a phone or computer. A new page set starts with
this on for adults (admin and parent) and off for children; a manager can change
it at any time. The pages a profile may see are still filtered by its
permissions, so a child never gets a finances page, and Home cannot be a
restricted or financial page.

Every profile page set starts with a **My day** page, and that page is Home. It
shows the signed-in profile's own chores (today and overdue), points and reward
goal, and the events assigned to that person. It reads the same day as the TV's
personal screen, so the two never disagree. `My day` is in the module list, so a
manager or the profile can add it to any page and any layout. On a screen where
nobody is signed in it asks for a profile instead of showing somebody's chores.

A profile with no saved pages is not left out: on the TV it gets the household
pages plus a **My day** page, and that page is Home, without a manager saving
anything first. The **Preview this page** button in a profile's editor shows that
profile's saved pages.

On a television, the chores module and the calendar modules show the signed-in
person's own work and the events they take part in. An event with no participants
stays visible to everyone, and the **Family overview**, where nobody is signed
in, keeps every chore card and the whole household calendar. A profile that
signs in on a phone kiosk preview keeps the household data.

Existing display protection is untouched: dimming, screen-off, pixel shift,
wake on interaction, sleep schedules, alerts and the emergency/alert overrides
still run around the Studio page. The kiosk page does not scroll as a whole;
each panel scrolls when its content is taller than its slot. Only an overflowing
panel becomes focusable, so Up/Down on a TV remote scrolls its content and
Left/Right still changes pages. On a landscape display 1280 px or wider, the
whole 1920 × 1080 composition is scaled as one 16:9 canvas instead of enlarging
the fixed type; a 1280 × 720 TV therefore shows the same picture as a 1080p TV.
A non-16:9 window is letterboxed, never stretched. The Page Manager preview
keeps its chosen 16:9, 4:3 or portrait target and is not scaled this way.

## Permissions and financial privacy

`GET /api/kiosk/studio` builds one cycle of data from the same services and
dashboard builder as the rest of FCC. It sends `cache-control: private,
no-store` and applies the signed-in profile's permissions before sending
anything. Both Studio and the legacy kiosk ask for the full list (`fullLists=1`),
so a panel never stops at the compact dashboard's preview cap; the normal
dashboard keeps its smaller first screen.

- Calendar events, chores, groceries, trips, rewards and finance amounts are
  filtered for that profile, including imported-calendar visibility and private
  events.
- A shared TV with finance privacy enabled receives no finance summary, budget
  lines or category totals. The finance page still renders its lock explanation,
  never placeholder amounts.
- The finance page is excluded from unattended rotation while finances are
  locked. A direct link shows the permission/lock state only.
- Reward points and goals are read through the existing rewards service; the
  kiosk cannot award points.
- Room or page assignment never grants access. Permissions stay authoritative.

A screen set to **Interactive remote** or **Interactive touch** can tick its own
chores and groceries from the kiosk while a person is signed in. A parent can
also approve a waiting chore on the **Chores & rewards** page; the waiting rows
appear above the person cards. Nobody signed in means no action permissions.
**Display only** keeps the old passive behavior. The server still enforces the TV
editing lock: only the short chore and grocery action list is allowed, the
signed-in profile's permissions decide each action, and phones and computers
continue to handle edits and other changes.

## Migration and compatibility

Home starts with the calendar and chores, the old kiosk layout. A studio saved
while the old switch was off still runs, so no screen goes back to a second
layout. The old panel chooser and its `kioskPanels` setting are removed; nothing
reads them, so there is one list of pages to keep.

Existing settings continue to apply: theme and branding, display protection
(rotation, transition, pixel shift, dimming and screen-off windows), TV
read-only/finance privacy, and the Tizen/PWA shells.

## Verification

- `npm run typecheck` passes for server and web.
- `npm test` finishes with 218 passes and 1 skip (219 tests), including 20 model, 14 Page Manager
  (11 editor rules plus 3 mounted component tests), 7 kiosk viewport and
  scrolling tests (2 scale rules plus 5 mounted DOM tests), 3 ambient-layer
  coordination, 6 ambient-weather, 1 route-level TV/finance regression test and
  1 full-list route test,
  covering migration (including every legacy panel combination), preset slot
  compatibility, schema rejection, normalization repair, overnight and
  daylight-saving schedules, eligibility (locked, empty, scheduled), Home
  fallback, rotation wrap and page ids. The Page Manager tests cover display
  selection, cloning the active profile, Discard restoring saved state and
  resetting a dead display key, preview permission and page access, and the
  exact 1920 × 1080, 1280 × 960 and 1080 × 1920 preview targets, iframe size and
  scaling. The mounted tests drive the real selector, Add display and Discard
  buttons and assert the preview iframe's selected display key and target size,
  so a component wiring regression fails even when the editor helpers stay
  green. The ambient tests cover a local scene yielding the app-wide canvas and
  releasing or remounting cleanly, plus the shared sky rule: the weather
  animation switch, a device preview, an official hazard and a paused display.
- `node --import tsx tests/browser/kiosk-cookbook.mjs` signs a television in as a
  child profile, opens the **Cookbook** page, opens a recipe (ingredients and
  method) and returns with **All recipes**. It also proves a TV profile sees the
  list, never the "unavailable" message, and that a TV profile may read recipes
  but still cannot write them.
- Manual browser checks at 1800 × 1010 against a seeded demo database:
  all seven pages, keyboard/pager navigation, 15-second auto rotation,
  interaction pause and resume, Page Manager add/save, a named `Kitchen` display
  with its own manual mode, the target-size preview modal (including the display
  key), and legacy kiosk mode after disabling Studio. At 768 × 1024 portrait
  the four-panel overview fits without page-level scrolling.
- A later seeded headless Chromium pass at 1920 × 1080 and 1280 × 720 confirmed
  that both viewports fill their screen with the same 16:9 composition. The
  canvas measured exactly 1920 × 1080 and 1280 × 720; the document did not
  scroll; an overflowing panel was focusable; remote Down scrolled it; remote
  Left still changed pages; and the legacy kiosk used the same canvas and
  scrollable panels. All 36 appointments, 14 chores and 20 grocery rows reached
  the page, with no `+more` control and no appointment pager, so the panel
  scroll reaches every row. The full-list request is kiosk-only; the normal
  dashboard keeps its compact previews.
- Animated Weather page checked in a real headless Chromium at 1920 × 1080 and
  1080 × 1920 against the same demo database. The canvas filled the weather
  panel (1862 × 912 and 1022 × 1752 backing pixels), the page did not scroll in
  either orientation, and an enabled seasonal scene changed frames between
  captures. No page exceptions or console errors were recorded. Live conditions
  were a clear night, so that reading drew no precipitation by design; a second
  pass served a controlled snow reading and confirmed moving particles at both
  sizes (the canvas changed between frames and its sample contained painted
  pixels). That pass also confirmed the app-wide ambient layer reported
  `data-yielded` and stayed hidden, so the kiosk does not draw a second rain or
  seasonal scene over its own header, clock and footer. Seasonal effects were
  enabled only for the screenshot check and restored to off afterwards; the
  snow feed was test-only and never saved.
- Screenshots: [`01-legacy-household-overview`](kiosk-studio/01-household-overview.png)
  (taken before the Family overview became Home),
  [`02-family-calendar`](kiosk-studio/02-family-calendar.png),
  [`03-chores-goals-rewards`](kiosk-studio/03-chores-goals-rewards.png),
  [`04-kitchen`](kiosk-studio/04-kitchen.png),
  [`05-household-finances`](kiosk-studio/05-household-finances.png),
  [`06-trips-camping`](kiosk-studio/06-trips-camping.png),
  [`07-weather-ambient`](kiosk-studio/07-weather-ambient.png),
  [`08-page-manager`](kiosk-studio/08-page-manager.png),
  [`09-weather-animated-1080`](kiosk-studio/09-weather-animated-1080.png),
  [`10-weather-animated-portrait`](kiosk-studio/10-weather-animated-portrait.png).

## Known limitations and deviations

- **Display identity is an explicit key, not automatic device detection.**
  FCC 0.9.1 has session device types but no persistent display id, so a named
  display is opened once with `?display=<key>` and remembered by that browser.
  Reusable room presets and cloning between displays are not separate library
  entries yet; adding a display clones the active profile as a starting point.
- **Announcements and photo slideshow presets are not implemented.** The
  handoff labels them optional and notes there is no existing FCC photo module.
  Custom pages can use any of the implemented modules.
- **Weather layers FCC's existing renderer; it draws no new art.** The
  full-screen page keeps the approved `/weather/countryside-v1` photograph and
  draws the dashboard's own canvas over it: sun and cloud plates, rain, snow,
  hail, sheet lightning and wind gusts, plus the household's scheduled seasonal
  and celebration scenes. The layer shares the dashboard's settings and
  `/api/display-effects` answer: the “Animate the current weather” switch leaves
  the photograph still, an official Severe/Extreme tornado, flood or wildfire
  becomes the sky even when that switch is off, and seasonal showings wait for
  an idle screen and stop while a hazard owns the sky. It also stops for reduced
  motion, low-power mode, a hidden tab or screen-off. While this page owns the
  scene, the app-wide fixed weather canvas yields (hidden and its loop stopped)
  rather than drawing a second layer over the kiosk. A clear night intentionally
  draws no precipitation, so that condition can look still apart from the
  photograph; the approved image and the existing renderer are unchanged. An
  official NWS alert strip is shown and
  a Severe/Extreme alert pauses rotation; live alert data was not active during
  the screenshot session, so a mocked Severe Tornado Warning was used for a
  headless check. The strip rendered its event and severity, the tornado plate
  painted, and seasonal scenes stayed off; that check was not photographed.
- **No new finance unlock flow.** Studio reuses FCC's existing TV finance
  privacy and permissions rather than adding a second PIN prompt. Unlocking
  happens through the existing FCC flow.
- **Not tested on physical hardware.** Verification used Chromium at
  1800 × 1010 generally and at 1920 × 1080 / 1080 × 1920 for the Weather page.
  Samsung Tizen, Android, FCC OS touchscreens and Raspberry Pi displays were not
  available here; layouts are responsive down to smaller widths but should be
  checked on the target panel before a wall install.
- **Preview is saved-state only.** The manager preview uses the saved page,
  theme and display key; unsaved draft edits are not rendered. It can open a
  disabled or currently ineligible page without affecting rotation, and only a
  profile with `manage_household` can use the `preview=1` bypass. The iframe is
  laid out at the selected target width and scaled, so portrait keeps its 1080 px
  layout instead of collapsing to a phone layout.
- **Demo screenshots contain seeded household data** (Willow Creek, four
  profiles, one camping trip, one named Kitchen display) and live weather for the
  configured demo location. The two animated Weather captures had the
  household's seasonal scenes switched on for the check; saved demo settings
  were restored afterwards.

## Source map

- `shared/kiosk-studio.ts` — versioned schema, layouts, module registry, presets,
  migration, scheduling, eligibility and rotation helpers.
- `server/routes/kiosk.ts` — the single permission-filtered Studio data endpoint,
  using the dashboard builder's full-list option.
- `server/services/dashboard.ts` — shared dashboard data; `fullLists` removes
  the compact preview caps for kiosk requests only.
- `server/routes/system.ts`, `server/services/household.ts` — settings storage and
  normalization.
- `web/src/pages/KioskStudio.tsx` — the rotating display shell.
- `web/src/pages/Kiosk.tsx` — opt-in wrapper; the legacy kiosk now uses the
  shared viewport and scroll body.
- `shared/kiosk-viewport.ts` — the pure 16:9 canvas scale rule.
- `web/src/lib/kiosk-viewport.ts` — `useKioskScale`, including resize and
  orientation updates.
- `web/src/components/kiosk/KioskViewport.tsx` — the fixed-canvas wrapper, with
  a responsive preview mode.
- `web/src/components/kiosk/KioskScrollBody.tsx` — makes only an overflowing
  panel focusable and handles remote Up/Down scrolling.
- `web/src/components/kiosk/KioskPanels.tsx` — the module renderers.
- `web/src/components/kiosk/KioskWeatherScene.tsx` — the animated countryside
  and seasonal canvas on the Weather page.
- `web/src/lib/low-power.ts` — save-data and battery gate shared with the
  dashboard scene.
- `web/src/lib/ambient-scene.ts` — the claim that makes the dashboard canvas
  yield while a local kiosk scene is mounted.
- `web/src/lib/ambient-weather.ts` — the one sky rule shared by the dashboard
  and the Studio Weather page (switch, preview, hazard, pause).
- `web/src/components/KioskStudioManager.tsx` — the Page Manager.
- `shared/kiosk-studio-editor.ts` — Page Manager selection, cloning, Discard and
  preview-target helpers.
- `web/src/styles/kiosk.css` — kiosk shell, fixed 16:9 canvas, panel scrolling
  and TV focus styling.
- `web/src/styles/kiosk-studio.css` — layouts, page styling and manager styling.
- `tests/kiosk-studio.test.ts` — model, migration, schedule and eligibility tests.
- `tests/kiosk-studio-editor.test.ts` — Page Manager and preview helpers.
- `tests/kiosk-studio-manager.test.ts` — mounted Page Manager selection,
  cloning, Discard and preview iframe tests in JSDOM.
- `tests/kiosk-viewport.test.ts` — pure 16:9 scale and breakpoint tests.
- `tests/kiosk-scroll-body.test.ts` — mounted overflow, remote scroll, fixed
  canvas and responsive preview tests in JSDOM.
- `tests/ambient-scene.test.ts` — ambient-layer ownership and release.
- `tests/ambient-weather.test.ts` — the shared sky rule.
