# Carribrary reading

FCC can link one Carribrary reader to one FCC profile and show that
reader's reading progress in **My Reading**: the book, the current page and the
finished state. The reader can be an approved borrower account or an
admin-managed household reader. This is a private bridge, not a second reading tracker:
Carribrary keeps the reading records, notes and history.

The link itself grants progress only. A pairing code, on its own, shares
nothing: FCC saves no link and copies no book, page or loan until Carribrary
reports that the reader allowed progress in its own Connected reading card.
Ratings, the yearly goal, loans and holds are not part of the progress grant.
Carribrary 2.0.66 issues only the progress grant, so those panels stay empty.
FCC never asks for, receives or stores the private-list passphrase or recovery code.

## What is stored where

Carribrary stores the link, reader-scoped token hash, current progress and
idempotency receipts in `data/reader-links.sqlite`. It never stores an FCC
password, and FCC never receives the borrower password.

FCC migrations 17 to 19 add:

| Table | Purpose |
| --- | --- |
| `reader_links` | Encrypted reader token, library origin, reader name, granted `scopes` and link state |
| `reader_link_previews` | Short-lived, single-use preview from a claim code, with the granted `scopes` |
| `reading_cache` | Title, page, rating, start date, earlier reading attempts and supplied due date |
| `reading_loans` | Active and recently returned Carribrary loans for the reader |
| `reading_holds` | The reader's requests, holds and ready-to-collect state |
| `reading_outbox` | Page edits waiting for Carribrary |
| `reading_receipts` | Request IDs already acknowledged, so a retry is not repeated |

The token is encrypted with the FCC installation key used by calendar
connections. Back up that key with the database, or links need to be made
again after a restore on another computer.

## Link flow

1. For a borrower account, the reader signs in to Carribrary, opens
   **Account → Connected reading** and allows progress sharing with Family
   Command Center. A librarian can instead open **Reading tracker**, select a
   household reader and choose **Share with FCC**; that route needs no borrower
   account. The My Reading list stays locked; that permission sits next to the
   encrypted list, not inside it.
2. Carribrary issues an 8-character code that expires after 10 minutes and is
   consumed by the first successful claim.
3. In FCC, **Settings → Connections → Carribrary reading** asks for the server
   address and code. FCC claims the code, then shows a preview with the library
   name, Carribrary reader name, FCC profile name and the grants Carribrary
   reported.
4. When the progress grant is missing, FCC shows **Open in Carribrary** and
   refuses to link. Nothing is saved and no reading request is made. The reader
   allows progress in Carribrary, makes a new code and tries again.
5. Confirming saves the token to that one FCC profile. A guest profile cannot
   keep a link. TV sessions cannot call the reading API.
6. **My Reading** shows titles, current pages and finished state, plus a due
   date only when Carribrary supplies one inside a granted loan permission.
   Each linked book shows the cover Carribrary supplied, and the page header
   shows the connected library's own icon beside its name. FCC loads both
   images through its own server, so the page keeps a same-origin image policy
   and the cover host does not see the reader's browser address. Ratings, the
   annual goal, loans and holds appear only when their own grant is present.
   Earlier Carribrary reading sessions appear only with the ratings
grant; private notes and annotations are never sent.

## Permissions and consent

Carribrary reports the grants in the claim response as a `scopes` list. FCC
accepts these grants and nothing else:

| Scope | What it allows | Where FCC uses it |
| --- | --- | --- |
| `reading:read` + `reading:write`, or `reading:progress` | Reading progress | Copy titles, pages and finished state; send page edits back |
| `reading:ratings` | Ratings and earlier sessions | Stars on a book, earlier reading count |
| `reading:goal` | The yearly book goal | The goal panel in My Reading |
| `circulation:read` | Loans | Library loans panel and due reminders |
| `circulation:holds` | Holds and requests | Holds panel |

Carribrary 2.0.66 reports only `reading:read` and `reading:write`; the other
scopes are not issued yet. A link from this build therefore stores no rating,
goal, loan or hold row. Progress is required and is checked before a link is saved. The other four are
independent: a progress-only link stores no loan, hold, rating or goal row, even
when the Carribrary server would answer with them, so loan data never rides on
the progress consent. The check happens in `confirmReaderLink`, and the filtering
happens in `applySnapshot` and `localStatus`, so it holds for both a fresh sync
and a cached read.

