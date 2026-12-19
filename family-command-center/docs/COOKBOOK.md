# Cookbook and meal planning

This development pass implements the Cookbook foundation and the connected
recipe → meal → groceries workflow from the feature-review handoff. The
follow-up requests also add chore reward goals, profile editing and invitation QR codes. See
[the comparison and plan](FEATURE_REVIEW.md) for subsequent phases.

## Save and find recipes

Open **Cookbook → Add recipe**. Enter the title, ingredient names, quantities,
units, instructions, servings or yield, preparation/cooking time, category,
verified dietary labels, source attribution and household notes. Use a blank
line between instruction steps. The category field is a chooser; see
[recipe categories](#recipe-categories).

Upload an optional PNG, JPEG or WebP photo up to 512 KB. Images are stored in
the household database and served through authenticated API routes. Search by
title, ingredient or note, choose a category, filter by known total time, and
use **Family favorites**. Unknown preparation or cooking time is excluded from
the total-time filter.

**Edit** updates a recipe. **Print recipe** opens the browser's print dialog.
Concurrent edits require a reload before overwriting a newer version. Recipes
with matching titles or source addresses prompt before an intentional duplicate
or adaptation is saved.

## Recipe categories

Every recipe belongs to a category. The Cookbook starts with Breakfast, Lunch,
Dinner, Dessert, Snack, Side dish, Drink and Miscellaneous. A recipe saved with
no category goes to **Miscellaneous**, so no recipe is left without a group.
Old recipes with a blank category move to Miscellaneous when the household
upgrades.

To add a category, open **Add recipe** or **Edit**, choose **Category** and pick
**Create a new category…**, then type the name and save. The name is trimmed,
repeated spaces are collapsed, and names that differ only in capital letters
count as one category. A name is up to 40 characters. The new category stays on
the list for every recipe and appears in the Cookbook filter.

Open **Cookbook → Manage categories** to delete a custom category. Deleting a
category moves its recipes to **Miscellaneous**. Starter categories always stay
on the list.

Any profile that can edit recipes can add or delete a custom category. A profile
with only view access reads the list and the filter. TV sessions stay read-only.
An imported recipe keeps the category it names; if it has none, it goes to
Miscellaneous.

A name another cookbook uses for a starter category joins that shelf instead of
starting a second one: **Desserts** becomes **Dessert**, **Sides** becomes **Side
dish**, **Drinks** becomes **Drink**, and **Misc**, **Other** and **Uncategorized**
become **Miscellaneous**. A household name always wins, so a family that already
has **Desserts** keeps it. Any other name is kept as written and added to the
list. Recipes from Dishweaver (formerly Reelcipe) follow the same rule, and the
phone is sent the household's category list; see
[Dishweaver sync](REELCIPE_SYNC.md#categories).

## Import a website

1. Copy a public recipe address.
2. Open **Cookbook → Import from website → Read recipe**.
3. Select a recipe if several are found, then choose **Review recipe**.
4. Verify the original ingredient lines, quantities, instructions, yield, times
   and attribution. Complete missing information manually.
5. Choose **Import website photo** if you want FCC to retrieve and store the
   suggested image. External image URLs are kept out of image elements.
6. Save the reviewed recipe.

The importer reads published Schema.org Recipe JSON-LD from ordinary HTML,
arrays and graph structures, including nested instruction sections. It preserves
ingredient wording. Quantity/unit fields can be separated during review when
the source is clear. A page without supported structured data retains its
source address and opens manual completion.

Website access restrictions, unsupported markup, response limits or unavailable
servers can require manual entry. Keep source attribution, respect the original
site's terms and content rights, and use private household notes for adaptations.

## Permissions and security

- **View Cookbook** authorizes recipe, photo, source and household-note reads.
- **Edit Cookbook** authorizes creation, editing, favorites and deletion.
- **Import recipe websites** authorizes outbound recipe and photo retrieval.
  It also requires view and edit access.
- Administrators and parents receive all three permissions by default. Children
  receive view access. Administrators can adjust permissions.
- Existing invitation admission, session/role checks and the TV editing lock
  apply to recipe routes. Anonymous public paths retain the neutral welcome.
- The importer blocks local/private/link-local/multicast/reserved addresses,
  common metadata destinations, credentials in URLs and nonstandard ports.
  It validates every DNS answer, pins the approved connection address and
  revalidates each redirect. HTTPS downgrades are rejected.
- A request has a 12-second deadline, at most four redirects, a 2 MB HTML limit
  or 512 KB photo limit, strict content types and no household cookies,
  authorization headers or referrer. Compressed responses are refused.
- Imports are limited to eight attempts per minute per profile and three
  concurrent imports. Scripts are parsed as data and never executed.
- Recipe data stays out of FCC's general browser-wide offline resource cache.

## Recipe → meal → groceries

Open a saved recipe and choose **Plan a meal**. Select the day, meal type and
cook. Confirm the original servings and planned servings, then save. FCC opens
the weekly meal plan at that date. A meal slot already in use must be edited or
removed explicitly. Open a planned meal to change its date, cook or servings,
read its saved cooking details, or remove it. Each meal type has its own actions.

The meal keeps a copy of the recipe ingredients, directions, source attribution
and notes. Later Cookbook edits or deletion do not change this copy. Recipe
photos remain in the Cookbook rather than being copied into every meal.
Recipe details in planned meals still require View Cookbook permission.
Shared meal titles, dates, preparers and serving counts remain visible in the
household meal plan.

Choose the cart beside a planned meal to **Review ingredients**, or choose
**Add ingredients to shopping list** directly from a recipe. Pick a shopping
list, uncheck pantry items and edit the ingredient name, amount and unit.
Planned meals start with their saved servings. To try another serving count,
choose Recalculate amounts, which asks before resetting review edits and
selections. Confirm the final list before adding. New items start in Other and
can be categorized in Groceries.

Plain decimal amounts, fractions and common Unicode fractions can be scaled.
Simple imported ingredient lines such as “1 cup flour” can be split into fields.
Ranges, package sizes and prose stay unchanged with a review warning when
scaling cannot be confirmed. Missing serving counts require review. No metric
or volume/weight conversion is attempted. Cooking instructions retain their
original wording, including any embedded amounts.

An explicit Combine checkbox appears for an unchecked item with the same name
and a compatible unit and numeric amount. Combining adds the amounts and keeps
the existing unit, notes and category. Changed items cause an atomic conflict,
so no rows are partly added. Other entries become separate items. Checked items
are preserved. A saved request receipt makes network retries safe, including
across server restart. An uncertain result locks that review to the exact retry
until it succeeds or receives a definite rejection. These transfers require an
online household connection and are not queued as generic offline actions.

Handwritten meals still work with ingredients entered one per line. Native share
sheets, dedicated cooking mode and device-scoped offline recipe downloads remain
future work. The four-panel default dashboard remains the starting view.

## Data and migration

Migration 9 adds recipes and their index. Migration 10 adds reward catalogs,
per-member reward goals and redemption request history. These are additive
changes. Migration 11 adds saved recipe details and serving counts to existing
meal entries and records ingredient transfer receipts. Migration 23 adds the
household category table and moves recipes with a blank category to
Miscellaneous. SQLite backups include all of these tables and private photos. The
portable JSON export includes the new records.

Back up before upgrading. To roll back across these migrations, stop FCC and
restore the earlier database backup with the earlier program version. Preserve
a copy of the current database so later household changes remain recoverable.

## Source verification

The automated suite passes 241 of its 242 tests; the skipped test is the live
Carribrary contract check, which needs an external manifest. Coverage includes
calendar, chore, shopping, bills, permissions, backup and both actual
Caddy/TLS hosting configurations. Cookbook coverage includes recipe
CRUD/search/filtering, categories and new-category creation, duplicate review,
concurrent edits, private photos, SSRF and redirect/DNS pinning checks,
malformed structured data, exports/restores, migration preservation, reward
reservation races and profile authorization. Meal integration tests cover
scaling, snapshots after recipe edits/deletion, rescheduling, atomic quantity
combination, stale/checked item protection, permissions, retry safety, migration
preservation and export/restart.

Live importer smoke checks on November 18, 2026 extracted supported JSON-LD
from three public pages, with source attribution and image references present.

| Website | Recipe | Ingredients | Instruction steps |
| --- | --- | --- | --- |
| BBC Good Food | Easy pancakes | 6 | 5 |
| King Arthur Baking | Original Cake Pan Cake | 12 | 12 |
| Allrecipes | Good Old-Fashioned Pancakes | 7 | 5 |

These are compatibility checks against the pages as returned during this run.
The automated extraction tests use synthetic data for repeatability.

Browser verification results and release constraints are recorded in
[the release notes](RELEASE_NOTES.md).

## Dishweaver cookbook import

Dishweaver (formerly Reelcipe) is the Android recipe app. Its backup format has
not changed, so files made by either name import the same way.
In Dishweaver choose **Back up cookbook** and save its JSON file. In FCC
choose **Cookbook → Import from Dishweaver**, choose that file, expand recipes to
review ingredients/steps and import the selected recipes. Existing titles or
source URLs are skipped. Importing again does not overwrite household edits.
Only profiles with recipe import and editing permissions can import; TV sessions
cannot. File previews do not save recipes. A selected batch is saved atomically.

Ingredients keep their original wording. Free-text cooking time and capture text
are stored in notes, with a warning if capture text needs shortening. Creator,
platform and original public URL are retained. Dishweaver's exported photos are
empty in this version, so images are not imported. This is a file transfer from
Dishweaver's private phone storage, not a background connection to its app data.

## Dishweaver automatic sync

A one-time QR pairing in **Settings → Devices → Dishweaver (formerly Reelcipe)**
keeps the two cookbooks in sync without a backup file: new and edited Dishweaver
recipes arrive on their own, household edits go back to the phone, and Dishweaver
shows the same meal dates, types and serving counts the household planned.
Duplicates, two-sided edits and deletions are handled explicitly — a recipe a
planned meal uses is never removed. See [Dishweaver sync](REELCIPE_SYNC.md).
