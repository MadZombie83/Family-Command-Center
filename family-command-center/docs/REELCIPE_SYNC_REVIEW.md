# Reelcipe sync review — December 1, 2026

**Follow-up status: findings 1–8 below are fixed in source and verified.** The
original findings are retained as review history. No packages were built.
Both apps typecheck; the full suites pass (FCC 121/121, Reelcipe 208/208).
`tests/integration/reelcipe-sync.mjs` pairs the actual Reelcipe worker with an
isolated FCC server and verifies conflicts, recovery, meal servings, protected
deletion and FCC-to-phone removal. Run with
`node --import tsx tests/integration/reelcipe-sync.mjs`.

First matches now conflict unless identical or explicitly resolved. Deletion
checks the last-known version, missing recipes produce durable removal signals,
and explicit Keep mine can restore a deleted recipe as a new household copy.
Use theirs retains recipe identity and requests a fresh snapshot. Timestamp/ID
cursors and page draining handle bulk imports. The phone has one revision-aware
worker that preserves in-flight edits/deletes and does not acknowledge failed
local writes. Saving schedules a short debounced sync, with UI refresh after
completion; clock changes cannot make a new queued revision older than its last
acknowledgement. The migration regression now follows the installed migration
version and closes its fixture on failure.

No new migration or release-version change was required for these corrections.
Rebuild FCC's server payload and the Reelcipe APK from this source together.
Physical Android and production-server validation remain outstanding. Meal
editing and FCC-to-Reelcipe photo transfer remain outside this correction.

## Original review (superseded by fixes above)

Reviewed Freebuff's initial FCC and `reelcipe/` source. Initial verdict: useful foundation,
but not ready to release as reliable automatic sync. No application code was
changed, packages built, or live household data accessed for this review.

## Release-blocking findings

1. **P1 — First pairing silently overwrites household recipes.**
   `server/services/reelcipe-sync.ts:121–138`: an unlinked incoming recipe
   matches by title OR source URL, and the differing draft is saved over the
   match when no knownVersion is supplied (normal first sync). Reproduced:
   existing household recipe with 8 servings becomes the incoming 2-serving
   version without confirmation. This can also collapse different dishes from
   the same recipe-roundup URL. Require explicit identity/adoption confirmation
   or a conflict when content differs; keep household edits intact.

2. **P1 — Delete ignores concurrent household edits.**
   `server/services/reelcipe-sync.ts:241–253`: a phone tombstone checks phone
   timestamps and planned-meal references but never compares the household
   version before deleting. Reproduced: edit in FCC after pairing, then delete
   the old phone copy; the newer household copy is removed instead of producing
   a conflict. Apply version-aware conflict resolution to deletion too.

3. **P1 — FCC deletions never reach the phone.**
   `server/services/reelcipe-sync.ts:334–342`, `reelcipe/src/lib/fcc-sync.ts:370–396`:
   pull returns only existing recipes; there is no deletion/tombstone payload or
   client deletion handler. Reproduced: delete a linked FCC recipe, then pull;
   no removal signal is returned. A later phone push saying “removed” only
   clears sync metadata; it does not remove the surviving phone recipe. Send
   durable deletion changes and handle pending phone edits as conflicts.

4. **P1 — “Use theirs” can discard the pending edit without restoring FCC's copy.**
   `reelcipe/src/lib/fcc-sync.ts:377–388,412–422`: a conflicted pull skips the
   recipe but advances the global cursor. `useRemote` clears pending/known
   entries while retaining that cursor. The older FCC change then falls outside
   subsequent pulls. Verified retained cursor in a reproduction; the server
   filters exclusively by updated_at, so clearing known does not re-request it.
   Fetch that recipe explicitly or retain/reset an appropriate recovery cursor.

5. **P2 — Equal-timestamp pagination cannot progress.**
   `server/services/reelcipe-sync.ts:339–342,399`: a 500-row page uses only its
   final updated_at as an inclusive cursor. Reproduced with 501 recipes sharing
   one timestamp: repeated pulls return exactly the same first 500 recipes.
   Use a stable (timestamp, ID) cursor or monotonic change sequence and drain
   pages safely. Bulk imports can give many rows the same timestamp.

## Additional source findings to address

6. **P1 — Async sync can overwrite newer queued changes.**
   `reelcipe/src/lib/fcc-auto.ts:142–188`: sync loads one state snapshot, awaits
   network/storage operations and repeatedly saves that stale snapshot. A recipe
   saved/deleted while the request is in flight updates localStorage separately;
   the sync response can overwrite that newer queue. Multiple launch/online/
   visibility/manual runs are not serialized either. Add one in-flight worker,
   merge persisted edits and acknowledge only the exact sent revision. This was
   identified by source inspection, not a device reproduction.

7. **P1 — Failed local saves are acknowledged as successful.**
   `reelcipe/src/lib/fcc-auto.ts:174–184`: saveLocalRecipe failures are swallowed,
   then the advanced cursor/known versions are persisted and the UI reports
   success. Subsequent pulls skip those recipes. Keep failed saves retryable
   and surface storage errors; do not acknowledge unsaved versions. Identified
   by source inspection.

8. **P2 — Saving while online does not schedule sync.**
   Recipe save handlers queue the recipe, while automatic execution is wired to
   launch, online and visibility changes only. A cook staying in the open app
   must press Sync or leave/return before queued saves reach FCC. Add a debounced
   queue-change trigger coordinated with the single worker. Source inspection.

## Scope clarification

Meal plans currently flow **FCC → Reelcipe, read-only**. The Reelcipe dialog
explicitly tells users to plan in FCC; the API only pushes recipes and pulls
meals. This is not two-way meal-plan editing. Recipe photo retrieval exists on
the server, but the current pull application retains the phone's existing image
and does not fetch newly supplied FCC photos. Do not promise full photo sync.

## Checks performed

- FCC typecheck passed.
- Reelcipe `tsc --noEmit` passed.
- Existing FCC Reelcipe tests: 5/5 passed.
- Existing Reelcipe sync tests: 8/8 passed.
- Additional isolated reproductions confirmed findings 1, 2, 3 and 5 and the
  cursor state in finding 4. Script:
  `.temp/verification/reelcipe-sync-review.ts`.
- No Android device, real server pairing, or browser end-to-end test performed.

Freebuff should add regression tests for these findings and fix them before
packaging. Keep existing work and signing identities intact; coordinate release
versions from the current package files, not the older 0.6.6 handoff.
