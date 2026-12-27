# Architecture

## Purpose and constraints

One household, one server, every screen, no cloud. Every decision below follows
from those constraints:

- Must run offline on a LAN, so: no CDN assets, no web fonts, no external API in
  any core path, no telemetry.
- Must run on modest hardware (a Pi or an old laptop), so: one process, no
  containers required, no Redis/Postgres, no build step at runtime.
- Must be easy to install, so: no native compilation, no database server, one
  config file at most, setup in the browser.
- Must survive a shared TV, so: server-side finance privacy, PIN unlock, sessions
  distinguished by device kind.
- Must be reliable for years, so: SQLite with migrations, optimistic concurrency,
  idempotent replay, backups that are one command, and a test suite that runs
  locally.

## Stack and why

| Layer | Choice | Reason |
| --- | --- | --- |
| Runtime | Node.js 22.5+ (tested on 26) | Ships `node:sqlite` — a real SQLite driver with no native build step. |
| Server | Fastify 5 + Zod | Fast, tiny, schema-validated request bodies, first-class plugin model. |
| Database | SQLite via `node:sqlite` (`DatabaseSync`) | A single file, WAL mode, concurrent readers, trivial backup. |
| Web | React 19 + Vite 8 + react-router 7 | Fast dev loop, no SSR requirement (the server is on the LAN), simple static output. |
| Styling | Hand-written CSS with design tokens | Full control of the approved visual language; no framework classes leaking into markup; no runtime cost. |
| Tests | `node:test` + `tsx` | Zero test dependencies; the same runner in CI-less local use. |
| TV | Tizen web app shell + the same React app in `tv` mode | One UI codebase, one place to fix a bug, native packaging. |

TypeScript 7 is used project-wide. The server compiles to ESM with NodeNext
resolution (hence `.js` extensions on relative imports); the web app is bundled
by Vite.

**Why not Next.js/Remix?** No SEO, no public pages, no server-side rendering
requirement. A static bundle plus a JSON API is simpler to host, simpler to
cache, and behaves identically on a TV browser.

**Why not WebSockets?** Server-sent events push invalidations in one direction
only, which is all that is needed; browsers reconnect automatically, it survives
proxies that mangle upgrades, and it costs one HTTP response per client.

**Leaving SQLite.** All database access goes through `server/db.ts`
(`all`/`get`/`run`/`tx`/`exec`). SQL is standard apart from a few SQLite idioms
(`VACUUM INTO`, `strftime`), and the schema is in one migration list. Moving to
Postgres means reimplementing that module and translating those few statements —
no service or route code touches the driver directly.

## Module map

```
server/
  config.ts            config precedence: env → config/fcc.config.json → defaults
  db.ts                schema, migrations, query helpers, transactions
  app.ts               Fastify assembly, static SPA fallback, error mapping
  index.ts             process entry: listen, graceful shutdown
  auth/session.ts      scrypt hashing, session cookies, device kinds
  auth/guards.ts       requireAuth / requirePermission / same-origin checks
  realtime/hub.ts      SSE clients, scope-based invalidation, revision counter
  lib/time.ts          time zone maths (Intl only), local dates, UTC conversion
  lib/http.ts          ApiError, small response helpers
  services/            household, profiles, events, recurrence, chores, groceries,
                       bills, trips, notifications, dashboard, ics, demo
  routes/              setup, events, chores, groceries, bills, trips, profiles,
                       system (settings, sync, backup, export, diagnostics, ICS)
shared/
  types.ts             the API contract, used by both sides
  permissions.ts       permission catalogue and role defaults
web/src/
  lib/api.ts           fetch wrapper, cookie sessions, 401 broadcast
  lib/store.tsx        app context, resource hook, SSE subscription, offline queue
  lib/offline.ts       last-known-good snapshots and queued mutations
  lib/spatial.ts       remote/keyboard spatial focus navigation
  components/          design system: panels, rows, stats, modals, forms, layout
  pages/               dashboard, calendar, chores, groceries, bills, trips, settings
  styles/              tokens, components, pages, tv overrides
tizen/                 TV shell packaged by scripts/build-tizen.mjs
scripts/               dev runner, icon generator, backup/restore, Tizen build
tests/                 API, recurrence/time, backup suites
```

## Data model

Every table carries the household id where relevant, and most rows carry
`version INTEGER` for optimistic concurrency.

