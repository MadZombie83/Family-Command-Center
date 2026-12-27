# Public access audit and household invitations

This source-development record covers the first public-access and invitation
phase on November 17, 2026. It builds on the checkout's existing installation,
calendar, desktop, TV and Shared HTTPS work. Production Windows deployment and
external cellular verification remain pending.

## Current status (1.0.3, December 27, 2026)

This remains the November 17 public-access review. The route boundary and
invitation lifecycle below are unchanged. FCC runs on the household Windows
server behind Caddy at a public HTTPS address, so the Windows deployment part of
the first paragraph is no longer pending. The 61-test count under "Verification
record" is the baseline for this review, not the 1.0.1 suite. The open security
and rollout items at the end still need a fresh check; this note is not new
verification. The 1.0.1 guided setup keeps the same setup route and local-only
access boundary, and the candidate adds a separate LAN-only HTTPS boundary with
tighter session, redirect credential and download handling.

The Carribrary comparison used the versioned 2.0.63 source at
`/path/to/carribrary`.
Its public welcome routing, hashed browser grants, expiry and separate companion
boundary informed this work. FCC continues to use Fastify and its household
sessions and permissions.

## Findings and changes

| Finding | Source change |
| --- | --- |
| The public root and SPA fallback exposed the app shell and household sign-in | A server hook applies the same gate before static routes, fallback routes and API handlers |
| Anonymous bootstrap disclosed household names, profile IDs and setup state | Public requests without admission receive a uniform error. Approved browsers receive a minimal sign-in response and type their profile name or ID |
| Branding and generated manifests contained household content | Public reads require a household session. Neutral welcome and invitation pages have their own HTML |
| Initial setup relied on origin and database state | Setup requires a direct loopback peer, localhost authority and an exact local browser origin when present |
| Forwarded headers influenced HTTPS and client identity without sufficient validation | Public traffic requires a loopback upstream, configured HTTPS authority, matching forwarded host, HTTPS scheme and a single valid forwarded client IP |
| PIN login and profile switching accepted remote secrets | Remote login and switching require a profile password, use generic credential errors, and check account and validated client-IP limits |
| Global idempotency lookup preceded authentication and used shared keys | Replay now requires a valid session and same-origin checks, scopes keys to session, method and URL, and applies only to the existing offline mutation allowlist. Migration clears old cached responses |
| Streaming clients survived session deletion | Streams check their current session and active profile before each change or heartbeat and close when authorization expires or is revoked |
| Invitation admission needed a separate lifecycle | Single-use household grants and browser approvals have their own hashed records. Sessions created through approval retain its invitation ID so revocation deletes those sessions |
| Service worker navigation caching could retain invitation or public pages | Invitation and event navigation use the network. New public app shells are excluded from offline shell storage. Worker activation deletes old worker caches |
| Offline resource and action caches survived explicit logout | The client clears these caches on logout and when bootstrap reports a signed-out state |

## Route and access inventory

| Route or surface | Access |
| --- | --- |
| Public `/`, `/index.html`, dashboard paths, settings paths and unknown SPA paths | Neutral HTML for a browser without a session or admission |
| `/household-invite` and `/household-invite.js` | Neutral invitation exchange. The script removes the fragment before any exchange or redirect. Acceptance requires an explicit button press |
| `POST /api/household-access/redeem` | Exact public origin and same-origin POST with a valid unused secret |
| `GET/PATCH /api/household-access`, invitation creation and revocation | Direct local administrator session with household-management permission. TV sessions are refused |
| `GET /api/bootstrap` | Local/LAN sign-in discovery after setup. Public approved browsers receive only sign-in state until authentication |
| `POST /api/setup` | Direct local first-run setup. Already configured databases remain closed |
| `POST /api/auth/login` | Public admission, existing valid session, or migration transition mode, followed by password verification. Local/LAN login retains PIN support |
| `POST /api/auth/switch` | Valid session and new profile credentials. Failed switching preserves the working session |
| `GET /api/branding`, `/manifest.webmanifest` | Existing local/LAN behavior. Public reads require a household session |
| Compiled assets, theme boot script, generic icon and worker | Generic public resources needed by guest event pages. They carry no household admission |
| `/invite/:token`, guest event API and RSVP mutation | Existing event capability, independent of household admission |
| `/api/feed/:token/calendar.ics` | Existing calendar-feed capability. Possession grants the feed's existing calendar scope |
| Calendar OAuth callbacks | Existing single-use, expiring provider state. A callback creates no household session or admission |
| Pairing start/status/redeem and TV finance unlock | Local/LAN pairing and finance unlock. Public pairing and PIN finance unlock are refused. A public TV uses a separate signed-in-parent QR approval capability to receive a restricted TV session |
| Pairing approval | Existing authenticated parent/admin authorization |
| Household data, settings, exports, backups, devices and role-sensitive mutations | Existing session and route permission checks, behind the public gate |
| Installation writes and server controls | Direct localhost administration, with existing management permission |
| Public `/api/health` | `{ "ok": true }`. Local health retains version and time for the supervisor |
| `/api/shared-https-probe` | Exact loopback host/port and socket, without forwarded headers |