FCC has no field for the private-list passphrase or recovery code. The preview
and link routes refuse a request that carries one (`passphrase`, `passPhrase`,
`recoveryCode`, `recoveryPhrase`, `masterPassword`, `vaultKey`) with a 400
instead of ignoring it, so no client can start collecting it.

A link made before consent scopes existed keeps the access it was created with:
an empty `scopes` value means "as before". Every new link stores an explicit
list, and only a link with the progress grant can be activated.

Remote addresses must use HTTPS. FCC also accepts plain HTTP for exact
loopback, RFC 1918 private, IPv6 link-local or unique-local and `.local`/`.lan`
hosts. A public name such as `10.example.org` is not treated as a private IP.
It never disables certificate checks or opens a port. Carribrary only offers
the claim endpoint when it has a public origin.

## Source of truth, retries and conflicts

- Every write carries the entry ID, Carribrary's revision and a stable request
  ID. Carribrary keeps the first result for that request ID and returns it to a
  repeat, so a retry cannot advance the page twice.
- A write with an older revision is refused with `409`. FCC refreshes the entry
  and reports that the page changed; it does not overwrite the newer page.
- The outbox retries network failures. A queued edit shows **Waiting for
  Carribrary** or **Needs attention**; it is never shown as saved.
- Progress units stay in Carribrary's native page unit. Titles, covers and IDs
  are copied from Carribrary; FCC does not invent a total or a due date.

## Reading Center and reminders

The private dashboard shows the reader's annual goal, current shelf, earlier
reading attempts, ratings, completed books, current loans, overdue loans and
holds. Carribrary remains the source for all of these. FCC does not change
circulation records, renew a loan or change a hold.

A loan that is due within three days, due today or overdue creates one inbox
notification for the linked reader. Repeating a sync does not duplicate it.
Returning the book deletes the reminder. A changed due date replaces the old
reminder rather than creating a second one. Reminders are profile-private and
link to My Reading.

## Cache and authorization

FCC keeps verified reading data for 15 minutes after the last successful
authorization check. After that it hides the entries until Carribrary answers
again. A `401` or `403` clears the cache, outbox, receipts and encrypted token
immediately, marks the link `authorization_lost`, and asks the reader to link
again. A credential that cannot be decrypted is treated the same way, not as a
temporary outage, so cached titles are not shown on an unverifiable key.
Disconnecting in FCC first asks Carribrary to revoke the reader token, then
clears the same local data and drops the queued edits in `reading_outbox`. An
edit that was waiting for Carribrary is never sent afterwards, and a later
progress call answers `409 reading_not_linked`, so a revoked link cannot write. If Carribrary is offline, FCC
says the remote revoke was not confirmed and asks the reader to revoke the app
there too. Revoking in Carribrary takes effect on the next FCC refresh. Neither
action deletes Carribrary reading records or loans.

Reading data is never written to browser storage, is hidden on TV and kiosk
screens, and is returned only for the signed-in profile that owns the link.

## Setup and upgrade

No new environment variables are needed. Start FCC as usual; migrations 17 and 18 run
automatically on the existing database. On Carribrary, build and restart the
server so `ReaderLinks.cs`, the reader-link endpoints and the Connected reading
card are present. The link reads and writes the reader's normal `ReadingEntries`
record. An active loan with no reading entry yet appears as a current title;
saving a page creates the real entry. Pages saved by the earlier page-only
bridge are copied into `ReadingEntries` once at startup. Notes, sessions and
annotations stay in Carribrary and are preserved.

## Tests

FCC:

```sh
npx tsx --tsconfig tsconfig.web.json --test --test-reporter=spec tests/reading.test.ts
```

The default test uses a controllable fake Carribrary endpoint and two
independent FCC households. It covers two separate readers in Household A, one
friend reader in Household B, two-way updates, a first page save on a loan-only
title, replay, outage retry, cache
expiry, concurrent conflict, unlinked and TV access, friend revocation,
restart persistence and FCC disconnect. Household B allows progress only, so the
same test proves that a goal, a rating, earlier sessions, a loan and a hold that
Carribrary would answer are not copied and create no reminder.

