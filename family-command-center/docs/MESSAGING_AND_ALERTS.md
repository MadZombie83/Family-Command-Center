# Family messages and official weather alerts

This document records what the messaging and emergency-alert work actually is,
how it is stored and authorised, what it deliberately does **not** do, and how it
was verified. It is the reference for the milestones tracked in
[DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md).

## Family messages

### Model

| Table | Purpose |
| --- | --- |
| `conversations` | One row per direct thread, group or announcement channel. A direct thread stores no title; it is named after the other participant so both sides read it correctly. |
| `conversation_members` | Membership plus `last_read_at`, which drives unread counts. |
| `messages` | Body, sender, `kind` (`text` or `emergency`) and `needs_ack`. |
| `message_acks` | One row per person who confirmed an announcement or emergency message. |

Message content lives only in the household's SQLite database. It is never sent
to a third party, and the message routes share the same same-origin checks as
every other mutation.

### Permission rules

- `send_messages` (default: administrators, parents, children) is required to
  start a conversation or post. Guests are neither grantable nor selectable.
- Starting an `announcement` and posting in one requires an adult role
  (`admin` or `parent`). Children read and confirm.
- Sending `kind: "emergency"` also requires an adult role.
- Reading requires membership. A profile that is not a member receives `404`,
  never a thread; there is no "read-only outsider" path.
- TVs are view-only through the existing lock, so a TV can read but cannot post.

### Behaviour

- Sending resets the sender's read marker, notifies every other member through
  the shared `notifications` table, and broadcasts the `messages` scope so open
  screens refresh immediately.
- Unread counts are computed from `last_read_at`; the sidebar badge and the
  conversation list use the same query.
- Opening a thread marks it read (a write, so a television stays read-only).
- Confirmations are idempotent (`INSERT OR IGNORE`) and the thread shows how many
  people confirmed plus their names.

## Official weather alerts

### Source

The **US National Weather Service** public API (`api.weather.gov`), using a
descriptive `User-Agent` as the service asks. The server resolves each saved
place with `/points/{lat},{lon}` to a forecast zone, then polls
`/alerts/active?zone=…`. Only the household server talks to the NWS. One request
per place per refresh, at most every five minutes, cached in SQLite.

### Data

| Table | Purpose |
| --- | --- |
| `alert_locations` | Saved places: label, coordinates, resolved state/zone/timezone. |
| `alerts` | The last official copy of each NWS alert, keyed by its NWS id, with severity, times, area, issuer, instructions, the location ids it covers, and lifecycle state (`active` / `expired`). |

`meta.alerts_sync:<household>` records the last attempt and any error.

### Lifecycle and honesty rules

1. An alert is created or updated from the feed and stays `active`.
2. It becomes `expired` **only** after a fully successful fetch for every watched
   place that no longer lists it, or when its own expiry time has passed.
3. A failed fetch never expires anything. That includes a failed zone lookup, a
   network error, a non-OK status, a malformed response without a `features`
   list and a feature entry without an object `properties.id`. The snapshot
   keeps the last alert and is returned with `stale: true`
   and the error, so an outage cannot read as an all-clear. A working MET Norway
   weather forecast never changes this NWS alert state.
4. NWS test messages (`status: "Test"`) are discarded.
5. Alerts are quoted as published. Household messages can never appear on the
   Alerts page and are never styled as official warnings.
6. Severe and Extreme new alerts create one household notification each
   (deduplicated by NWS id). Lower severities stay on the Alerts page and banner.

### UI

- `AlertBanner` sits above every page (including a TV) and shows the most serious
  active alert. It can be dismissed for the current set; a new alert reappears.
- `/alerts` lists every active alert with its official text and instructions,
  shows a stale notice when appropriate, hides the “No active official alerts”
  notice while the feed is stale or failed, and lets a parent add or remove watched
  places by city/ZIP when the operator configures a Nominatim-compatible search
  provider, or by coordinates. See `WEATHER_PROVIDERS.md` for search setup and
  public-service restrictions.
- On the dashboard, the sky follows an official hazard: a Severe or Extreme
  tornado, flood or wildfire **warning** draws the matching scene and pauses
  seasonal decorations. Other alerts stay text, and the scene never replaces the
  banner or the alert's own instructions.
- The banner, the sky and the Alerts page read one shared client feed
  (`web/src/lib/alerts-feed.ts`): one snapshot, one in-flight request and one
  five-minute poll, so they cannot show different alerts or poll separately.

### Deliberate limits

- **US only.** The NWS is the only official feed referenced; there is no IPAWS
  direct connection and no state/local feed beyond what the NWS relays.
- **Browser push only for closed apps.** In a browser with Web Push over HTTPS,
  a new message or Severe/Extreme alert can arrive while FCC is closed. The
  payload is encrypted for that browser and passed through the browser maker's
  push service (Google, Mozilla or Apple), which sees the device endpoint and
  send timing but not the alert text. There is no FCC cloud account or push
  server. The Android app and TV clients receive nothing while closed; on an
  open device a new Severe/Extreme alert can become a system notification when
  notifications are allowed. Browser push passed automated tests, a
  headless-browser service-worker delivery check, and a real-phone closed-app
  test on a Samsung Galaxy S26 Plus (SM-S947U) with Chrome closed from recents
  against Droid 1.0.2 on December 27, 2026. The VAPID contact is the project support address by
  default; set `FCC_PUSH_SUBJECT` or `pushSubject` in the config file to your
  own `mailto:` address or public `https:` URL. The VAPID private key is kept in
  `data/push-vapid.json`, outside database backups. In 1.0.3, Settings →
  Notifications shows push status and the subscribed-devices list, and a browser
  re-registers its existing subscription after the user signs in again. Keep a
  weather radio for real emergencies.
- **Not a replacement for local officials.** The page says so, and relays
  instructions verbatim rather than paraphrasing.
- The alert-driven sky is decorative. Only NWS tornado, flood and wildfire
  warnings select a scene; watches and other warnings do not, and the official
  text and instructions remain on the banner and Alerts page.

## Verification

Automated (`tests/messaging.test.ts`, `tests/alerts.test.ts`,
`tests/alerts-feed.test.ts`):

- direct threads are reused, non-members get `404` (read and write), guests are
  rejected, empty and oversized messages fail, foreign origins are refused;
- unread counts rise and clear; announcements and emergency messages reject
  children; confirmations are idempotent and visible to the sender;
- a TV reads messages and alerts but every write is `403`;
- alert locations are permission-gated, the NWS client is stubbed to prove the
  cache/notification/lifecycle behaviour, an outage keeps the alert and marks it
  stale, a malformed payload, malformed feature entry or unresolved zone also
  marks the feed stale, the
  Alerts page hides the no-alert notice during an outage even with a working
  MET forecast, and a successful empty fetch expires the alert;
- the shared client feed gives every reader the same snapshot, coalesces
  concurrent refreshes and polls once, keeps the last official copy when a poll
  fails, and reloads only for `alerts` or `all` scopes.

Manual TV path (headless Chromium, TV user agent, `?tv=1&shell=tizen`, real key
events): profile pick → PIN ×4 via the remote number keys → Continue → Dashboard
→ Cookbook → OK on a dropdown with `showPicker` removed → recipe detail opened.
