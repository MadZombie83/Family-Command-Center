# FCC Kiosk Studio

FCC Kiosk Studio is the kiosk. It owns the pages, the layouts and what each
screen opens to. There is no second kiosk setup: `/?kiosk=1` always renders the
Studio pages, and **Launch kiosk** in Settings → Kiosk Studio shows the result on
this screen.

Original specification: [`IMPLEMENTATION.md`](../IMPLEMENTATION.md). Review of
that specification against the current source, including reported conflicts and
gaps: [`KIOSK_STUDIO_RECONCILIATION.md`](KIOSK_STUDIO_RECONCILIATION.md).

Settings → Kiosk Studio is one heading. It holds the pages, and below them
**Display protection**: rotation interval, transition, pixel shift, scheduled
dimming and scheduled screen off. There is no second kiosk settings page. Display
protection looks after the screen; the pages decide what the screen shows.

Everything around the kiosk still applies: themes, artwork, transitions,
dimming, pixel shift, TV locks and the device builds. TVs and kiosks show the
household look unless **Settings → Branding & Appearance** turns **Use this
device's themes and colors on connected devices** off; then each screen keeps the
look saved on that screen. Phones and computers keep their own looks unless
**Use the household look on all devices** is on; then every screen follows the
household look.

**Launch kiosk** shows the saved result while you keep editing. A profile whose
manager allowed it changes only its own pages in the same **Kiosk Studio** entry,
which then shows that profile's pages and nothing else. There is no separate
**My kiosk** page.

In a page editor, drag a module tile from one panel or column to another to
rearrange them, or drag a tile from the module list onto a panel to add it. Drop
a placed tile on **Remove** (or use its remove button) to take it off the page.
The slot menus stay available for keyboard and screen-reader use.