| Area | Tables | Notes |
| --- | --- | --- |
| Household | `household`, `meta` | Name, time zone, settings JSON (notifications, TV privacy, kiosk display protection, categories), revision counter |
| Identity | `profiles`, `sessions` | Role (`admin`/`parent`/`child`/`guest`), per-profile permission overrides, scrypt hashes, device kind |
| Calendar | `events`, `event_exceptions`, `event_participants` | Recurrence as JSON rule; per-occurrence edits and cancellations keyed by date |
| Chores | `chores`, `chore_subtasks`, `chore_assignments` | Rule + materialised assignments with `occurrence_key` uniqueness |
| Groceries | `grocery_lists`, `grocery_items`, `inventory_items`, `meal_plans`, `meal_entries` | Multiple lists, categories, low-stock items, weekly plan |
| Money | `bills`, `bill_payments`, `budgets`, `expenses` | Bills project occurrences; `autopay` is separate from "confirmed paid" |
| Trips | `trips`, `trip_itinerary`, `trip_tasks`, `trip_packing`, `trip_meals`, `packing_templates` | Packing rows can own a chore assignment or a shopping item |
| System | `notifications`, `push_subscriptions`, `idempotency`, `calendar_feeds`, `calendar_feed_events`, `schema_migrations` | Reminders, browser Web Push subscriptions tied to sessions, replay safety, subscribed calendars, schema history |
| Branding | `branding` | A single row (`id = 1`) holding the installation's identity JSON and its revision. Deliberately outside every household table. |

Three invariants worth stating explicitly:

1. **Time.** Instants are stored as UTC ISO strings. Calendar dates are local
   `YYYY-MM-DD` strings in the household's time zone. Recurrence expands on local
   wall-clock time, so a 7:00 PM weekly event stays at 7:00 PM across a DST
   change (verified in `tests/recurrence.test.ts`).
2. **Rotations are idempotent.** `UNIQUE(chore_id, occurrence_key)` with
   `occurrence_key = "<date>|<profileId>"` means generating assignments twice —
   from two devices, or after a restart — cannot duplicate or skip a turn. The
   rotation index advances inside the same transaction as the insert.
3. **Money states are separate.** A bill being on autopay says nothing about
   whether it was paid. `bill_payments.status` records confirmation; the UI and
   dashboard treat unconfirmed payments as still owed.

## Permissions

`shared/permissions.ts` is the single catalogue: ten permissions, each with role
defaults and an optional per-profile override stored in
`profiles.permissions`.

| Permission | Admin | Parent | Child | Guest |
| --- | --- | --- | --- | --- |
| `create_events` | ✓ | ✓ | ✓ | |
| `edit_other_events` | ✓ | ✓ | | |
| `assign_chores` | ✓ | ✓ | | |
| `edit_chores` | ✓ | ✓ | | |
| `approve_chores` | ✓ | ✓ | | |
| `edit_groceries` | ✓ | ✓ | ✓ | |
| `view_finances` | ✓ | ✓ | | |
| `edit_finances` | ✓ | ✓ | | |
| `manage_profiles` | ✓ | | | |
| `manage_household` | ✓ | | | |
| `invite_guests` | ✓ | ✓ | | |

The server resolves the effective permission for every mutating route from the
session's profile — never from a request body. The client uses the same function
only to decide what to render. `tests/api.test.ts` asserts that a child gets 403
from `/api/bills`, `/api/chores` and `/api/settings` even with a valid session.

Guest access is scoped to a single invited event: an invitation link is not a
session, grants no permission and cannot read any other endpoint. See *Guest
invitations* below.

## Synchronisation

Four mechanisms work together:

1. **SSE invalidation.** `GET /api/sync/stream` pushes `change` events carrying
   affected scopes (`dashboard`, `calendar`, `chores`, `groceries`, `bills`,
   `trips`, `settings`). Clients re-fetch only the resources whose scopes
   changed. Each mutation bumps a household `rev`.
2. **Poll fallback.** Every resource also polls its revision every 45 seconds and
   refreshes on tab focus/visibility, so a dropped SSE connection degrades to
   slightly stale data rather than a stale app.
3. **Optimistic concurrency.** Updates send the row's `version`; a mismatch
   returns `409` with the current row, and the client shows "someone else changed
   this" instead of silently overwriting.
