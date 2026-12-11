# Dishweaver (formerly Reelcipe) ↔ Family Command Center sync

Dishweaver (the Android recipe app, formerly Reelcipe) and Family Command Center
can be paired once, by QR code, and after that the two cookbooks stay in step
without the cook doing anything. The name changed in FCC only: the app's code,
its package and the sync routes still use `reelcipe`, so existing pairings keep
working.

- **Recipes sync both ways.** A recipe saved or edited in Dishweaver appears in the
  household Cookbook; an edit made there comes back to the phone.
- **The meal plan is shared.** Dishweaver shows the same meal dates, meal types and
  serving counts that FCC has planned, so the phone and the kitchen screen agree.
- **Offline is normal.** Changes made with no signal wait on the phone and are
  sent when the server is reachable again.
  Saving starts a debounced sync while the app is open. Only one worker runs;
  edits made during an upload stay queued until their own revision is accepted.
- **FCC owns meal planning.** The recipe → meal → groceries flow stays in FCC.
  Dishweaver has no meal-plan data of its own (version 0.1.43 has no meal model in
  its source), so it displays the household plan rather than editing it. Adding
  meal editing to Dishweaver is the next step, not something this release fakes.

## Categories

Both cookbooks use one list of category names, so a recipe is never filed in two
places.

- Dishweaver is sent the household's list: `GET /api/reelcipe/state` and
  `POST /api/reelcipe/pull` both return `categories`, which holds the starter
  names, the names the household added and the names already in use.
- When Dishweaver sends a category, FCC reads it with that list before it saves
  the recipe. A household name wins, so `baking` joins **Baking**. A name FCC does
  not have yet is matched to its starter shelf through the alias table:
  **Desserts** → **Dessert**, **Sides**/`Side` → **Side dish**, **Drinks**/
  **Beverage** → **Drink**, **Snacks** → **Snack**, **Breakfasts**/**Lunches**/
  **Dinners** → the matching meal, and **Misc**/**Other**/**Uncategorized** →
  **Miscellaneous**. Any other name is kept as written and added to the
  household list, so the family's own word is never lost.
- A recipe with no category still goes to **Miscellaneous**, on both sides.
- The mapping happens before the change is compared, so a repeat sync is still
  reported as unchanged rather than as an edit.

## Pairing once

1. In FCC open **Settings → Devices** and choose **Show pairing QR**.
2. In Dishweaver open **Family Command Center** (the send icon) and choose
   **Scan pairing code**.
3. Point the camera at the QR. If the camera cannot be used, type the six-digit
   code and the server address shown under the QR.

The QR holds a one-time secret and the server address; it does not contain a
password, and the phone never stores one. The code is valid for ten minutes and
works once. After pairing, the phone keeps a long-lived token (stored on the
server only as a SHA-256 hash) and the household can remove it at any time in
**Settings → Devices → Paired phones**.

One address may try twelve pairings in ten minutes. The count is kept in the
database, not in the memory of one server process, so every FCC process on the
same file counts the same attempts and a restart does not clear them.

## What happens to a change

Each recipe keeps its own id for its whole life, and FCC remembers which
household recipe it became. That mapping is what prevents duplicates and what
lets an edit on either side be recognised.

| Situation | Result |
|---|---|
| New recipe on the phone | Added to the Cookbook |
| Same recipe saved again | Updates the same row — never a second copy |
| The household already has an identical recipe | Linked to that recipe instead of duplicating it |
| A first-sync match differs | Conflict; the household copy stays untouched until the cook chooses |
| Edited only on the phone | Applied; the household version moves on by one |
| Edited only in FCC | Sent to the phone on the next sync |
| Edited in both since the last sync | **Conflict.** Nothing is overwritten. The cook chooses *Keep mine* or *Use theirs* in Dishweaver |
| An older copy arrives late | Ignored, so a stale push cannot roll a recipe back |
| Deleted on the phone | Conflicts if FCC has newer edits; otherwise removed unless a planned meal uses it, in which case it is kept there and stops syncing |
| Deleted in FCC | Removed from the phone when clean; pending phone edits require a decision. Explicit Keep mine restores a new household copy |

