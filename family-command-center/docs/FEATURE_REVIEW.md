# FCC feature review and Cookbook plan

Reviewed November 18, 2026 against the current working checkout, including its
uncommitted security, calendar, installation, desktop and TV changes. Status
below distinguishes source/tests from platform verification.

## Current status (1.0.2, December 27, 2026)

This review keeps its November 18 baseline. The table rows below are corrected
only where the current source now has the feature:

- Weather is implemented: automatic NWS (US) and MET Norway (worldwide)
  current and daily data, the local landscape set, household landscape scene
  packs, NWS alerts and alert-driven hazard scenes.
- Cookbook is implemented: recipes, categories, website import, photos,
  favorites, meal snapshots and reviewed ingredient transfer.
- A guided first-run wizard asks one question per screen, supports review and
  edit, and includes the module organizer step shared with Settings → Modules.
- Settings → Modules lets a household manager turn modules on or off and reorder
  active and inactive tiles. Disabled modules leave navigation and Kiosk Studio.
  Their API routes return `module_disabled`; Weather stays reachable for its
  settings, and Rewards keeps its existing toggle response. Data and settings
  stay safe.
- Visual refinement (verified before the 0.9.9 version bump) improves phone
  dashboard/calendar layout, TV calendar and Family overview readability, and
  theme-aware event colours.
- Appearance has three scopes: Apply to TVs and kiosks publishes the household
  look for TVs and kiosks; Apply to all devices (or the all-device switch) makes
  every screen follow it; Save on this device only keeps a private look on a
  phone or computer.
- Rewards, recipe categories, trip items, bills, recorded payments and grocery
  items have delete controls, and deleting a TV screen ends its sessions while
  keeping albums and photos.
- TV pages and appearance controls reflow at narrow widths without clipping
  panels, buttons, labels or the brand title.
- LAN HTTPS adds an opt-in private HTTPS address for the home network, separate
  from the public HTTPS origin.
- Family Frame prepares display and thumbnail copies, shows upload progress,
  detects duplicates, and lets managers set photo storage limits.
- Kiosk Studio supports 75–200% text scaling and heavier text per display,
  slide and panel.
- Bills, the dashboard and the kiosk share one spending-versus-plan total, and
  uploaded scene packs have a removal control that returns an in-use background
  to the original pack.
- Kiosk Studio has pages, layouts, timed rotation and per-page day/time
  schedules. The signed-in TV uses the same pages.
- Google TV and a Roku sideload source package now ship beside the Android
  phone/tablet app. The Roku package is not a store channel.
- The Windows 0.9.8 server is in use behind Caddy at a public HTTPS address;
  external cellular verification remains open.

## Competitive references

| Area | DAKboard | DinkyDash | Current FCC |
| --- | --- | --- | --- |
| Dashboard | Customizable, resizable blocks, templates and multiple screens | A fixed family display that updates with the date | Four useful default panels with optional per-device ordering |
| Scheduling | Screen scheduling and loops on Plus | Daily agenda, chore turns, countdowns and a daily headline | Calendar recurrence and scheduled kiosk dim/screen-off periods |
| Integrations | Calendar, photos, weather, RSS and smart-home integrations | Shared calendar feeds | Google/Microsoft OAuth, CalDAV, ICS feeds, event guests and household workflows |
| Household actions | TouchHub chores and rewards | Automatic date-based chore turns | Chore completion, approval, rotations, points, shopping, meals, bills and trips |
| Briefing | Display content assembled from connected services | The live daily headline uses an external AI service | Local dashboard aggregates counts and events, without a briefing sentence |
| Operating model | Hosted display service with plan-dependent capabilities | Hosted and self-hosted options | Self-hosted household server with sessions, permissions and invitation admission |