4. **Offline queue with idempotent replay.** Only safe operations are queued —
   adding a grocery item, toggling an item, changing a chore's status, sending a
   meal's ingredients to the list. Each queued mutation carries an idempotency
   key; the server stores keys and returns the original response for duplicates
   (`x-idempotent-replay: 1`). `/api/sync/replay` refuses anything outside that
   allowlist, so an offline device can never replay a destructive request.

## Privacy on shared screens

A session records `device` (`web` or `tv`). TV sessions start as `kind = 'tv'`;
`POST /api/auth/tv-unlock` with a parent's PIN upgrades the session to
`tv-unlocked` until it ends. `buildDashboard` and the bills routes remove amounts,
names and items *before* serialising when the device is a locked TV. This is why
the browser cannot reveal them with dev tools: they are not in the response.

## Devices, pairing and sessions

Sessions are the unit of "a screen": the row records the profile, the device kind
(`web`, `mobile`, `tablet`, `tv`), the session kind and its expiry (`FCC_SESSION_DAYS`,
30 days by default). Every request re-resolves its session from the cookie, so
revoking one ends it on the next request — there is no long-lived token to expire
elsewhere.

A television joins by pairing instead of typing:

1. The TV calls `POST /api/pair/start` and receives a six-digit code plus a
   random token it keeps in memory. The database stores only that token's SHA-256,
   so a copied database cannot be replayed into a TV session.
2. A parent types the code into `POST /api/pair/approve`, which binds the pending
   code to their profile. Children are refused (403) on the server.
3. The TV polls `POST /api/pair/status` (POST so the token never reaches a request
   log) and, once approved, calls `POST /api/pair/redeem`, which creates a
   `device = 'tv'`, `kind = 'tv'` session and sets the normal session cookie.

Codes live for ten minutes, are single use, are rate-limited per address, and are
pruned hourly. Because the resulting session is a TV session, the finance privacy
rules above apply from the first request.