A second test builds the consent path from three sides: a reader whose list is
still locked (pairing shows that progress is not allowed; confirming answers
`409 reading_consent_required`; no link, no cached book, no reading request is
made), a reader who allowed progress (both directions sync, and the rating, goal
and loan are still withheld), and a revoke while an edit waits (the outbox is
emptied, the queued page never reaches Carribrary, and a later write is refused).
It also posts a passphrase and a recovery code and proves both are refused and
never stored. They also check that a reader's goal,
rating, earlier sessions and loan reach only that profile, and that a due-soon
loan creates one reminder that a return resolves, and that neither an expired
cache nor a shared TV session keeps a private title in the inbox. A child
profile cannot create a link alone; a parent or administrator must authorize it.
Additional tests reject private-looking public host names, treat an unreadable
local credential as lost authorization, and confirm that FCC disconnect revokes
the remote token.

The Carribrary model test proves the shared record: a page saved through a link
is stored in `ReadingEntries` and appears in Carribrary's normal reading view,
and a page edited in that normal view reaches the linked app. It also checks
that private notes and sessions survive, and that pages from the earlier bridge
are upgraded once.

An optional live contract test runs the same link/update path against a real
Carribrary server:

```sh
CARRIBRARY_LIVE_MANIFEST=/path/to/manifest.json \
NODE_EXTRA_CA_CERTS=/path/to/test-ca.crt \
npx tsx --tsconfig tsconfig.web.json --test --test-reporter=spec tests/reading-live.test.ts
```

Create the manifest with the Carribrary test executable:

```sh
dotnet home-library-native/tests/bin/Release/net10.0/HomeLibrary.Tests.dll \
  --prepare-reader-link-live /tmp/carribrary-live https://localhost:5095
```

The live check reads the real `ReadingEntries` row in `library.sqlite`; it does
not rely on the link table alone.

Carribrary model tests:

```sh
.tools/dotnet/dotnet home-library-native/tests/bin/Release/net10.0/HomeLibrary.Tests.dll --reader-links-only
```

## Accessibility

The reading integration targets WCAG 2.2 AA on three screens: FCC My Reading,
FCC Settings → Connections → Carribrary reading, and Carribrary Account →
Connected reading.

- Page rows are labelled groups with a heading, visible input labels, input
  help and error descriptions, and a progress bar with a numeric value and text.
- Save, sync, link, revoke and one-time-code results use live status regions or
  alerts. A failed save also keeps its message in the row, and a failed link
  confirmation keeps its message in the confirmation panel. Validation errors
  use alerts and `aria-invalid`, and focus moves to the field that needs
  attention.
- Focus returns to the save control or row after an update, to the section title
  after linking or disconnecting, and to the Create button after a revocation.
- Status words, input borders and keyboard focus rings meet the 3:1 or 4.5:1
  contrast thresholds in every built-in colour scheme. A custom theme is blocked
  when one of its module colours cannot carry readable status text.
- Phone layouts wrap the linked-reader actions instead of clipping them.

This is a focused pass, not a whole-app accessibility audit. It was checked
with the TypeScript build, the reading, reading UI and theme tests, a jsdom check
of the Carribrary panel, and browser layout checks at desktop and phone widths. A
screen-reader and axe audit remain follow-up work.

## Current limits

- The linked page edit changes the current page, total pages and finished state
  in `ReadingEntries`. It does not create Carribrary reading sessions, quotes or
  notes; use Carribrary for those.
- One Carribrary library link per FCC profile. A second library needs a separate
  profile until multi-link support is added.
- A child profile's link is created by a parent or administrator from their own
  sign-in. A child can view and disconnect it, but cannot create one alone.
- Carribrary's current encrypted borrower vault is not readable by its server.
  FCC can show server-side goal, rating, sessions and loans when the reader
  grants each one, but cannot read or write private vault notes. Carribrary
  2.0.66 does not issue those grants, so progress is the current scope. New sessions
  logged in the vault do not sync.
- FCC cannot verify that a real Carribrary build enforces the progress consent
  itself; it only enforces what the claim response reports. The live contract
  test is skipped without `CARRIBRARY_LIVE_MANIFEST`, so against a Carribrary
  build that reports no progress scope the link stays refused and the reading
  sync is unfinished until that build is checked on real hardware.
- Reading minutes, streaks, challenges, personal notes, book summaries, reading
  assignments, rewards, allowances and the Kiosk Studio Reading panel are not
  in this milestone.
- Due notices appear in the FCC inbox. They do not create calendar events and
  do not claim background push delivery.
- Public-library providers (Hoopla, Libby, OverDrive) and manual external loans
  are not included.