DAKboard's customization and integration capabilities are useful references for
later optional display work. [DAKboard](https://dakboard.com/site),
[plan capabilities](https://dakboard.com/pricing).

DinkyDash emphasizes a useful fixed layout, calendar setup, automatic chore turns
and countdowns. Its site explains that its live headline uses Anthropic and that
the self-hosted sample can use a canned headline. FCC's proposed briefing will
derive text locally from existing household data. [DinkyDash](https://dinkydash.co/).

These are feature assessments of the published reference material. Competitor
accounts, hardware and paid plans were outside this review.

## Repository inventory before Cookbook work

| Capability | Status | Evidence and next action |
| --- | --- | --- |
| Household setup and roles | Implemented and API-tested | setup, profiles and permission catalog. Add contextual onboarding later |
| Public welcome and invitations | Implemented and tested in source | Migration 8, request boundary, household access routes and public audit. Windows/cellular rollout pending |
| Household sessions and pairing | Implemented and API-tested | Cookie/bearer sessions, device revoke, TV pairing, SSE revalidation |
| Calendars | Implemented and API-tested | Recurrence, Google/Microsoft multi-calendar import, CalDAV, ICS and event guests. Provider/device rehearsals still apply |
| Chores | Implemented and API-tested | Recurrence, daily/weekly/custom RRULE-based rotation, assignments, approvals, overdue state, points and streaks. Improve presentation in phase 3 |
| Groceries and inventory | Implemented | Lists, checked state, quantities, categories, low-stock inventory and shopping mode |
| Meal planning | Implemented | Weekly plan, saved recipe snapshots, cook and servings, responsibility and rescheduling (`server/services/meal-planning.ts`) |
| Ingredient transfer | Implemented | Meal shopping action with pantry skip and an explicit reviewed quantity combination (`server/services/meal-planning.ts`, COOKBOOK.md) |
| Dashboard | Implemented | Four panels, privacy-filtered financial data, event/chore/shopping summaries and trip countdowns |
| Layout customization | Partial | Device-local panel ordering and restore logic only. Multiple saved/server-backed layouts, resizing and drag-and-drop are still missing (`web/src/lib/layoutPrefs.ts`) |
| Themes and branding | Implemented | Bundled fonts, themes, custom branding and generated manifest. Apply publishes the household look for TVs/kiosks or all devices; Save on this device only keeps a private look |
| Kiosk | Implemented in source | Kiosk Studio pages, layouts, timed rotation, per-page day/time schedules, dimming, scheduled screen-off and display-protection controls. The signed-in TV uses the same pages. Physical TV verification pending |
| Weather | Implemented | NWS/MET Norway provider selection with fallback and provider-specific cache, optional Open-Meteo key, local landscape set, protected original and household scene packs with ZIP templates and per-scene replacement, NWS alerts and alert-driven tornado, flood and wildfire scenes (`server/services/weather.ts`, `server/services/weather-providers.ts`, `server/services/scene-packs.ts`, `web/src/components/ScenePackManager.tsx`, `web/src/lib/alert-scene.ts`) |
| Briefing and important dates | Missing/partial | Existing dashboard counts and trip countdowns can be reused. General milestones and deterministic briefing are missing |
| Photos, RSS, traffic, home automation | Family Frame implemented; the rest missing | Household photo albums, guest uploads and per-screen slideshows exist (`server/services/frame.ts`). RSS, traffic and home automation are still missing |
| Cookbook | Implemented | Recipe schema and routes, categories, website import, photos, favorites, search and meal transfer (`server/routes/recipes.ts`, `server/services/recipes.ts`, COOKBOOK.md) |
| PWA and offline | Partial | Static shell caching and browser resource/action caches. Profile separation and revocation cleanup need further work |
| Android | Thin WebView shell plus Google TV app | Phone/tablet WebView with file upload and server selection; Google TV app shares the server. ACTION_SEND and recipe sharing are still missing (`android/`, `android/tv/`) |
| Tizen | Existing shell, paired/read-only access and signed-in TV kiosk | The signed-in TV uses Kiosk Studio pages. Cookbook editing and kitchen features should prioritize phone/tablet use |
| Backups and exports | Implemented | SQLite snapshots include all tables; the portable JSON export includes recipes and the other listed household tables (`server/routes/system.ts`) |
| Background work | Implemented | ICS and connected-calendar refresh, notification generation and supervisor health monitoring |

The current security baseline is documented in
[PUBLIC_ACCESS_AUDIT.md](PUBLIC_ACCESS_AUDIT.md). Pending work includes OAuth
initiating-session binding, browser-wide offline-cache separation, recovery,
native bearer lifecycle and Windows/device rehearsals. Existing calendar-feed
fetching also needs a separate SSRF review. Recipe importing requires a new
restricted fetch path with DNS pinning and validation at every redirect.

## Ordered development plan

1. **Phase 0, this review.** Preserve the checkout, inventory the actual code and
   tests, record the security baseline and select a bounded implementation.
2. **Phase 1, Cookbook foundation, this development pass.** Add an additive
   recipe migration, dedicated read/edit/import permissions, manual recipes,
   safe JSON-LD website import into an editable draft, source attribution,
   optional private photos, browsing, search, categories, favorites, duplicate
   detection, conflict handling, exports and targeted tests. Keep the existing
   dashboard and meal/grocery structures.
3. **Phase 2, integration.** Snapshot saved recipes into existing meal entries,
   choose dates/meal types/servings/preparers, preserve old meal versions, add
   reviewed ingredient transfer and compatible quantity aggregation, cooking
   mode, Android ACTION_SEND/PWA share evaluation and explicit device-scoped
   offline access. Verify scaling, editing/deletion independence and clients.
4. **Phase 3, daily usefulness.** Add a deterministic local briefing and
   calendar-backed important dates. Improve chore visibility and onboarding
   using existing rotations, permissions and default dashboard.
5. **Phase 4, optional display customization.** Define a validated widget/layout
   schema and server-backed profiles before adding arrangement, resizing,
   responsive presets and predictable administrator schedules. Preserve the
   default four panels and restore action. Add private photo display only
   behind household authorization.
6. **Phase 5, selected integrations.** Evaluate free weather/alerts first,
   then household announcements/countdowns and opted-in local Home Assistant.
   Consider radar/air quality, photos/RSS, SmartThings, commuting and delivery
   services only where provider access and household usefulness justify them.
   Each connection needs permissions, protected credentials, refresh limits
   and visible failure state.

Phase 1 established the recipe library. The November 18 follow-up implements
the phase 2 recipe → meal → groceries core with saved meal snapshots and reviewed
quantity combination. OCR and optional AI remain future review workflows. No external AI
provider is required by this plan.

## Phase 1 acceptance and release record

Implementation and verification results are recorded in
[COOKBOOK.md](COOKBOOK.md). Public boundaries and both Shared HTTPS directions
must retain their existing regression coverage. Native sharing, cooking mode,
offline recipe downloads and layout scheduling are later phase acceptance
criteria. Serving calculations and the core meal/grocery flow now have regression
coverage.

## Follow-up scope requested during development

The owner also requested point goals and rewards for chores, clearer recurrence
wording, editing existing profiles including avatars, more emoji choices, and
QR codes alongside household invitation links. These are included in this pass.
The Cookbook integration and optional dashboard phases retain their ordering.
See HOUSEHOLD_WORKFLOWS.md for these additions.

## November 18 priority: a useful daily household loop

The owner selected **complete recipe → meal → groceries** as the leading result
for the next release. This pass connects the existing Cookbook, weekly meal plan
and shopping lists with saved recipe details, confirmed serving adjustments,
responsibility, rescheduling and reviewed ingredient transfer. The family should
be able to choose dinner, know who is cooking and shop the needed quantities in
one connected flow. See [COOKBOOK.md](COOKBOOK.md) for behavior and limitations.

The release acceptance path is: import or enter a recipe, plan it for a future
day with a cook and servings, skip pantry items, add to the chosen list, combine
compatible quantities explicitly, check off shopping and reopen the unchanged
cooking details. Device interruptions, repeated submissions and another person's
edits must preserve the plan and list. Browser checks cover desktop and a
390-pixel viewport. Physical household/device trials remain release work.

After that workflow, prioritize quick household onboarding and a useful daily
briefing using existing calendar/chores/meals. Collect feedback on setup
completion, finding tonight's dinner, successful first shopping transfer and
which screens family members return to. These are proposed evaluation measures,
not claims about current usage or competitor performance.

## Mango Display and the Roku gap

Mango Display's published Roku setup installs an app from the Roku store, shows
a display code, then pairs it from the household's phone or browser. Its setup
also documents power-saving and bandwidth-saver troubleshooting. This establishes
Roku availability and its onboarding model. It does not establish reliability on
our hardware or access to an FCC-compatible API.
[Official Mango Roku setup](https://help.mangodisplay.com/en/articles/16913794-add-a-display-roku-tv-or-roku-tv-stick).

FCC has Tizen and web display shells, permissions, pairing and kiosk protection.
Roku needs a platform-specific client. Roku documents SceneGraph XML for the UI
and BrightScript for app behavior. Reusing the current browser shell is not a
Roku implementation. [Roku developer getting started](https://developer.roku.com/dev/docs/getting-started).

A bounded Roku follow-up should prove server discovery/manual address entry,
short-lived device-code pairing approved on a signed-in phone, a restricted
revocable display session, and a readable agenda/chores/tonight's meal view.
Next verify remote focus/Back behavior, reconnect and revocation, local and public
HTTPS connections, and long-running power/network behavior on actual hardware.
Evaluate polling against existing SSE support for this platform before selecting
transport. Keep credentials out of QR codes and validate the household server
address. Store submission, signing, distribution and physical hardware tests are
separate deliverables. This pass adds no Roku app or Roku release package.

Current status (1.0.1): a Roku sideload source package now ships
(`scripts/build-roku.mjs`, `roku/`). It is still not a store channel, and the
hardware checks above remain open.

The product direction is a private household organizer with a dependable
choose → assign → shop → cook loop and chore goals/rewards, followed by easy
paired displays. Extra display platforms should expose that useful household
state and share the same permission and revocation model.