`GET /api/devices` lists sessions with their device kind, profile and last
activity; `DELETE /api/devices/:id` revokes one (administrators may revoke
anyone's, other profiles only their own).

## LAN HTTPS

FCC can serve the app at a separate HTTPS address on the home network. This
address is opt-in. It stays on the home network and is separate from public
HTTPS.

- **Configuration:** `localHttpsDomain`, `localHttpsPort` (default 9443),
  `localHttpsCertFile` and `localHttpsKeyFile` select the listener. The
  `FCC_LOCAL_HTTPS_*` environment variables override the config file. The host
  name must be a bare DNS name and must differ from the public HTTPS host names.
  The port must not collide with the Node server port or the public Caddy ports.
- **Certificate checks:** before it starts the listener, FCC checks an
  owner-supplied full-chain certificate and private key. The chain must validate
  to the system trust store, the certificate must match the host name, the key
  must match the certificate, and the certificate must not be expired.
- **Listener:** a separate Caddy child process listens on one TCP port. It has
  no HTTP redirect listener and no UDP listener. It proxies requests to the Node
  server on loopback. If the files or Caddy are missing or invalid, Node and the
  normal LAN HTTP listener still start, and Server setup shows the reason.
- **Certificate reload and expiry:** a periodic check or the **Reload
  certificate** button loads a valid replacement certificate without restarting
  Node or public HTTPS. An invalid replacement is ignored while the current
  certificate is valid. When the loaded certificate expires, only the LAN HTTPS
  listener stops.
- **Request boundary:** a forwarded request is classified as `lan` only when it
  matches the configured LAN HTTPS origin, comes from the loopback proxy, and
  has a single private or loopback client address in `X-Forwarded-For`. Other
  forwarded requests are refused. `isHttpsRequest` sets Secure cookies and HSTS
  for LAN HTTPS. Public-only checks keep using only the public origin.
- **Server setup:** the LAN HTTPS card shows the current address, QR code,
  certificate expiry and errors. It saves the LAN HTTPS fields, asks for a
  restart, and reloads the certificate. Changes and reload are allowed only at
  localhost on the server computer. The UI shows the private key file path, not
  the private key contents.

## Subscribed calendars

An `.ics` feed is imported, not proxied. `server/services/ics-import.ts` reads the
file (line folding, escaped text, `DTSTART` in UTC/`TZID`/floating/all-day form,
the four common `RRULE` frequencies, `EXDATE`, `STATUS:CANCELLED`), expands it
onto household wall-clock dates, and `server/services/calendar-feeds.ts` stores the
resulting occurrences in `calendar_feed_events`. Reads then come from SQLite, so:

- the calendar keeps working when the feed is unreachable or the LAN is offline;
- a slow or hostile source can never block a page render (10 s timeout, 5 MB cap);
- the household's own data is never posted anywhere — the request carries no
  cookies or credentials and only the feed URL is contacted.

The refresh loop lives in the server process (15-minute tick, one-hour staleness
threshold), and a manual **Refresh** button exists because the first thing you do
with a new feed is check that it works. Failures are recorded on the feed row and
shown in Settings, but never delete what was already imported. Only
`manage_household` can add, change or remove a feed, since that decides who the
household shares its schedule with.

Imported occurrences are read-only by construction: they are not rows in
`events`, so there is no route that could edit them, and the calendar renders them
as non-interactive rows with the source feed's name and colour.

## Guest invitations

A household member with `invite_guests` can create a link for one event:

1. `POST /api/events/:id/invites` returns `/invite/<token>` once. Only the
token's SHA-256 is stored (`event_invites.token_hash`), so a database copy cannot
open an invitation.
2. The guest opens the link with no session at all. `GET /api/invite/:token`
answers with the event, the host's name and the household's name — never with
participants, notes from other events, or any other calendar data — and the
public route is rate-limited per address.
3. `POST /api/invite/:token/rsvp` records going / maybe / can't make it plus an
optional note, and broadcasts a `calendar` invalidation so the family's own
screens refresh.

Links expire after 30 days and can be revoked, which takes effect on the next
request. A revoked, expired or unknown token all answer `404`, so a link's
history is not observable. The guest page renders outside the app shell — signed
out — and the guest never receives the event's internal id.

## Colour schemes and appearance

Every colour in the interface comes from a token on `<html>` (`--bg-0`,
`--panel-1`, `--text`, `--accent`, `--focus`, `--surface-1`, …). Components never
name a literal colour, so adding a scheme is a data change in
`web/src/lib/themes.ts`, not a stylesheet change. Each scheme fills the same
`ThemeTokens` shape:

| Scheme | Intent |
| --- | --- |
| Modern Slate | Default dark: charcoal, slate, one restrained teal accent. |
| Warm Home | Default light: cream, sage, terracotta, warm neutrals. |
| Forest | Deep greens, earth tones, soft gold. |
| Sunset | Plum, coral, warm gold. |
| Midnight Blue | The original approved design, kept as an option. |
| High Contrast | Black, white and yellow, panels forced opaque, 4px focus ring. |

A custom scheme uses the same shape, so it runs through the same contrast
checks. Body text must reach 4.5:1 against the background, secondary text 4.5:1
on cards, and button text 3:1 on the accent; button text is derived from the
accent with `bestTextOn` rather than hand-picked. Unreadable combinations disable
Apply and say which pair failed — the editor cannot save text that cannot be
read (see `tests/theme.test.ts`).

Panels and chrome take their body opacity from `--panel-alpha`, written per
device by `applyAppearance`. Each scheme also supplies RGB triples
(`--panel-rgb`, `--accent-rgb`, …) so translucent surfaces stay theme-aware
without `color-mix()`; that keeps the TV on the cheap compositing path. The page
backdrop is one explicit `.app-backdrop` viewport surface, outside route content
and kiosk animations. It uses `100vw` and dynamic viewport height, independent
of document height and scrollbar appearance. UI content stacks above it.
`ViewportBackground` reparents the same configured layer into the application
fullscreen root and back on exit. Cover, Contain and Stretch plus image position
are stored with the existing background settings.

Phone/computer preferences live in `localStorage` under `fcc.appearance.v2`.
Household managers publish validated `displayAppearance` settings to the server
without overwriting their own local look. TVs and kiosks follow that shared look
through bootstrap and settings sync, including locked TV sessions. When
`displayAppearanceSharedAll` is on, phones and computers also follow the server
look; each browser keeps its private look saved and returns to it when that
setting is turned off. **Save on this device only** writes the local store and
leaves the shared look untouched. Optional automatic switching stores a dark and
a light scheme and follows `prefers-color-scheme`. Devices that saved an
appearance before themes existed are migrated to Midnight Blue with their
background and readability settings intact.

In TV mode the scheme cards grow to three wide columns, colour choices are offered
as focusable swatches (no native colour picker, which needs a mouse), and the
focus ring is drawn on `:focus` — not only `:focus-visible` — because a re-render
can drop a helper class and a remote has no pointer to reveal state.

## Branding and white-labelling

The product is Family Command Center by default, but the name and marks are
configuration, not code. `shared/branding.ts` defines one `Branding` shape and
`DEFAULT_BRANDING`; the server stores the normalised result in a dedicated
single-row `branding` table. Nothing about profiles, permissions, schedules or
finance sits in that row, so branding can be replaced or reset without touching
household data, and exporting it never leaks any.

Two reads exist on purpose. `GET /api/branding` is public because the welcome
screen and TV shell must show the household's name before anyone signs in; it
contains no secrets and no per-person data. Every write, export and import needs
`manage_household` plus a same-origin request. `/api/bootstrap` carries only
`brandingName` and `brandingRev`, so a rename updates other screens through the
normal revision/SSE path without shipping images to devices that do not need
them. Saving branding bumps the dashboard/settings/profiles scopes.

Images are raster only (PNG, JPEG, WebP) — SVG is refused, because it is script
and would be served back from the app's own origin. `normalizeBranding` checks
the declared media type, the base64 signature and the decoded byte length
(logo 400 kB, icon 300 kB, splash 1.4 MB), and the client downscales before
upload (512² marks, 2560×1440 maximum WebP splash), so a phone photo cannot
bloat the database. A 4K television still receives Samsung's standard
1920×1080 web-app surface, so the splash deliberately avoids a 3840px master;
512px marks already cover their 56–88 CSS-pixel rendered size at more than 2×
density. Per-device background photos choose 1920, 2560 or 3840 based on the
actual upload device's pixel density, so only a large desktop pays for a 4K
background. Images are stored as data URLs inside the JSON, which is what makes
export/import and backup self-contained and needs no file service.

`web/src/lib/branding.tsx` applies a brand in one place: `document.title`, meta
description, favicon and Apple icon, the `--font` token and `data-font`, plus
`data-brand` / `data-attribution` flags. Components read from the context, so the
login screen, header, splash, settings and TV all follow without forking. The
web app manifest is generated per request at `/manifest.webmanifest` from the
same row; a static manifest would otherwise keep advertising the default name
forever. Installed PWAs only re-read it on launch/reinstall, and the Tizen
launcher name and icon live in `config.xml`, so those require repackaging —
stated plainly in the UI and `docs/BRANDING.md` rather than worked around.

The default mark and splash are layered SVG (`components/BrandArtwork.tsx`) fed
by the same custom properties as the interface, so themes — built-in or custom —
produce their own variant without a rebuild, a second asset pipeline or a filter
over a bitmap. Uploaded logos and welcome images take precedence. Because
`applyTheme` writes tokens onto `<html>`, the artwork repaints in the same frame
as the rest of the app; a generated head script (`themeBoot` in `vite.config.ts`)
paints the saved scheme before the module loads so there is no flash of the wrong
theme. Surface-specific limits are documented in `docs/BRANDING.md`.

Fonts are three bundled SIL Open Font License variable families
(`@fontsource-variable/inter`, `source-serif-4`,
`atkinson-hyperlegible-next`), self-hosted by Vite so an offline household still
gets its chosen face. The credit line is optional; disabling it leaves no
Family Command Center mention on the welcome screen.

## Frontend structure

- `AppProvider` fetches `/api/bootstrap` once (profiles, household, permissions,
  revision, settings) and then keeps it fresh via SSE and focus refresh.
- `useResource(path, deps, { scopes })` is the single data hook: cache per path,
  last-known-good snapshot on failure, refresh on scope match.
- The design system (`components/ui.tsx`, `styles/*.css`) is shared by every
  screen: `Panel`, `StatCard`, `Row`, `ActionBar`, `Modal`, `AvatarStack`,
  `EmptyState`. TV mode changes tokens and sizes in `styles/tv.css` rather than
  forking components; kiosk layout, scheduled overlays and display-protection
  transitions live in `pages/Kiosk.tsx` and `styles/kiosk.css`.
- `useSpatialNavigation` moves focus geometrically (nearest element in the
  pressed direction), so layouts can change without hard-coded focus graphs, and
  works with a keyboard for development.

## Testing

`npm test` runs the full `tests/*.test.ts` suite with `node:test` (53 files and
258 tests at 0.9.7). The oldest suites are:

- `tests/recurrence.test.ts` — time zone conversion, DST, monthly clamping,
  count/until limits, per-occurrence overrides, bill and chore schedules.
- `tests/api.test.ts` — setup, sign-in, permissions, grocery sync and stale-write
  rejection, chore lifecycle and approvals, rotation stability, bills, trip
  cross-module links, calendar series edits, TV finance privacy, SSE, idempotent
  replay.
- `tests/backup.test.ts` — snapshot restore into a clean database, export
  contains no password hashes.
- `tests/theme.test.ts` — every scheme is complete, built-ins meet the contrast
  thresholds, tokens map onto CSS custom properties, and an unreadable custom
  scheme is rejected.
- `tests/security.test.ts` — CSP and hardening headers, cookie flags over HTTP and
  behind an HTTPS proxy, closed anonymous reads and refused cross-origin writes.

The suite has since grown to cover appearance and display, reading and
Carribrary, messaging and alerts, recipes, trips, kiosk studio, TV pairing, the
FCC OS platform and release-version checks.

Tests build the real Fastify app against a temporary database, so they exercise
routing, validation and SQL rather than mocks.

## Hardening

Defence in depth is deliberately shallow in dependencies and explicit in code,
because the household server has no cloud in front of it:

- **Headers.** Every response carries `X-Content-Type-Options: nosniff`, a
  same-origin referrer policy, `X-Frame-Options: DENY`, a
  `frame-ancestors 'none'` CSP, a minimal `Permissions-Policy` and
  `Cross-Origin-Opener-Policy: same-origin`. The one exception is the Kiosk
  Studio preview document (`/?kiosk=1&preview=1` on a local or LAN origin): it
  sends `X-Frame-Options: SAMEORIGIN` and `frame-ancestors 'self'` so its
  same-origin preview iframe can load. `script-src 'self'` holds because the
  theme boot file is emitted as `/theme-boot.js` rather than inlined; inline
  styles remain allowed because theme tokens are written as style attributes.
  HSTS is added only when the request arrived over HTTPS.
- **Sessions.** Cookies are `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure`
  whenever the socket or a trusted proxy header says HTTPS. Tokens are stored
  hashed; sign-in has a fixed-window limiter per profile and address.
- **Mutations.** Every write is authenticated, permission-checked and
  same-origin checked; guest invites and calendar feeds are read-only and
  scoped. Request bodies are capped at 4 MB, and uploads are data-URL validated
  against type, signature and decoded size.
- **Accessibility.** Landmarks on every signed-in screen, a skip link, labelled
  form controls and icon buttons, `aria-live` toasts, focus rings that survive
  re-renders on the TV, and `prefers-reduced-motion` support.
- **Install and load.** `scripts/install.sh` is a no-sudo systemd user install
  with a Node version gate; `scripts/soak.mjs` mixes the real dashboard reads
  with grocery writes and fails on errors or a p95 over budget.

## Phasing

Phase 1 (foundation) and the core modules of Phases 2–3 are implemented: schema,
auth, permissions, design system, dashboard, calendar, chores, groceries, bills,
trips, sync, offline, backup, TV package. Phase 4 is implemented on the software
side — Tizen shell and package, TV pairing, device management, TV focus handling
and a compositing pass — with on-device verification on the UHD8000F still
owed. The remaining approved phases are:

- **Phase 4 finish:** signed package install on the television, hardware
  performance confirmation, remote-key walkthrough on the set.
- **Phase 5 integrations:** subscribed read-only calendars (ICS import with an
  offline cache) and cross-household guest invitations with RSVP are implemented.
  Write-capable Google Calendar, Microsoft 365 and CalDAV connections are also
  implemented, with encrypted credentials and server-enforced add-only child
  permissions. Browser Web Push delivery is implemented in 1.0.2 and refined in
  1.0.3 (VAPID private key in `data/push-vapid.json` outside snapshots,
  subscriptions in SQLite, Notifications-panel status and device list,
  background reminder and alert scheduler, automatic backups with retention).
  Still open: email delivery, native closed-app push for Android and TV, and optional
  smart-assistant adapters.
- **Phase 6 hardening:** implemented — security headers/CSP and cookie flags,
  accessibility pass (skip link, landmarks, headings, reduced motion), installer
  script and a repeatable soak check. Still open: a formal third-party
  accessibility audit and a longer soak on the household's own hardware.

Each integration is designed to be optional: adapters write into the same
`events` table, notifications gain delivery channels behind the existing
`notifications` table (browser Web Push payloads are sent only to the
configured browser push endpoint, encrypted for that browser), and nothing in
the core path calls out to the network.
