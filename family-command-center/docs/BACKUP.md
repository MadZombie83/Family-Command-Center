# Backup, restore and export

Everything a household creates lives in a single SQLite file:

```
data/family-command-center.db
```

Cookbook photos and branding images are stored in this database, so its size
grows with uploaded images. Back up the file through the snapshot command below.

## Backups

Take a snapshot before every upgrade. Upgrades replace program files only and
keep the data folder, but a backup is still the safest rollback. See
[`UPGRADING.md`](UPGRADING.md) for the in-place upgrade path for each package.

```bash
npm run backup                      # data/backups/family-command-center-<stamp>.db
npm run backup -- --keep 30         # keep 30 snapshots instead of 14
npm run backup -- --out /mnt/usb/fcc-backups
```

The script uses SQLite's `VACUUM INTO`, which writes a complete, consistent copy
while the server is running. You never need to stop the server to back up, and a
snapshot is never half-written.

Snapshots are pruned oldest-first beyond `--keep` (default 14).

**Automatic backups are built in.** While the server runs, it checks once a
minute and saves a snapshot to the backup folder when one is due. The default is
one snapshot every day, keeping the newest 14. An administrator changes this in
**Settings → Data & backups → Automatic backups** (on/off, frequency and how
many snapshots to keep). The same page shows the last backup time, the last
source (manual or scheduled), the number of snapshots kept, and the error text
if the last attempt failed. A failed attempt waits up to an hour before retrying.
Restore is still a command-line step; there is no in-app restore.

The command-line schedule remains available if you prefer it:

```bash
crontab -e
# every night at 2:10, keep 30 days
10 2 * * * cd "$HOME/Family Command Center" && /usr/bin/node scripts/backup.mjs --keep 30 >> "$HOME/fcc-backup.log" 2>&1
```

Also copy snapshots somewhere that is not the server's own disk — an external
drive, a NAS share, or a synced folder. A backup on the same failing disk is not
a backup.

You can also download a snapshot from a browser: **Settings → Data & backups →
Download a backup** (administrator only).

### What a snapshot exposes and what it does not

Treat every snapshot as sensitive household data, like a copy of the database.
A leaked snapshot can expose:

- household records: calendar, chores, groceries, bills, trips, messages and photos;
- profile names, PIN and password hashes (attackable offline, never plain text);
- active session token hashes, push subscription endpoints and browser keys;
- private subscribed-calendar addresses, which can contain their own secret tokens;
- calendar provider credentials, but only in encrypted form. They need the separate
  owner-only `data/integration.key` file (or the operator's `FCC_SECRET`) to decrypt;
- guest invite and pairing token hashes (the raw tokens are not stored).

New snapshots **do not include the Web Push VAPID private key**. The server keeps
that key in an owner-only file, `data/push-vapid.json`, outside the database and
outside the backup folder. Keep that file private too. Snapshots made before
this change may still contain the old key row in `meta`; keep older snapshots
private for the same reason. Restoring an old snapshot still works: on start,
FCC moves its key row into `data/push-vapid.json` and removes it from the database.
If a new snapshot is restored into a clean data folder without `push-vapid.json`,
FCC creates a new push key and clears the old subscriptions; each browser turns
closed-app push on again on its next visit. Copy `data/push-vapid.json` separately
when moving to a new computer if you want existing browser push subscriptions to
keep working. `data/integration.key` stays outside snapshots too; a restored
database without it cannot decrypt provider tokens, so reconnect those calendars.
Caddy and LAN HTTPS private keys are separate files and are not in a snapshot.
The portable JSON export also excludes password, PIN and session hashes, push
endpoints, provider credentials and the VAPID key.

## Restore

Stop the server first — SQLite allows one writer, and you do not want the running
process holding the old file.

```bash
systemctl --user stop family-command-center     # or Ctrl+C in the terminal
npm run restore -- latest                       # or a specific .db file
systemctl --user start family-command-center
```

`npm run restore` does four things:

1. Verifies `PRAGMA integrity_check` on the backup.
2. Checks the required tables and columns exist (so an unrelated SQLite file or a
   half-copied download is rejected instead of silently installed).
3. Copies the current database aside as
   `<name>.pre-restore-<stamp>.db` — a restore is itself reversible.
4. Copies the snapshot into place.

It refuses to run while the server answers on its port, unless you pass
`--force`. Run against a backup from before a newer code version: migrations
replay on start.

## Testing a restore (do this occasionally)

Restores that have never been tried tend to fail. A safe rehearsal takes a minute
and never touches your real data:

```bash
npm run backup
mkdir -p /tmp/fcc-rehearsal
FCC_DATA_DIR=/tmp/fcc-rehearsal FCC_DB=/tmp/fcc-rehearsal/test.db FCC_PORT=8125 \
  npm run restore -- latest --force
FCC_DATA_DIR=/tmp/fcc-rehearsal FCC_PORT=8125 node dist/server/index.js
```

Open `http://localhost:8125`, sign in with your usual PIN, and check that
appointments, chores and bills are there. Delete `/tmp/fcc-rehearsal` afterwards.

The automated suite includes the same check (`tests/backup.test.ts`): it creates a
household, writes a backup, restores it into a brand-new database, and asserts the
data and sessions survive.

## Export

**Settings → Data & backup → Export JSON** (administrator) produces a portable
file of household data — profiles, events, chores, groceries, bills, trips,
settings — with password and PIN hashes stripped. Keep it as a readable copy of
your household's history, or as something to import from later. It is not a
drop-in restore format; use a snapshot for that.

## Moving to a new computer

1. On the old machine: `npm run backup`.
2. Copy the whole project folder **and** `data/` to the new machine. `data/`
   includes `push-vapid.json` and `integration.key`, which snapshots deliberately
   exclude; if you move only a snapshot, expect to turn browser push on again and
   reconnect calendar accounts.
3. Install Node 22.5+ there, run `npm install && npm run build`.
4. `npm start`, and check the same LAN address works.

Profiles, PINs, sessions and history all come along; nothing needs re-entering.

## If the database is lost

Sessions are the only thing that cannot be recreated — household data is in the
snapshot. If you have no snapshot, the JSON export carries the main household
records except passwords and binary images such as uploaded scene packs. A new
administrator can be created by starting from an empty `data/` folder and
running setup again.

## What is in a snapshot

| Table | Contents |
| --- | --- |
| `household` | Household name, time zone, settings JSON, revision counter |
| `profiles` | Names, roles, colours, notification prefs, password/PIN hashes |
| `sessions` | Active sign-ins (so restored devices stay signed in) |
| `events`, `event_exceptions`, `event_participants` | Calendar, including per-occurrence edits |
| `chores`, `chore_subtasks`, `chore_assignments` | Chore rules, rotations, completion history |
| `grocery_lists`, `grocery_items`, `inventory_items` | Shopping and what is already at home |
| `meal_plans`, `meal_entries` | Weekly meal plan, saved recipe details and servings |
| `ingredient_transfers` | Ingredient transfer source references and retry receipts |
| `bills`, `bill_payments`, `budgets`, `expenses` | Money, without bank access |
| `trips`, `trip_itinerary`, `trip_tasks`, `trip_packing`, `trip_meals`, `packing_templates` | Trip planning |
| `notifications`, `push_subscriptions`, `idempotency` | Reminders, browser Web Push subscriptions (session-bound) and safe offline replay |
| `pairing_codes` | Waiting/used TV pairing codes (expired ones are pruned) |
| `calendar_feeds`, `calendar_feed_events` | Subscribed read-only calendars and their imported events |
| `event_invites` | Guest links and their answers (tokens stored hashed) |
| `scene_packs`, `scene_pack_images` | Uploaded landscape packs: names, attribution, permission notes, revision and the sanitized scene photos |
| `schema_migrations`, `meta` | Schema version history, small bookkeeping keys and backup status; the VAPID private key is kept in `data/push-vapid.json`, not here |

Cookbook recipes/photos, reward catalogs, per-member goals and redemption history
are included in database snapshots and portable JSON exports. Uploaded landscape
scene packs, including their photos, are included in database snapshots and
restored with them; they are not in the portable JSON export. Per-device dashboard
panel order remains a browser preference. Server-backed saved layouts are a later phase.
