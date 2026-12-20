# Upgrading Family Command Center

Upgrading replaces **program files only**. The household database, uploaded
branding images, calendar credentials, backups, HTTPS settings and Caddy
certificates are kept in the data folder.

## Before every upgrade

1. Open **Settings → Data & backups → Backup now**, or run `npm run backup`.
2. Keep a copy of the backup somewhere other than the server.
3. Do not delete the data folder.
4. If the release notes mention a database migration, the server applies it
   automatically on the next start. That is why the backup comes first.

There is no need to uninstall the previous version for any supported package.
The installer or package manager updates the app in place.

## Public access and invitation migration

Migration 8 keeps existing accounts, sessions and pairings and removes anonymous
public household/profile discovery. The bare public address shows a welcome
page. Existing configured households can continue password sign-in at the public
address followed by `/sign-in` during transition.

1. On the server computer, open `http://localhost:8123` and sign in as an
   administrator.
2. Set passwords for members who currently use a PIN alone.
3. In **Settings → Server setup → Household invitations**, create a private
   link and copy it immediately.
4. Test it in a fresh browser. The link expires in 15 minutes and works once.
   After **Accept invitation**, sign in using the exact profile name or ID and
   password. Browser approval lasts 30 days.
5. Choose **Require invitations** after checking your household's devices.
   Revoke links and their associated sessions from the same page when needed.

If access needs recovery, use localhost and the same local administrator to
restore transition sign-in. First-run setup stays closed after configuration.
Duplicate profile names require a profile ID for remote sign-in.

For a binary rollback across this migration, stop the server and restore the
pre-upgrade database backup together with the previous program version.
Keep a separate copy of the current database so you retain later changes.

The source verification and pending Windows/device rehearsals are recorded in
[the public access audit](PUBLIC_ACCESS_AUDIT.md).

## Windows setup executable

1. Run the new `family-command-center-<version>-windows-setup.exe`.
2. The installer detects the existing version and says it will upgrade it.
3. It stops the old server, replaces the program files and restarts the app.
4. Your data stays in `%LOCALAPPDATA%\Family Command Center\data`.

Do **not** run the old uninstaller first. The uninstaller is only for removing
the app; its default action intentionally keeps the data for a future reinstall.

## Debian / Ubuntu

Install the new `.deb` over the old one, either by double-clicking it in the
software center or with:

```bash
sudo apt install ./family-command-center-<new-version>-amd64.deb
```

The package manager replaces `/usr/lib/family-command-center` and keeps the
database in `~/.local/share/family-command-center`. Close the running app before
starting the new version; the desktop launcher opens the updated app.

## AppImage

1. Stop the old app: `./family-command-center-<old>.AppImage --stop`.
2. Replace the old AppImage file with the new one.
3. Make the new file executable if needed: `chmod +x family-command-center-<new>.AppImage`.
4. Double-click it, or run it once.

The database and logs remain in `$XDG_DATA_HOME/family-command-center` (normally
`~/.local/share/family-command-center`). There is nothing to uninstall.

## Flatpak

Install the new bundle over the existing installation:

```bash
flatpak install --user family-command-center-<new>-x86_64.flatpak
flatpak run org.familycommandcenter.FamilyCommandCenter
```

Flatpak keeps app data under
`~/.var/app/org.familycommandcenter.FamilyCommandCenter/data/family-command-center`.
Do not use `flatpak uninstall` for an upgrade.

## macOS

1. Quit Family Command Center.
2. Open the new `family-command-center-<version>-macos-universal.zip`.
3. Replace the old **Family Command Center.app** with the new one, normally in
   **Applications**.
4. Open the new app.

Household data stays in `~/Library/Application Support/Family Command Center`.
The `.app` bundle is the program; the data is deliberately outside it.

## Linux server tarball

The installer now reuses the data folder and HTTPS settings recorded by the
existing `family-command-center.service`. Stop the old service, unpack the new
release, and run the installer from the new folder:

```bash
systemctl --user stop family-command-center
tar xzf family-command-center-<new-version>-linux.tar.gz
cd family-command-center-<new-version>
bash scripts/install.sh
```

If the old installation is in a different folder, the installer keeps using its
`data/` folder automatically. You can also point at it explicitly:

```bash
bash scripts/install.sh --data-dir "/path/to/old/data"
```

To preserve an unusual data location and public HTTPS settings, the installer
reads the existing unit before writing the new one. Pass `--no-https` to turn
HTTPS off, or `--domain`/`--email` to replace it.

Stopping the service before unpacking avoids replacing files while the old
process is serving them. If you unpacked first, `install.sh` still restarts the
service after writing the new unit.

## Source checkout

```bash
cd "/path/to/Family Command Center"
npm run backup
git pull
npm install
npm run build
systemctl --user restart family-command-center
```

If you use a process manager instead of systemd, restart it after the build.
Database migrations are applied on startup.

## Weather providers

Weather now defaults to **Automatic**: the US National Weather Service in the
United States and MET Norway elsewhere. Existing households need no change;
their saved location becomes automatic on upgrade. No account or subscription
is required. A US location falls back to MET Norway if NWS is unavailable.