All mutation routes receive an origin check before their handler. Native clients
can continue to omit Origin. Public browser requests use their exact configured
origin. Private LAN origins explicitly configured in `allowedOrigins` continue
to work locally.

## Request boundary and deployment assumptions

FCC accepts Caddy's standard forwarding headers from the same machine only.
It requires a configured public origin, matching Host and X-Forwarded-Host,
X-Forwarded-Proto equal to https and one valid X-Forwarded-For address. Arbitrary
Forwarded headers and malformed authorities fail closed. Fastify's automatic
proxy inference is disabled.

Direct local administration requires a loopback socket and localhost/loopback
authority on the listening port. The development launcher also explicitly
registers its Vite port. Forwarded traffic cannot acquire local status.

LAN use requires a private/link-local socket, the FCC port, and a private IP,
the machine hostname, its .local name, or an explicit configured HTTP origin.
On installations bound to loopback for HTTPS, phones use the configured HTTPS
host and the public admission flow. Loopback processes on the server remain
inside the trusted machine boundary.

Both Caddy ownership directions retain their hostname, role and ports.
Changing the saved public address requires restart before the boundary uses it.
A container or remote-machine proxy needs a separately designed trust boundary.
This phase accepts the established same-machine loopback topology.

## Invitation lifecycle and migration

Each invitation contains a random 256-bit secret in a URL fragment. Only its
SHA-256 digest is stored. An invitation lasts 15 minutes and an atomic
conditional update allows one redemption. No household session is issued by
redemption. Its separate Secure, HttpOnly, SameSite=Lax, Path=/ browser cookie
uses the __Host- prefix and lasts 30 days.

An approved browser must still sign in using a profile password. Existing role
checks authorize data and actions. A locally authenticated administrator can
review expiry and status, revoke an unused link, or revoke browser approval and
all sessions started through that approval. A device's ordinary session sign-out
does not remove its browser approval. Use Household invitations → Revoke to
withdraw that approval.

New databases require invitations for public sign-in by default. Migration 8
marks existing configured households for transition sign-in at `/sign-in`.
Their bare public root is still neutral and anonymous profile discovery is
removed immediately. Existing sessions and pairings retain their normal expiry.

On the server computer, an admin can create and test an invitation before
choosing Require invitations. The same local page can restore transition
password sign-in during recovery. It does not enable first-run setup again.
Before downgrading binaries, stop FCC and restore the pre-upgrade backup to
avoid running old authorization code against the migrated database.

Duplicate profile names require the exact profile ID for remote login. Profiles
that only have a PIN need an administrator to set a password before remote use.

## Verification record

The automated suite covers public first-run and configured databases, direct
SPA paths, branding and manifests, Host and forwarding spoofing, local setup,
LAN discovery, invitation validity, expiry, reuse, concurrent redemption,
revocation, password login, return visits, session survival, guest event access,
pairing isolation, invalid OAuth callbacks, idempotency isolation and SSE
revalidation. The migration test reconstructs a version-7 schema, migrates it,
checks legacy-response deletion and session survival, then exercises cutover and
local recovery.

The proxy tests start disposable Caddy instances with test hostnames, temporary
storage and internal test certificates on loopback ports. They exercise standard
FCC forwarding and the Carribrary Shared HTTPS marker through actual TLS
requests, including forwarded-header spoofing, redemption, login and revocation.
The installed Carribrary application and production Caddy processes are outside
these tests.

Verification passed on November 17, 2026.

- `npm run typecheck` passed for server and web.
- `npm test` passed all 61 tests, including both actual Caddy/TLS cases.
- `npm run build` rebuilt the web and server successfully.
- `git diff --check` passed.
- A separate headless Chrome check used the compiled production assets, a
  temporary database and loopback Caddy with an internal test certificate.
  It opened the neutral public page, created a link through the local admin UI,
  verified fragment removal, accepted the invitation, signed in with a password,
  read the authenticated dashboard and confirmed that revocation restored the
  neutral page on a direct calendar navigation.