Deleting a recipe is never allowed to break a plan: a recipe that a meal entry
points at stays in the household, and the message the phone receives says why.

## Security

- Sync requests carry the phone's token in an `Authorization: Bearer` header.
  There are no cookies, so a web page has nothing to borrow.
- The signed-in profile that approved the pairing decides what the phone may do.
  Losing `edit_recipes` (or deactivating that profile) stops syncing immediately;
  removing the link in FCC stops it at once.
- Pairing requires a parent or administrator, and a view-only TV session cannot
  create one.
- The QR is single use, expires after ten minutes, and is replaced by any newer
  one from the same profile.
- `POST /api/reelcipe/*` is the only place that answers cross-origin, and it
  echoes the caller's origin for token-authenticated requests only.

## Files

FCC server:

- `server/services/app-links.ts` — pairing, token checks, listing, revocation.
- `server/services/reelcipe-sync.ts` — push/pull, adoption, conflicts, tombstones.
- `server/routes/reelcipe-sync.ts` — the phone API and the household endpoints.
- `server/db.ts` — migration 16 (`app_links`, `recipe_links`).
- `web/src/components/ReelcipeSyncPanel.tsx` — Settings → Devices → Dishweaver.

Dishweaver app (`reelcipe/`):

- `src/lib/fcc-sync.ts` — the offline queue, pull application and conflict rules.
- `src/lib/fcc-auto.ts` — the network and device glue (`syncNow`, `autoSync`).
- `src/lib/fcc-worker.ts` — serialized revision-aware uploads, page draining,
  reliable local-write acknowledgements and recovery.
- `src/lib/fcc.ts` — the recipe body FCC receives.
- `src/components/fcc-dialog.tsx` — pairing, status, conflicts, shared plan.
- `src/components/fcc-scan.tsx` — camera QR scanning for pairing only.
- `src/recipe-app.tsx` — queues a change when a recipe is saved or deleted and
  syncs on launch, on reconnect and when the app returns to the foreground.
  Saving also schedules sync, and completion refreshes the displayed library.

## Limits worth knowing

- **Android does not guarantee background work.** Sync runs while Dishweaver is
  open, when it regains focus, and when the phone reconnects. A recipe saved and
  then killed from the recents list syncs the next time the app is opened.
- **Photos travel one way for now.** A Dishweaver cover is sent to FCC (PNG, JPEG
  or WebP up to 512 KB; larger or other formats are left behind with a warning).
  FCC-side photos are not pulled back to the phone.
- **FCC-only recipes reach the phone when they can be cooked from.** A household
  recipe with no ingredients or no steps is not imported until it is complete.
- **Meal editing stays in FCC** until Dishweaver grows a meal plan of its own.

## Checks

- `tests/reelcipe-sync.test.ts` (FCC) covers pairing, token enforcement,
  revocation, idempotent push, adoption without duplicates, two-sided conflicts,
  deletion that spares a planned meal, and pulling the shared plan.
- `reelcipe/tests/fcc-sync.test.mjs` covers the QR payload, the offline queue,
  conflict choices, pull application and the delete tombstone.
- `reelcipe/tests/fcc-worker.test.mjs` checks in-flight edits/deletions,
  serialization, failed local writes, conflict recovery, pagination, unpairing
  and clock rollback.
- `node --import tsx tests/integration/reelcipe-sync.mjs` runs the actual phone
  worker against an isolated FCC server without building packages.

December 1 correction verification: FCC 121 tests and Dishweaver 208 tests pass,
both source typechecks pass, and the cross-app integration check passes. See
[review and corrections](REELCIPE_SYNC_REVIEW.md). Freebuff should rebuild the
FCC server/web payload and Dishweaver APK together; no packages were built here.