FCC uses its published project contact by default. Set `FCC_WEATHER_CONTACT` to the operator's email or support URL on a public server.
Open-Meteo is now optional: select it only with `FCC_OPEN_METEO_API_KEY` for a
commercial key, or `FCC_OPEN_METEO_ALLOW_FREE=1` for a non-commercial install.
See [`WEATHER_PROVIDERS.md`](WEATHER_PROVIDERS.md).

## Android and Google TV

Tap the new APK to install it over the existing app. Android keeps the app's
saved server address when the signing key is unchanged. The shipped debug key
must stay the same; if it changes, Android requires an uninstall, which clears
the saved address. See [`INSTALL.md`](INSTALL.md#android-app).

Google TV uses the separate `family-command-center-<version>-google-tv.apk`.
Install it over the old TV app with the same signing key. The TV build has its
own application ID, so it does not replace the phone app.

Amazon Fire tablets use `family-command-center-fire-tablet.apk`; Fire TV uses
`family-command-center-fire-tv.apk`. Keep the same release key for every Amazon
Appstore update. See [`FIRE_OS.md`](FIRE_OS.md).

## Samsung Tizen TV

Sign the new `.wgt` with the same Samsung certificate/profile and install it over
the old app. The household server, not the TV package, owns the database, so the
TV keeps its server address and session. Do not remove the old TV app first
unless the TV explicitly refuses the replacement; removing it is a last resort,
not the normal upgrade path. See [`TV.md`](TV.md#updating-the-tv-app).

## Roku

Roku is a sideload source ZIP, not a store app. In Roku developer mode, upload
the new `family-command-center-<version>-roku.zip` from the TV's developer page.
Roku signs it on the device. The household server owns the data. This is not an
in-place store update; check the saved server address after the update. See
[`ROKU_AND_GOOGLE_TV.md`](ROKU_AND_GOOGLE_TV.md).

## Raspberry Pi card image

The card image is a complete Raspberry Pi OS. It does not upgrade an existing
card in place. Take a backup, write the new image to a new card, boot, finish
the first-run setup and run `fcc-install`, then restore the backup. See
[`INSTALL.md`](INSTALL.md#raspberry-pi-64-bit-raspberry-pi-os).

## FCC OS

FCC OS is a live appliance image, not an in-place package upgrade. Get the new
ISO or `FCC-OS-PC-amd64.img`, write it and boot it with the same persistence
volume. The 1.0.0 downloads release splits the live ISO into two parts under
2 GiB each; rejoin them and check the result as shown in
[`INSTALL.md`](INSTALL.md#release-packages). Follow
[`platform/fcc-os/README.md`](../platform/fcc-os/README.md); the prototype is
not ready to be the only copy of a household.

## What is kept

| Item | Normal location |
| --- | --- |
| Database, profiles and history | `<data>/family-command-center.db` |
| Backups | `<data>/backups` |
| Branding uploads and settings | Inside the database |
| Calendar credential key | `<data>/integration.key`, or `FCC_SECRET` |
| Caddy certificates and HTTPS settings | `<data>/caddy` and `<data>/https.env` (where used) |
| Optional file configuration | `config/fcc.config.json` (not replaced by package installers) |

## Rolling back

Keep the backup from before the upgrade. Stop the server, restore the snapshot
with `npm run restore -- <file>`, then start the older version. Database
migrations are not automatically reversed, so a rollback is safest with the
matching older app and its pre-upgrade backup.

## If an upgrade goes wrong

- Read the service log:
  - Linux service: `journalctl --user -u family-command-center -f`
  - Windows: `%LOCALAPPDATA%\Family Command Center\data\logs\server.log`
  - macOS: `~/Library/Application Support/Family Command Center/logs/server.log`
  - AppImage: `<data>/logs/server.log`
- Confirm the data folder still exists and contains
  `family-command-center.db`.
- Re-run the installer/package for the same version; it is safe to repeat.
- Restore the pre-upgrade backup if the server will not start.

## Cookbook and reward migrations

Migrations 9–11 add recipe storage, reward catalogs, per-member goals,
redemption history, saved meal recipe details and ingredient transfer receipts. Take a database backup before starting the updated server.
Cookbook photos are included in that database. Source validation and the pending
platform release checks are in [RELEASE_NOTES.md](RELEASE_NOTES.md).


Migration 12 adds expiring, hashed QR television approval requests. Existing
household records and sessions are preserved. Install the 0.6.2 server before
updating the phone and TV shells to use QR approval. Pending requests are
transient and excluded from portable household JSON exports.


### 0.6.3 connection update

No database migration is added. Legacy HTTPS loopback defaults are upgraded to
LAN plus HTTPS by default. `lanAccess: false` / `FCC_LAN_ACCESS=0` explicitly
keeps localhost-only access. Restart the server after the update and use
Settings → Devices → Connect another device to share its actual addresses.
Install phone/TV updates over existing apps so saved server and sessions remain.
Generic TV packages have no household URL preset. See CONNECTIONS.md.