- Screenshots of the welcome, local invitation controls, acceptance and password
  sign-in screens were inspected for layout.

The build reports its existing large JavaScript chunk and Vite configuration
loader warnings. The generated Windows installer and mobile/TV environments
were outside this verification.

## Remaining security and rollout work

- Perform the disposable Windows upgrade and fresh-install rehearsals, then
  browser, PWA, Android WebView, Tizen and cellular checks. Verify the UI,
  fragment/history behavior and cookie retention on each supported client.
- OAuth callback state currently binds a provider and profile with expiry and
  single use. It lacks an explicit initiating-session binding and a fresh
  permission check at callback completion. Review this before public rollout.
- Offline resources and queued mutations still use browser-wide storage keys.
  Complete profile separation and stale in-flight request cancellation.
  Revocation requires a network round trip to be observed, and previously saved
  data on a disconnected device remains a separate cleanup concern.
- Complete the role-by-role mutation review, native bearer lifetime review,
  session rotation/recovery review, feed capability review and remote
  password-strength migration. This phase requires a stored password remotely,
  including passwords created under earlier credential rules.
- Account/client-IP sign-in limits and invitation exchange limits are
  process-local fixed windows. Review restart persistence, distributed abuse
  and resource limits for guest capability endpoints.
- Check support archives, proxy access-log settings and backup handling in the
  Windows packaging workflow. FCC disables automatic per-request logging and
  sends no-store/no-referrer on public pages. External proxy logging requires
  its own review. Database backups preserve capability digests and sessions.
- Finish local administrator recovery when every admin session and credential
  is lost. The transition toggle requires a working local administrator.
- Build a fresh Windows installer stage with both rebuilt server and web assets
  only after these remaining checks. Package publishing and deployment require
  the owner's release decision.


### Native QR connection follow-up, November 18, 2026

Before 0.6.3, Shared HTTPS bound Node to loopback. New TV connections now use a neutral public
QR page and dedicated `/api/device-connect/` endpoints. This is a narrow
parent-approved capability flow and does not expose the normal household SPA or
household identity anonymously. The signed-in parent must scan the QR and tap
Approve TV. A TV session, child session or anonymous browser cannot approve.

The TV holds a separate private polling/redemption secret in page memory. Only
the approval secret appears in the QR fragment, which is removed from browser
history before requests. The server stores hashes of both secrets, checks exact
origin, rate limits creation, expires requests after ten minutes and atomically
consumes approval. The approving session and parent role must remain valid at
redemption. Sessions inherit the approving phone's invitation lineage, enabling
revocation. TV editing and finance privacy stay enforced. Public password TV
sign-in, the older public code-pairing endpoints and public PIN finance unlock
remain refused.

The Android approval deep link submits its well-formed approval token exclusively
to the saved, trusted server origin; it cannot replace the server or set a session.
This lets a LAN-connected phone approve a public-HTTPS TV using the same database.
A different household's token fails verification at the saved server.
Its authenticated WebView still makes the explicit approval request. These
controls have API and two-session browser regression coverage. Samsung hardware
and Android deep-link handoff remain physical-device release checks.


### LAN and connection polish, November 19, 2026 (0.6.3)

LAN binding and public HTTPS are now independent. The default listener permits
trusted local/home-network HTTP while the existing boundary still rejects public
raw HTTP and forged forwarding headers from non-loopback clients. Caddy remains
a loopback upstream. Local-only installation mutations are unchanged. Operators
can disable LAN access explicitly, and that choice survives settings saves.

Only authenticated non-TV parents/admins can list/share connection addresses.
The `/connect` landing page exposes only its own origin and no household identity
or admission state. Its QR selects a server and grants no sign-in. Android
connection/invitation links are strictly parsed; switching to a new server needs
native confirmation. Private invitation fragments are removed before requests
and invitations are consumed only by explicit acceptance in the chosen client.
Generic release packaging rejects household-preset Tizen configurations.


Android QR scanning uses a private, non-exported camera activity. Frames remain
local and QR text is accepted only if the strict FCC link parser recognizes it.
The decoded result is delivered to the app, not exposed to web-page JavaScript.
Server changes require confirmation, TV approval requires the saved server and
an existing parent session, and invitation acceptance still uses the ordinary
single-use admission endpoint. Scanner launch through the WebView bridge is
limited to the bundled setup page or the configured server origin. Camera
permission is requested only for scanning; cancellation does not change servers.