Only a screen using Kiosk Studio counts as a TV. A tablet or computer keeps the
normal dashboard and Settings by default; **Use this device as a kiosk** in
Settings → Kiosk Studio locks it into Kiosk Studio and adds it to the TV screens
list. The server holds the lock for that browser on the home network, so clearing
browser data or opening another address does not escape Kiosk Studio; sign in
again on that browser to return to the locked screen. A signed-in screen also
stays locked if the server address changes. If both browser data and the network
address change, the server treats it as a new device; unlock it from another
device if needed. A locked tablet hides Exit and can be unlocked by a parent on
another device under Settings → Family Frame → TV screens.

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
| Family calendar | On | 30s | Month, week or day view (per-page setting, default month) with category-coloured events and member avatars. |
| Chores & rewards | On | 30s | Per-person chores, completion, points and reward goal progress. |
| Kitchen | On | 30s | Tonight's dinner with saved recipe ingredients and method, the week's meal plan, reviewed ingredient action, shopping list and low-stock pantry. |
| Cookbook | On | 60s | Saved recipes sorted by title; opens a full-screen recipe with ingredients, method and saved photo. |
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
**My day** (the signed-in profile's own chores, points and dates), appointments,
full calendar, chores & rewards, goals & points, groceries, low stock, meal plan,
tonight's dinner, **cookbook**, upcoming bills, budgets & spending, trips,
packing, weather, clock, and **Family Frame**, the family photo album: one picture
at a time, taken from the album chosen for that screen. Put Family Frame on a
page, or make that page Home so the screen opens in photos. Every module declares
which slot sizes it supports, its minimum access policy (for example any signed-in
profile, recipe access or finance access) and whether it is read-only or can take
actions. The Page Manager shows this summary. Meal plan and Tonight's dinner
declare recipe access because their full content includes saved recipe details;
meal names still show without it. The Cookbook and recipe review use the access
declaration to hide themselves, while server permissions remain authoritative.
The manager only offers compatible modules and rejects an incompatible
assignment, so an unsupported combination cannot reach a display.

Pages carry a validated `options` object. The current option is the calendar view
(`options.calendar.view`: `month`, `week` or `day`, default `month`). Unknown
options or values are repaired on load and save; there is no generic option
editor for other modules yet.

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

### Calendar views

A page that contains the full calendar module can choose **Month**, **Week** or
**Day** in the Page Manager. **Month** is the default grid with today's agenda and
coming-up events; **Week** is a seven-column board for the current week starting
on the household's week-start day; **Day** shows only today's events. All views
keep category-first event accents, member avatars and signed-in TV filtering.
`/api/kiosk/studio` now sends a six-week `calendar` window for these views and
keeps the month-only `month` payload for compatibility; an older feed without
`calendar` falls back to `month.events`.

### Kitchen recipes and ingredient review

The Kitchen preset keeps its meals, groceries and low-stock modules. Its meals
module shows tonight's saved recipe when the profile may read recipes: ingredient
amounts and units, method and notes beside the week plan. A meal that links to a
recipe shows a short notice when the profile lacks recipe access instead of the
recipe content; `/api/kiosk/studio` attaches recipe snapshots only with
`view_recipes`.

When a signed-in profile on an interactive screen has `edit_groceries` and recipe
access, the Kitchen meals module, the dinner module and an open Cookbook recipe
show **Review ingredients & add to groceries**. The button opens the existing
IngredientReview dialog (`/api/meal-ingredients/preview` and `/transfer`) and
pauses rotation while it is open. Saving adds groceries and refreshes the kiosk
feed. Display-only screens, signed-out screens, family mode and profiles without
the needed permissions do not get the action.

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
- When a page contains the calendar module, choose its **Calendar view**
  (Month, Week or Day). Module declarations for access and actions are shown
  beside the module picker.
- When named displays exist, limit a non-Home page with **Visible on displays**
  checkboxes for the household default and each named display. All checked means
  every screen; unchecking hides the page there and at least one screen must stay
  checked (use **Enabled** to hide a page everywhere). Home is always shown on
  every display.
- See the enabled-page count, nominal full rotation and navigation mode while
  editing.
- **Preview this page** opens a modal at 16:9, 4:3 or portrait proportions using
  the saved settings and current theme. Preview never changes the live playlist.
- Choose **Household default** or an independent named display above the page
  list. **Add display** clones the profile currently being edited into a new
  profile; the selector edits only that profile and shows its `?display=` key.
- **Restore suggested pages** returns the suggested presets (the eight presets
  for the household, or those presets plus My day for a profile); saving is still
  required.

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

A page can also be limited with **Visible on displays** (`visibleOnDisplays`).
The editor shows a **Household default** checkbox plus one for each named
display. An empty list means every screen; a restricted list names the screens
that show the page (with the internal `default` marker for the household
default/unkeyed screen). At least one screen stays checked, so a page can be
limited to a single named display while hidden from the household default. Home
cannot be limited and normalization clears any limit on it. Normalization drops
duplicate or unknown display ids; if none remain, the page returns to every
screen instead of disappearing. Deleting a display runs the same repair.

### Profile pages

A person who signs in on the TV always gets Kiosk Studio: the saved pages,
rotation, layouts and display protection, never a separate fixed screen. A
household manager edits any profile's pages in **Settings → Kiosk Studio**:
choose `Profile · <name>` in the **Editing** selector. The pages start as a copy
of the household pages, with a My day page added first if they have no My day
module; after that the profile's own Home, navigation mode, pause and rotation
apply on every screen where that profile signs in. A room display key still sets the baseline, and the
signed-in profile's pages win over it.

`Let <name> change their own pages` decides who is in charge. **Off**, only a
household manager changes that profile's pages. **On**, the profile edits them
in **Settings → Kiosk Studio** on a phone or computer. A new page set starts with
this on for adults (admin and parent) and off for children; a manager can change
it at any time. The pages a profile may see are still filtered by its
permissions, so a child never gets a finances page, and Home cannot be a
restricted or financial page.

A new profile page set adds a **My day** page first and makes it Home when the
household pages do not already contain a My day module. If they already do, the
profile keeps the household Home; a manager or the profile can still make My day
Home. The page shows the signed-in profile's own chores (today and overdue),
points and reward goal, and the events assigned to that person. It reads the same
day as the TV's personal screen, so the two never disagree. `My day` is in the
module list, so a manager or the profile can add it to any page and any layout.
On a screen where nobody is signed in it asks for a profile instead of showing
somebody's chores.

A profile with no saved pages is not left out: on the TV it gets the household
pages; if they have no My day module, it gains a **My day** page and that page is
Home, without a manager saving anything first. The **Preview this page** button
in a profile's editor shows that profile's saved pages.

On a television, the chores module and the calendar modules show the signed-in
person's own work and the events they take part in. An event with no participants
stays visible to everyone, and the **Family overview**, where nobody is signed
in, keeps every chore card and the whole household calendar. A profile that
signs in on a phone kiosk preview keeps the household data.

Existing display protection is untouched: dimming, screen-off, pixel shift,
wake on interaction, sleep schedules and official weather alert overrides still
run around the Studio page. The kiosk page does not scroll as a whole;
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
anything. The Studio endpoint asks for the full list (`fullLists=1`), so a panel
never stops at the compact dashboard's preview cap; the normal dashboard keeps
its smaller first screen.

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
chores and groceries from the kiosk while a person is signed in, and can review
recipe ingredients and add checked items to groceries. A parent can also approve a
waiting chore on the **Chores & rewards** page; the waiting rows appear above
the person cards. Nobody signed in means no action permissions. **Display only**
keeps the old passive behavior. The server still enforces the TV editing lock:
only the short action allowlist is allowed, the signed-in profile's permissions
decide each action, and phones and computers continue to handle edits and other
changes. For ingredient review that allowlist includes `POST
/api/meal-ingredients/preview`, `POST /api/meal-ingredients/transfer` and the
`GET /api/groceries` read they need. The grocery read is allowed only on an
interactive screen for a signed-in profile that has `edit_groceries`;
display-only screens, profiles without that permission and family mode are
refused.

## Migration and compatibility

The default Home is the Family overview (chores and calendar, side by side). A
studio saved while the old switch was off still runs, so no screen goes back to
a second layout. The old panel chooser and its `kioskPanels` setting are removed;
nothing reads them, so there is one list of pages to keep. Current source migrates
only an untouched Studio “Household overview” page to Family overview; it does
not import an old `kioskPanels` list. See
[KIOSK_STUDIO_RECONCILIATION.md](KIOSK_STUDIO_RECONCILIATION.md).

Existing settings continue to apply: theme and branding, display protection
(rotation, transition, pixel shift, dimming and screen-off windows), TV
read-only/finance privacy, and the Tizen/PWA shells.

## Verification

- `npm run typecheck` passes for server, web and DOM tests.
- `npm test` passes with 364 tests: 363 pass, 1 skipped, 0 fail (final December 16 run).
  Dated test breakdowns and requirement checks are in
  [KIOSK_STUDIO_RECONCILIATION.md](KIOSK_STUDIO_RECONCILIATION.md).
- `node --import tsx tests/browser/kiosk-calendar-kitchen.mjs` builds the web
  bundle and checks calendar week, day and month views (week includes member
  avatars and the legend), Kitchen recipe details, the reviewed ingredient
  dialog adding items to groceries on an interactive TV session, and Back
  closing the review and then the open recipe without leaving the kiosk. It also
  checks that display-only mode hides the ingredient action and that a profile
  without recipe access sees a notice with no recipe details or action. It is a
  headless Chromium simulation.
- `node --import tsx tests/browser/kiosk-cookbook.mjs` signs a television in as
  a child profile (entering the profile PIN), opens a recipe with ingredients
  and method, verifies its saved photo and reading size, checks that Back closes
  the recipe while rotation pauses, and confirms rotation resumes and the next
  Back exits. It is a headless Chromium simulation.
- Earlier seeded headless Chromium passes checked the preset pages,
  keyboard/pager navigation, auto rotation, interaction pause and resume, Page
  Manager add/save, a named `Kitchen` display with its own manual mode,
  target-size preview, the 1920 × 1080 / 1280 × 720 16:9 canvas, focusable
  scrolling panels and the animated Weather page (including seasonal scenes).
  These were browser simulations, not physical-device checks; the pre-0.13
  legacy kiosk mode no longer exists. Browser evidence and remaining limits:
  [visual refinement evidence](qa/visual-refinement/0.9.8-2026-12-16/README.md)
  and [VISUAL-REFINEMENT-STATUS.md](VISUAL-REFINEMENT-STATUS.md).
- The Studio feed and the native TV service request full lists from the
  dashboard builder; `/api/dashboard?fullLists=1` also exists, while the normal
  dashboard defaults to compact previews.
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
- **Announcements preset and household emergency-message banner are not
  implemented.** The original specification labels announcements optional.
  Household announcements and emergency messages with confirmations exist in
  Messages, but the kiosk shows only official NWS alert strips; it does not show
  or acknowledge household emergency messages. The newer **Family Frame**
  module (`photos`) supersedes the optional photo slideshow preset: put it on a
  page or make that page Home. There is no separate Photo slideshow preset.
  Custom pages can use any of the implemented modules.
- **No legacy `kioskPanels` import.** Current source migrates only an untouched
  Studio “Household overview” page to Family overview. A direct upgrade from a
  build that stored the removed `kioskPanels` setting does not carry those panel
  choices forward. See [KIOSK_STUDIO_RECONCILIATION.md](KIOSK_STUDIO_RECONCILIATION.md).
- **Some optional specification items remain unimplemented.** Household
  announcements and an emergency-message banner/acknowledgement are not on the
  kiosk. Named schedule profiles and priority between overlapping windows are
  absent. Reusable room preset libraries and automatic display detection are
  absent. The only validated per-module option is the calendar view; there is no
  generic per-module option editor, and the Kitchen preset keeps its original
  modules rather than adding a separate recipe slot (recipe details render in
  the meals and dinner modules). Draft preview uses saved state only, and there
  is no legacy `kioskPanels` importer (C-02). The newer Family Frame module
  supersedes the optional photo slideshow preset.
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
  using the dashboard builder's full-list option, six-week calendar window and
  permission-gated recipe snapshots.
- `server/auth/tv-interaction.ts`, `server/auth/guards.ts` — interactive TV
  action allowlist and shared route guards; they include reviewed ingredient
  preview/transfer and the grocery read, with family-mode denial preserved.
- `server/services/dashboard.ts` — shared dashboard data; `fullLists` removes
  the compact preview caps for kiosk requests only.
- `server/routes/system.ts`, `server/services/household.ts` — settings storage and
  normalization.
- `web/src/pages/KioskStudio.tsx` — the rotating display shell, profile/display
  resolution, navigation and alert pause behavior.
- `web/src/pages/Kiosk.tsx` — always renders the Studio display and owns the
  Family Frame startup/idle photo overlay and Photos shortcut.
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
- `tests/kiosk-studio.test.ts` — model, default profile, schedule and eligibility tests.
- `tests/kiosk-studio-route.test.ts` — server feed, finance/trip privacy, profile
  filtering, self-edit and stale-save tests.
- `tests/kiosk-calendar.test.ts` — kiosk calendar provider and TV calendar-grant tests.
- `tests/browser/kiosk-cookbook.mjs` — Cookbook TV browser check.
- `tests/browser/kiosk-calendar-kitchen.mjs` — calendar month/week/day and
  Kitchen recipe/ingredient review browser check.
- `tests/browser/tizen-display.mjs` — Tizen/browser simulation for remote,
  keypad, focus, permissions, slides/timing, weather/effects, alerts and settings.
- `tests/kiosk-studio-editor.test.ts` — Page Manager and preview helpers.
- `tests/kiosk-studio-manager.test.ts` — mounted Page Manager selection,
  cloning, Discard and preview iframe tests in JSDOM.
- `tests/kiosk-viewport.test.ts` — pure 16:9 scale and breakpoint tests.
- `tests/kiosk-scroll-body.test.ts` — mounted overflow, remote scroll, fixed
  canvas and responsive preview tests in JSDOM.
- `tests/ambient-scene.test.ts` — ambient-layer ownership and release.
- `tests/ambient-weather.test.ts` — the shared sky rule.
