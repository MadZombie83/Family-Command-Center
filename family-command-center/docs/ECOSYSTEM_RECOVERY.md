# Returning to the December 11, 2026 working ecosystem

Use this procedure when an upgrade, a test or a hardware change goes wrong and
you need the three applications back in the state they were in on December 11,
2026. Follow the steps in order. Stop at the first step that does not match what
is written here, and do not continue on a guess.

Baseline folder: `/path/to/user/FCC-Ecosystem-Backups/2026-12-11/`

Read `docs/ECOSYSTEM_BASELINE_2026-12-11.md` first. It records what was verified
and what was not.

## What "working state" means here

| Application | Version | Android code | Database |
| --- | --- | --- | --- |
| Family Command Center | 0.9.7 | 907 | schema 25 |
| Carribrary | 2.0.67-preview | 20067 | own library database |
| Dishweaver | 0.2.13 | 58 | own app database |

Compatible pairs: FCC 0.9.7 with Dishweaver 0.2.13, and FCC 0.9.7 with
Carribrary 2.0.67-preview.

## 1. Stop the FCC server

```bash
systemctl --user stop family-command-center
# or, if it runs in a terminal, press Ctrl+C in that terminal
```

Confirm it is down:

```bash
curl -s http://127.0.0.1:8123/api/health || echo "server is down"
```

## 2. Keep the current database

Never overwrite the database you have now. `npm run restore` copies the current
file aside by itself, but make your own copy first if you have changed anything
since December 11:

```bash
cd "/path/to/user/Family Command Center"
npm run backup -- --out /path/to/user/fcc-before-recovery
```

## 3. Restore the December 11 database

```bash
cd "/path/to/user/Family Command Center"
npm run restore -- \
  "/path/to/user/FCC-Ecosystem-Backups/2026-12-11/fcc/db/family-command-center-20261211-113442.db"
```

The script checks `PRAGMA integrity_check` and the required tables before it
copies anything. On December 11 the snapshot reported `profiles 4 · events 7 ·
chores 6`.

## 4. Return the program files to 0.9.7

Pick the line that matches how FCC is installed. Do **not** uninstall first.

```bash
# Debian / Ubuntu
sudo apt install "/path/to/user/FCC-Ecosystem-Backups/2026-12-11/fcc/artifacts/0.9.7/family-command-center-0.9.7-amd64.deb"

# Linux server tarball
cd /tmp && tar xzf "/path/to/user/FCC-Ecosystem-Backups/2026-12-11/fcc/artifacts/0.9.7/family-command-center-0.9.7-linux.tar.gz"
cd family-command-center-0.9.7 && bash scripts/install.sh
```

The data folder is kept. Database migrations only move forward: if the database
you restore came from a newer schema, restore the matching older snapshot too.

Source checkout instead of a package:

```bash
git checkout ecosystem-baseline-2026-12-11
npm install
npm run build
```

## 5. Start and check FCC

```bash
systemctl --user start family-command-center
curl -s http://127.0.0.1:8123/api/health
```

Expected: `{"ok":true,"version":"0.9.7",…}`. Sign in and confirm that the
calendar, chores, cookbook and My Reading pages load. `docs/BACKUP.md` has the
rehearsal procedure if you want to test a restore without touching the live
server.

## 6. Restore Dishweaver on the phone

Use the copy in
`/path/to/user/FCC-Ecosystem-Backups/2026-12-11/reelcipe/artifacts/dishweaver-0.2.13-debug.apk`
(SHA-256 `bcc77ea523288433d5d46b3343154f99140e0e43a99ba42ff3a9b0e6a3ee8ac1`).

Install it **over** the installed app. Do not uninstall. Uninstalling clears the
recipes that have not yet reached FCC and the saved FCC pairing.

The app keeps its data unless it is uninstalled or its data is cleared. If you
must reinstall on a fresh phone, pair again from FCC **Settings → Devices →
Dishweaver**; unpublished local recipes on the old phone cannot be recovered from
the server.

## 7. Restore Carribrary

Carribrary has no Git history, so its source is the archive:

`carribrary/source/carribrary-source-2.0.67-preview.tar.gz`

Unpack it into a working folder and build with its own documented script:

```bash
mkdir -p ~/carribrary-restore && cd ~/carribrary-restore
tar xzf "/path/to/user/FCC-Ecosystem-Backups/2026-12-11/carribrary/source/carribrary-source-2.0.67-preview.tar.gz"
cd home-library-native
bash Build-Carribrary.sh          # or the Windows build script
```

Restore the library data from Carribrary's own complete backup, not from a copied
SQLite file:

1. Stop the library server.
2. Use the Complete Backup Recovery tool with
   `carribrary/artifacts/Private-Backups/Carribrary-complete-2026-10-28.carribrary-backup`.
   The archive is encrypted; you need its password. It is not stored here.
3. Verify with `--verify-complete-backup` before unpacking to a new folder.
4. Only then start the library and reconnect the reader link.

The newest complete backup is dated **October 28, 2026**. Records created after
that date are only on the machine that holds the library today.

## 8. Reconnect the integrations

A restored database keeps its links only when the matching key is present:

- FCC `data/integration.key`, or the same `FCC_SECRET` value the server used.
  Without it, calendar credentials and Carribrary reader tokens cannot be read.
  FCC marks those links lost and asks you to link again. This is correct.
- Dishweaver keeps its FCC token on the phone, not on the server. After a server
  restore the token still works if the `app_links` row survived the restore.
  If the phone was reinstalled, pair again.
- Carribrary's reader link is held in `data/reader-links.sqlite` on the library
  machine, not in `library.sqlite`. Include it in a machine move.

## 9. Restore the Android app without uninstalling

Android refuses an older versionCode. To go back to an older app:

1. Keep the installed version. Do not uninstall it to "start clean".
2. Android will not accept a lower versionCode than the installed one. A rollback
   must be built as a corrective release with a **higher** versionCode, not by
   lowering the number.
3. If nothing else works and you must uninstall, expect to lose the saved server
   address and to run discovery again: install FCC, choose the discovered server,
   choose the household profile, enter the PIN.

The 0.9.7 APK is signed with the same key as the installed 0.9.7 app
(`0c9231d4…b705`), so a reinstall over the same version is accepted.

## 10. Keep the signing keys safe

`keys/` in this baseline folder holds the identities that let a future package
install over an installed one:

- `fcc-android-debug.keystore` — FCC phone and TV, certificate SHA-256
  `0c9231d42d4edcc61ffcf956c716a75c2344c3192b3b450a7e973c78bacdb705`.
- `dishweaver-debug.keystore` — Dishweaver, certificate SHA-256
  `5b2032e2d087141c3eff53d8a84a4d81b45d9814197292566ef1cac596a86258`.
- `carribrary-release.p12` and `carribrary-signing-password.txt` — Carribrary,
  certificate SHA-256 `323e070c7c70edf0f36617466756c5a69a1506d1b521b74e713e18343aa4830a`.

Copy this folder to offline media and keep it out of any shared or synced
location. If a key is lost, no package signed with it can be installed as an
update again; Android will demand an uninstall.

## 11. Verify the baseline copies

```bash
cd /path/to/user/FCC-Ecosystem-Backups/2026-12-11
sha256sum -c VERIFICATION.txt
```

Each line must say `OK`. If a package line fails, use the copy in
`fcc/artifacts/0.9.7/` and check its own `SHA256SUMS`.

## If you need to go further back

Older versions are still in the repositories:

- FCC: `git tag` then `git checkout <tag>`, and `release/<version>/` folders.
- Dishweaver: `git log` in `/path/to/user/Reelcipe` (history starts today) and
  `releases/` APKs, newest first.
- Carribrary: the `Carribrary-*<version>` folders, newest at 2.0.67-preview.

Per-version database snapshots before December 11 are not in this baseline folder.
Older FCC backups live in `data/backups/` on the server itself.

## What this procedure does not cover

- Moving to a different computer with the integrations live.
- FCC OS image reinstall, which needs a new USB write and a data restore.
- Carribrary on Windows.
- Any restore into a household other than this one.
