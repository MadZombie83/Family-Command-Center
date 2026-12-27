# Installing Family Command Center

The whole application is one Node.js process plus a SQLite file. The Windows,
Debian, AppImage and macOS packages are point-and-click: install, let the tray
icon start the server, and finish the first-run wizard in the browser. A source
checkout or Linux server tarball can use the command-line steps below; the app’s
**Settings → Server setup** page handles HTTPS and calendar credentials either
way.

## Release packages

Current release: **1.0.2**.

`npm run package` produces ready-to-install artifacts in `release/<version>/`
(for example `release/1.0.2/`). Each version writes its own folder, so an older
release and its `SHA256SUMS` stay available when a newer one is built. The table
also lists the Raspberry Pi card image and FCC OS images, which are built
separately as noted below:

| Artifact | For |
| --- | --- |
| `*-linux.tar.gz` | Linux server: prebuilt server + `scripts/install.sh` (systemd user service) |
| `*-amd64.deb` | Debian/Ubuntu desktop: double-click installer with Node bundled |
| `*-windows-setup.exe` | Windows 10/11: double-click installer with Node bundled |
| `*-windows.zip` | Windows portable server files (advanced/manual use) |
| `*-x86_64.AppImage` | Linux desktop: single executable with Node and the server bundled |
| `*-x86_64.flatpak` | Linux desktop: sandboxed Flatpak bundle (needs a Freedesktop runtime) |
| `*-macos-universal.zip` | macOS 11+: Intel and Apple Silicon app with Node bundled |
| `*-raspberry-pi-arm64.tar.gz` | Raspberry Pi 3/4/5 or Zero 2 W (64-bit OS): server archive with Node 22 and arm64 Caddy bundled |
| `*-raspberry-pi-arm64.img` | Raspberry Pi SD-card image: Raspberry Pi OS Lite 64-bit with the server on the card, one command to install |
| `FCC-OS-PC-amd64.img` | PC boot image: the FCC OS live system as a disk image, written with `dd` or Etcher |
| `*-android.apk` | Android phone/tablet: thin app that connects to your server |
| `*-google-tv.apk` | Google TV / Android TV: native TV app with remote setup and QR pairing |
| `*-roku.zip` | Roku: sideload source ZIP; Roku signs it on the TV |
| `*-tizen.wgt` | Samsung TV; unsigned generic widget, sign it with a Samsung certificate before installing |
| `FCC-OS-Live-1.0.0-amd64.iso.part-aa` | FCC OS live ISO, first part: download it with `part-ab` and rejoin them |
| `FCC-OS-Live-1.0.0-amd64.iso.part-ab` | FCC OS live ISO, second part |
| `FCC-OS-Live-1.0.0-amd64.iso.sha256` | Checksum for the rejoined FCC OS ISO |
| `FCC-OS-Live-1.0.0-amd64.iso.REJOIN.txt` | Rejoin commands for macOS and Windows |
| `SHA256SUMS` | Checksums for the downloads |

The Android and Google TV APKs are included when an Android SDK and JDK 17+
are available, and the Windows `.exe` needs NSIS. The scripts find local tools
in `.tools/android-sdk`, `.tools/jdk17` and `.tools/nsis`, or accept `--sdk`,
`--jdk`, `ANDROID_SDK_ROOT`, `ANDROID_HOME`, `JAVA_HOME`, `--nsis` and
`MAKENSIS`.
Amazon Fire APKs are store-specific and are built separately with
`npm run amazon:build`; see [`FIRE_OS.md`](FIRE_OS.md). Without them the build skips that artifact; it never reuses an APK
from an older version. The Raspberry Pi card image is built separately with
`npm run raspberry-pi:image`, and the FCC OS ISO/PC image with
`platform/fcc-os/live/build-live.sh` (see `platform/fcc-os/README.md`).

FCC OS is an engineering prototype, not a consumer-ready installer. `npm run
package` does not build an FCC OS ISO; build one separately with
`platform/fcc-os/live/build-live.sh` and record its checksum beside the packages.
The published live ISO from the
[1.0.0 release](https://github.com/MadZombie83/Family-Command-Center/releases/tag/v1.0.0)
is split into two parts under 2 GiB.
Download `FCC-OS-Live-1.0.0-amd64.iso.part-aa`,
`FCC-OS-Live-1.0.0-amd64.iso.part-ab` and
`FCC-OS-Live-1.0.0-amd64.iso.sha256`, then rejoin the parts and check the
result:

```bash
cat FCC-OS-Live-1.0.0-amd64.iso.part-aa FCC-OS-Live-1.0.0-amd64.iso.part-ab > FCC-OS-Live-1.0.0-amd64.iso
sha256sum -c FCC-OS-Live-1.0.0-amd64.iso.sha256
```

`FCC-OS-Live-1.0.0-amd64.iso.REJOIN.txt` has the commands for macOS and
Windows. The rejoined ISO SHA-256 is
`3c19574b9cfb6b93249b53de76e0959224f63759acb48ea31db75b798e7121cd`.

Persistent live mode needs a separate `fcc-persistence` volume;
`platform/fcc-os/README.md` covers the image, persistence and boot checks.

The `.deb`, `.exe`, macOS app, AppImage and Flatpak bundle contain `dist/`,
production `node_modules` and their own runtime. The Linux/Windows server
archives contain `dist/` and production `node_modules`, so a server-only install
needs just Node.js 22.5+ — no npm install, compiler or internet access. The
Raspberry Pi archive is that same server tree with the arm64 Node 22 runtime and
arm64 Caddy already inside, so a Pi needs nothing installed first. Each archive
includes a short first-run note with these instructions in brief
(`INSTALL-FIRST.txt`, or `RASPBERRY-PI.txt` for the Pi) and
`THIRD_PARTY_NOTICES.md` with the bundled licences and attributions.

## 1. Prepare the machine

- **Node.js 22.5 or newer** for a source checkout or server tarball. Check with
  `node --version`; install it from your distribution's package manager or
  [nodejs.org](https://nodejs.org). Node 22 LTS or 24 LTS are both fine. Skip
  this for the `.deb`, `.exe`, macOS app, AppImage or Flatpak — they include the
  runtime — and for the Raspberry Pi archive, which brings its own.
- About 200 MB of disk for the app, plus whatever your photos-free database
  needs (a busy household year is a few megabytes).
- The computer should have a fixed address on your network: either a DHCP
  reservation on your router, or a static IP.

## 2. Install

```bash
cd "/path/to/Family Command Center"
npm install
npm run build
npm start
```

On first start the server prints something like:

```
Family Command Center listening on http://localhost:8123 (LAN: http://192.168.1.20:8123)
```

Open the LAN address on any device in the house, or open the Android app and
choose the server the app finds on your Wi-Fi. The guided setup asks one easy
question at a time, with a progress bar and plain hints. You can review and edit
every answer before you finish:

| Step | Notes |
| --- | --- |
| Family name | Shown in the header and on TV screens, e.g. "The Miller Family" |
| Your name | Becomes the administrator profile; the first person in the home |
| Password | Used for full sign-in, 8+ characters, with a Show/Hide control |
| Quick PIN | Optional 4–8 digits, for fast sign-in on the TV and shared tablets |
| Time zone | Pre-filled from the device; change it only if it is wrong |
| Example data | Optional; off by default. Safe to skip, and can be deleted later |
| Modules | Choose which modules are active and their order; the same organizer as **Settings → Modules** |

After the review step, a short ready screen opens the new home. You can add the
rest of the family in **Settings → Profiles**.

Setup from a phone is open for the first hour after the server starts, and it
closes for good as soon as the household exists. If that hour passes before you
finish, restart the server and open the app again. On the server computer,
`http://localhost:8123` always shows the wizard. Set
`FCC_SETUP_WINDOW_MINUTES=0` to keep setup on the server computer only.

## 3. Run it on startup

**Desktop packages (Windows, Debian, AppImage, macOS):** nothing else to do. On
Windows and Linux the installer adds a notification-area tray icon and starts
the server. Right-click the icon to open the app, stop, restart, start, or open
**Server & Caddy settings**. Debian also adds a **Family Command Center Server
Setup** Start-menu entry. On macOS, open the app and use **Settings → Server
setup** inside it.

**Linux server tarball:** for everyday use, run it on startup with a systemd user
service. The installer checks Node, installs dependencies, builds, writes the
unit and starts it — no sudo, and re-running it is safe:

```bash
FCC_PORT=8123 bash scripts/install.sh

# Or, with a public domain and automatic HTTPS through the bundled Caddy:
bash scripts/install.sh --domain family.example.com --email you@example.com
```

It prints the local and LAN addresses. Useful commands afterwards:

```bash
systemctl --user status family-command-center
systemctl --user restart family-command-center
journalctl --user -u family-command-center -f
```

`loginctl enable-linger "$USER"` (run by the installer when available) keeps the
server running after you log out. On a machine without systemd, use
`bash scripts/install.sh --build-only` and start it with
`FCC_PORT=8123 node dist/server/index.js` from your own supervisor or container.

<details>
<summary>Manual unit file</summary>

```bash
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/family-command-center.service <<'EOF'
[Unit]
Description=Family Command Center
After=network-online.target

[Service]
Type=simple
WorkingDirectory=%h/Family Command Center
ExecStart=/usr/bin/env node dist/server/index.js
Environment=FCC_PORT=8123
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now family-command-center
loginctl enable-linger "$USER"
```
</details>

### Container (optional)

The server is a normal Node process and needs a writable volume for `data/`:

```bash
docker run -d --name family-command-center \
  -p 8123:8123 \
  -v "$PWD/data:/app/data" \
  -e FCC_DATA_DIR=/app/data \
  --restart unless-stopped \
  node:24-slim sh -c "cd /app && npm ci --omit=dev && node dist/server/index.js"
```

(Mount or copy `dist/` and `node_modules`/`package.json` into the container; the
`data` volume is the only state that matters.)

### Raspberry Pi (64-bit Raspberry Pi OS)

`family-command-center-<version>-raspberry-pi-arm64.tar.gz` is the Linux server
archive with everything a Pi needs already inside: the official Node.js 22
`linux-arm64` runtime, the arm64 Caddy binary and the production dependencies.
Nothing is compiled on the Pi and no packages have to be installed first.

Use a Pi 3, 4, 5 or Zero 2 W running the **64-bit** Raspberry Pi OS. 32-bit
Raspberry Pi OS will not run it — Node.js 22 has no official `armv7` build.

The Raspberry Pi card image (`family-command-center-<version>-
raspberry-pi-arm64.img`) is built separately with `npm run raspberry-pi:image`.
It is the official Raspberry Pi OS Lite 64-bit image
with the archive already on the card. Write it with Raspberry Pi Imager or `dd`
(it needs a 16 GB card or larger), boot the Pi, finish the first-run setup, then
run `fcc-install`. That command unpacks the app into your home folder and runs
the same installer as below.

Boot check for the 0.9.6 rebuild (December 11, 2026): the rebuilt
`FCC-OS-PC-amd64.img` booted a virtual machine in UEFI temporary mode, the
health address answered and the kiosk painted its screen. The rebuilt Pi card
image carries the same application files but was not booted again in that
rebuild. The card image booted in an emulated Pi 4 earlier in that release: it
started its own kernel, mounted the card's root filesystem and started systemd
as arm64. An emulated Pi has no working console for the first-run setup, so
finish that setup on real hardware. Neither check replaces a test on your own
hardware.

```bash
tar xzf family-command-center-*-raspberry-pi-arm64.tar.gz
cd family-command-center-*-raspberry-pi-arm64
bash install-raspberry-pi.sh
```

`install-raspberry-pi.sh` puts the bundled runtime first on `PATH` and then runs
the same `scripts/install.sh` as the Linux server tarball, so the result is the
same: a `systemctl --user` service, data in `./data` beside the app, and the LAN
address printed at the end (for example `http://192.168.1.20:8123`). Public
HTTPS takes the same options:

```bash
bash install-raspberry-pi.sh --domain family.example.com --email you@example.com
```

Give the Pi a DHCP reservation on the router so the address saved in phone and
TV profiles does not change, and run `sudo loginctl enable-linger "$USER"` if
the service should survive logging out (the installer does this when it can).
Unpacked, the archive takes about 400 MB, so a 16 GB card is plenty; the
household database itself stays a few megabytes. A Zero 2 W is enough for a
small household, a Pi 4 or 5 is comfortable.

Upgrading is the same as the Linux server archive: stop the service, unpack the
new archive somewhere new and run its installer again — it reuses the existing
data folder and HTTPS settings.

### Linux desktop (Debian/Ubuntu, AppImage or Flatpak)

The desktop packages are alternatives to the systemd installer. They bundle
Node and the production dependencies, so nothing needs to be installed on the
host except the package runtime; the server still keeps its data on this machine.

**Debian/Ubuntu package — recommended:** double-click
`family-command-center-*-amd64.deb` and choose **Install** in your software
center. Then open **Family Command Center** from the application menu. It
installs a normal desktop launcher and needs no terminal. Remove it later from
the software center; household data in `~/.local/share/family-command-center`
is kept.

**AppImage** — one file, no installation. Double-click the `.AppImage` in your
file manager. If the file manager only opens an archive, make it executable once
in its Properties → Permissions, or run:

```bash
chmod +x family-command-center-*-x86_64.AppImage
./family-command-center-*-x86_64.AppImage
```

The first launch starts the server, opens the browser, and keeps its database in
`~/.local/share/family-command-center` (or `$XDG_DATA_HOME/family-command-center`).
Useful options:

```bash
./family-command-center-*.AppImage --no-browser      # start without opening a browser
./family-command-center-*.AppImage --port 9000
./family-command-center-*.AppImage --data-dir /srv/fcc-data
./family-command-center-*.AppImage --stop
```

If a server is already answering on the port, launching the AppImage opens it
instead of starting a second copy. Its log is `logs/server.log` inside the data
directory.

**Flatpak** — sandboxed, menu-integrated:

```bash
flatpak install --user family-command-center-*-x86_64.flatpak
flatpak run org.familycommandcenter.FamilyCommandCenter
flatpak kill org.familycommandcenter.FamilyCommandCenter   # stop it
```

It needs the `org.freedesktop.Platform` 25.08 runtime, the branch this bundle
was built against. Flatpak usually installs it as a dependency; if not:
`flatpak install --user flathub org.freedesktop.Platform//25.08`. The database
lives under
`~/.var/app/org.familycommandcenter.FamilyCommandCenter/data/family-command-center`.
The Flatpak has network access for the LAN server and can ask the desktop portal
to open the browser; if no browser opens, visit `http://localhost:8123` yourself.

The AppImage and Flatpak listen on port 8123 by default. Do not run one at the
same time as the systemd service on that port; the desktop package detects the
running server and opens it instead of starting a second one.

### Windows

Double-click **family-command-center-*-windows-setup.exe**. No administrator
rights, command prompt or PowerShell is needed, and Node.js is included. The
installer:

- installs the app and its own Node runtime under
  `%LOCALAPPDATA%\Family Command Center\app`;
- creates **Family Command Center** shortcuts (with the application icon) in
  the Start Menu, on the desktop and in the per-user startup folder, plus an
  **Uninstall Family Command Center** Start Menu shortcut;
- starts the server hidden, writes logs to
  `%LOCALAPPDATA%\Family Command Center\data\logs\server.log`, and opens
  `http://localhost:8123`;
- keeps household data in `%LOCALAPPDATA%\Family Command Center\data`; the
  uninstaller asks whether to delete that data too, and keeps it by default
  unless you explicitly choose to delete it;
- detects an existing installation and upgrades it in place. Running the new
  setup program stops the old server, replaces the program files and restarts
  the app. Do not uninstall the old version first.

If other devices cannot reach the PC, allow TCP 8123 through Windows Firewall
from **Windows Security → Firewall & network protection → Allow an app through
firewall** (or your firewall's normal settings screen).

The `*-windows.zip` is the portable/manual fallback for advanced users who want
the server files without installing the app. It is not needed for a normal
Windows install.

### macOS

Unzip `family-command-center-*-macos-universal.zip`, then open **Family Command
Center.app**. It contains Intel and Apple Silicon Node runtimes and all
production dependencies, so there is no separate Node.js install. The first
launch opens the browser at `http://localhost:8123`; the app keeps running until
you quit it. Household data is stored in `~/Library/Application Support/Family
Command Center` and lasts across upgrades.

The app is not signed or notarized. If macOS says it cannot verify the app, open
it once with **right-click → Open** and confirm. To launch it automatically at
login, add it under **System Settings → General → Login Items**.

## 4. Phones, tablets and the TV

### Android app

Copy `family-command-center-<version>-android.apk` to the phone, open it, and
allow installing unknown apps when Android asks (Settings → Apps → Special
access → Install unknown apps, for the app you opened the file with). It is a
small WebView shell, signed with the machine's standard Android debug key
(`~/.android/debug.keystore`) — suitable for sideloading, not for Play Store
distribution. To upgrade, tap the new APK over the old app; do not uninstall it
first. Keep the same keystore so Android accepts the replacement and preserves
the saved server address. If the signing key changes, Android requires an
uninstall, which clears that address.

On first launch, enter the address the server printed, for example
`http://192.168.1.20:8123`. The phone and server must be on the same network.
The address is remembered; change it later in **Settings → This device →
Change server address**. The app keeps its own session cookie and file-upload
support for branding images.

To build the APK yourself you need a JDK 17+ and an Android SDK with any
Build-Tools and Platform from 34 up — install both from Android Studio's **SDK
Manager**. The build finds an SDK configured through `ANDROID_SDK_ROOT`,
`ANDROID_HOME`, `android/local.properties`, the local `.tools/android-sdk`
folder, or the usual Android Studio location; it also finds a JDK in
`JAVA_HOME` or `.tools/jdk17`. Pick a different SDK with `--sdk`, or a
different JDK with `--jdk`:

```bash
npm run android:build -- --sdk "$HOME/Android/Sdk"
```

The browser PWA still works on phones, but Android only offers "Install app" for
secure origins (HTTPS or localhost), so the APK is the practical install path
for a plain-HTTP LAN server.

### Google TV / Android TV

The release includes `family-command-center-<version>-google-tv.apk`, a separate
native TV app (`com.familycommandcenter.tv`) with its own server setup, QR
pairing and remote navigation. Install it with
`adb install -r family-command-center-<version>-google-tv.apk`, or copy it to
the device and open it. It needs Android System WebView. See
[`ROKU_AND_GOOGLE_TV.md`](ROKU_AND_GOOGLE_TV.md).

To build it yourself, use `npm run google-tv:build` with the same Android SDK
and JDK as the phone APK. The TV build does not overwrite the phone APK.

### Amazon Fire tablets and Fire TV

Build both store APKs with:

```bash
npm run amazon:build -- --sdk "$HOME/Android/Sdk"
```

This writes `android/build-fire-tablet/family-command-center-fire-tablet.apk`
and `android/build-fire-tv/family-command-center-fire-tv.apk`. The default is
debug signed for device checks. For Amazon submission, create your own release
key and add `--release`; see [`FIRE_OS.md`](FIRE_OS.md) for signing, device
selection, store assets and reviewer access.

### Roku

`family-command-center-<version>-roku.zip` is a sideload source package, not a
signed Roku store channel. In Roku developer mode, open the developer page on
the TV and upload the ZIP. Roku signs it on the device. See
[`ROKU_AND_GOOGLE_TV.md`](ROKU_AND_GOOGLE_TV.md) for setup, pairing and current
limits.

### Samsung TV

Build with `npm run tizen:build`, or run `bash scripts/install-tizen.sh` after
signing the package. The TV needs a Samsung certificate tied to its DUID; see
[`docs/TV.md`](TV.md) for signing, developer mode and pairing.

## 5. Reach it from other devices

Open `http://<server-ip>:8123` on a phone. If nothing loads:

- Confirm both devices are on the same network (guest Wi-Fi often isolates clients).
- Allow the port in the firewall:
  ```bash
  sudo ufw allow 8123/tcp        # Ubuntu/Debian with ufw
  ```
- Check the server is listening on all interfaces: `FCC_HOST` should be
  `0.0.0.0` (the default). A loopback value there pins it to this machine.

## 6. HTTPS and access from outside the home

The app works over plain HTTP on a trusted LAN. For phones and TVs that need a
secure origin, or for access from outside the house, the packaged installers can
run the bundled Caddy automatically. Caddy obtains and renews a publicly trusted
Let's Encrypt certificate, so no certificate needs to be installed on a phone,
tablet or TV.

**You need a real DNS name.** Point an `A` (and, if you use IPv6, `AAAA`) record
at your router's public address. A dynamic-DNS name works too. HTTPS cannot be
issued for a bare LAN IP address, and Caddy's local CA is deliberately not used
here because phones and Tizen TVs would not trust it.

**Ports.** Caddy listens on local TCP `8443` (HTTPS) and `8080` (HTTP/ACME) so
it never needs root or sudo and does not collide with another web server. On the
router, forward external TCP `443` to the server's `8443`, and external TCP `80`
to `8080`. Those forwards are what make the public URL work and let certificates
renew. Open the same local ports in the server firewall if one is enabled.

### Desktop packages: use the Server setup page

On the server computer, open `http://localhost:8123`, sign in as an administrator, and choose **Settings → Server setup**.
Enter the domain and optional Let’s Encrypt email, then choose **Save & restart**.
The page starts Caddy, restarts Node with the new address, and shows a Caddy
status check. The Start-menu entry **Family Command Center Server Setup** opens
the same page directly.

This works on Windows, Debian, AppImage and macOS. No config file or command
line is needed. Changing or turning off public HTTPS is the same page.

**Already have Caddy?** Choose **Use an existing Caddy installation** on the
same page. Family Command Center searches the usual system locations and PATH,
lists what it finds with the version, and lets you choose the program or paste
its full path. You do not need to edit Caddy documentation or a Caddyfile. If
you are not sure, keep the included Caddy — that is the recommended choice.

### Invite browsers for public sign-in

At localhost on the server computer, open **Settings → Server setup →
Household invitations**. A new public installation requires invitations.
Create a link for the intended browser and copy it immediately. It can be used
once within 15 minutes. The recipient chooses **Accept invitation**, then signs
in with their exact profile name or ID and household password. Browser approval
lasts 30 days. A PIN-only profile needs a password before remote sign-in.

The public root shows a neutral welcome page. Household invitations lists link
and browser status and supports revocation, including sessions started with an
approval. Clearing cookies or changing browsers requires a new link.
Pair new televisions on the home network.

Upgraded households have transition password sign-in at the public address
followed by `/sign-in`. Test an invitation from a fresh browser, then choose
**Require invitations** at localhost. Existing sessions keep their normal expiry.
The local administrator can restore transition sign-in from the same page
during recovery.

See [the public access audit](PUBLIC_ACCESS_AUDIT.md) for verified boundaries
and remaining rollout checks.

### Linux server tarball (advanced)

```bash
bash scripts/install.sh --domain family.example.com --email you@example.com
```

The installer writes the domain into the systemd user service, keeps local-IP access enabled alongside HTTPS and starts Caddy with the server. Useful settings:

```bash
--domain family.example.com   # enable public HTTPS
--email you@example.com       # optional ACME account email
--https-port 8443             # local Caddy HTTPS port
--http-port 8080              # local Caddy HTTP/ACME port
--no-https                    # turn off public HTTPS
--data-dir /srv/fcc-data      # keep data somewhere other than ./data
```

To change the domain later, re-run the installer with the new `--domain`.
Re-running without HTTPS options keeps an existing domain and its ports; use
`--no-https` to turn HTTPS off. The installer also reuses the existing service's
data folder on upgrade.

### Windows setup

The Windows installer can leave public HTTPS off for a normal home-network
install. After installation, right-click the tray icon and choose **Server &
Caddy settings** (or use the Start-menu **Server setup** shortcut), enter the
domain and email, and choose **Save & restart**. The launcher starts the bundled
`caddy.exe` and the certificate store and database stay in `data`.

### Debian package, AppImage and Flatpak

These packages include Caddy and the same **Settings → Server setup** page. On
Debian the Start menu also has **Family Command Center Server Setup**. The
tray menu opens the page directly. No command line is needed.

### macOS app

Open **Settings → Server setup**, enter the domain and email, and choose **Save
& restart**. Caddy is inside the app bundle; the settings survive app upgrades.

### Addresses to use

- Public: `https://family.example.com` (after the router forwards 443 → 8443).
- On the home network, with the domain resolving to the server's LAN address:
  `https://family.example.com:8443`.
- Local check on the server: `https://localhost:8443` (certificate warning is
  expected because the certificate is for the public name).

Caddy keeps certificates under `<data>/caddy`; do not delete that folder when
updating. The first request after a fresh install can take a few seconds while
Let's Encrypt issues the certificate. Follow progress with:

```bash
journalctl --user -u family-command-center -f
```

**A VPN is still the lower-risk option.** Tailscale, WireGuard or your router's
VPN keeps the server off the public internet entirely. If you only need remote
access for your own phones, use a VPN instead of exposing ports. The Caddy mode
is for people who specifically need a normal `https://` address for TVs or
browser installation.

If another web server already owns ports `80` or `443` on the server, do not
fight it: keep Caddy on `8080`/`8443` and forward the router's external ports to
those local ports. Never expose the internal Node port `8123` directly to the
internet. There is no hostile-traffic rate limiter built for that.

If you already run another app behind Caddy, use one public Caddy and add FCC as
another reverse-proxy site instead of starting a second Caddy. See
[`docs/CADDY_WITH_OTHER_APPS.md`](CADDY_WITH_OTHER_APPS.md) for separate-hostname,
DuckDNS, Docker and same-hostname-port examples.

## Calendar connections (optional)

A read-only `.ics` feed needs only a URL. A **write-capable** Google or
Microsoft calendar needs a one-time OAuth app registration on the server. The
app shows the exact callback URL under **Settings → Connections**; use the copy
button, because a single character difference causes a redirect error.

**Google Calendar, in short**

1. Create a Google Cloud project and enable the **Google Calendar API**.
2. Complete **Google Auth platform → Branding**. Choose External for personal
   Gmail or Internal for Google Workspace.
3. For an External app, open **Audience → Publish app** and leave it in
   Production. Do not connect while it says Testing: Google expires Testing-mode
   authorizations after 7 days, which causes weekly reauthorization. If Google
   asks for branding URLs, use this server's public `/about` and `/privacy`
   pages.
4. Add the scopes `calendar.events` and `calendar.calendarlist.readonly` under
   **Data Access**.
5. Create a **Web application** OAuth client and register the Settings callback
   URL as an **Authorized redirect URI**.
6. Open **Settings → Server setup → Google Calendar**, paste the client ID and
   secret, and choose **Save**. Then enter `primary` or a calendar ID under
   **Settings → Connections** and choose **Connect Google**.

Each parent and administrator can connect a separate provider account. The
connected calendars are shared with the household, and **Reconnect** on a
connection card renews an expired authorization.

**Microsoft 365, in short**

1. Create a **Microsoft Entra app registration**.
2. Match **Supported account types** to `FCC_MICROSOFT_TENANT`; `common` requires
   work and personal accounts. A single-tenant app uses its Directory (tenant) ID.
3. Add the Settings callback URL under **Authentication → Web** — not
   Single-page application.
4. Create a client secret and copy its **Value** immediately.
5. Add delegated Microsoft Graph `Calendars.ReadWrite`; grant admin consent if
   the tenant requires it.
6. Open **Settings → Server setup → Microsoft 365**, paste the client ID,
   secret and tenant, and choose **Save**. Then connect with `primary` or a Graph
   calendar ID under **Settings → Connections**.

The complete click-by-click guide, including exact console pages and error
codes, is in [`CALENDAR_SYNC.md`](CALENDAR_SYNC.md) and in the app under
**Help → Calendar connections**. Provider credentials are encrypted at rest.

## Configuration

Normal desktop installs should use **Settings → Server setup**, which writes the
same data-folder configuration with owner-only permissions. For advanced or
headless deployments, precedence is: environment variables (`FCC_*`) →
`<data>/config.json` → `config/fcc.config.json` → defaults.

| Setting | Default | Meaning |
| --- | --- | --- |
| `FCC_CONFIG_FILE` | auto | Explicit JSON configuration file; skips the normal file lookup |
| `FCC_HOST` | `0.0.0.0` | Interface to bind; a loopback value keeps it on this machine |
| `FCC_PORT` | `8123` | Port to listen on |
| `FCC_DATA_DIR` | `./data` | Where the database lives |
| `FCC_DB` | `<dataDir>/family-command-center.db` | Database file |
| `FCC_BACKUP_DIR` | `<dataDir>/backups` | Snapshot folder |
| `FCC_SESSION_DAYS` | `30` | How long a sign-in lasts |
| `FCC_LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `FCC_TRUST_PROXY` | off | Set automatically when public HTTPS is enabled |
| `FCC_ALLOWED_ORIGINS` | empty | Extra origins allowed to call the API |
| `FCC_PUBLIC_URL` | `http://localhost:<port>` | Exact public origin for calendar OAuth callbacks |
| `FCC_HTTPS_DOMAIN` | empty | Public bare hostname; enables the bundled Caddy |
| `FCC_HTTPS_EMAIL` | empty | Optional Let's Encrypt account email |
| `FCC_HTTPS_PORT` | `8443` | Local Caddy HTTPS port |
| `FCC_HTTP_PORT` | `8080` | Local Caddy HTTP/ACME port |
| `FCC_CADDY_BIN` | bundled `caddy/caddy` | Override the Caddy executable path |
| `FCC_SECRET` | generated key file | Long random value used to encrypt calendar credentials; portable across machines |
| `FCC_GOOGLE_CLIENT_ID` | empty | Google OAuth web client ID for two-way calendar connections |
| `FCC_GOOGLE_CLIENT_SECRET` | empty | Google OAuth web client secret |
| `FCC_MICROSOFT_CLIENT_ID` | empty | Microsoft Entra application client ID |
| `FCC_MICROSOFT_CLIENT_SECRET` | empty | Microsoft Entra application client secret |
| `FCC_MICROSOFT_TENANT` | `common` | Microsoft tenant ID or `common` |
| `FCC_WEATHER_CONTACT` | project support contact | Operator email or support URL in the NWS/MET Norway User-Agent |
| `FCC_PUSH_SUBJECT` | project support contact | VAPID contact (a `mailto:` address or public `https:` URL) sent with Web Push; Apple rejects localhost addresses |
| `FCC_GEOCODING_URL` | empty | Operator-provided Nominatim-compatible search endpoint; without configuration use coordinates under Advanced |
| `FCC_NOMINATIM_ALLOW_PUBLIC` | off | Explicit opt-in to public Nominatim for policy-compliant small deployments; its application-wide limit cannot be enforced across independent installations |
| `FCC_OPEN_METEO_API_KEY` | empty | Optional Open-Meteo commercial key; never used automatically |
| `FCC_OPEN_METEO_ALLOW_FREE` | off | Allow the non-commercial Open-Meteo endpoint; tests or non-commercial use only |

Copy `config/fcc.config.example.json` to `config/fcc.config.json` for a
file-based configuration, or copy it to `<data>/config.json` so a package
upgrade or macOS `.app` replacement cannot remove it. Both files are
git-ignored. Only the keys you need are required; keep the JSON valid.

## Updating

Every supported package upgrades **in place**. Do not run the uninstaller first.
Take a backup from **Settings → Data & backups** (or `npm run backup`) before
changing versions.

| Package | Upgrade action | Data kept in |
| --- | --- | --- |
| Windows setup | Run the new `windows-setup.exe`; it stops the old server, replaces the app and restarts it. | `%LOCALAPPDATA%\Family Command Center\data` |
| Debian/Ubuntu | Install the new `.deb` over the old package. | `~/.local/share/family-command-center` |
| AppImage | Stop the old app, replace the `.AppImage`, launch it. | `~/.local/share/family-command-center` |
| Flatpak | `flatpak install --user` the new `.flatpak`, then start it. | The Flatpak app-data directory |
| macOS | Quit the app, replace the `.app`, open it. | `~/Library/Application Support/Family Command Center` |
| Linux server | Stop the service, unpack the new archive, run `bash scripts/install.sh`. It reuses the old data folder and HTTPS settings. | The existing `data/` folder |
| Raspberry Pi | Stop the service, unpack the new `raspberry-pi-arm64` archive, run `bash install-raspberry-pi.sh` from it. Same data folder and HTTPS settings. | The existing `data/` folder |
| Raspberry Pi card image | Write the new image to a new card, boot, run `fcc-install`, then restore your backup. It does not upgrade the old card in place. | A backup you restore after setup |
| Source checkout | `git pull`, `npm install`, `npm run build`, restart the service. | `data/` |
| Android | Tap the new APK over the old app; keep the same signing key. | The saved server address |
| Google TV | Tap the new `google-tv.apk` over the old TV app; keep the same signing key. | The saved server address |
| Roku | Upload the new source ZIP in developer mode. This is not an in-place store update. | The server owns the data |
| Samsung TV | Sign with the same certificate and install the new `.wgt` over the old app. | The server owns the data |

Database migrations run automatically on start and are recorded in the
`schema_migrations` table, so an older backup still restores into a newer server.
The full platform-by-platform guide, rollback advice and log locations are in
[`UPGRADING.md`](UPGRADING.md).

## Removing

Stop the service, then delete the folder. The only state is `data/` — keep it if
you may want the household history later, or export JSON from
**Settings → Data & backup** first.


### Local IP and HTTPS together (0.6.3)

Local-IP access stays available with Shared HTTPS and FCC-managed HTTPS. The
home-network switch controls binding independently of Caddy. Read
[CONNECTIONS.md](CONNECTIONS.md) for address/QR sharing and the localhost-only
opt-out. `FCC_HOST=127.0.0.1` now pins the listener to this machine; leave it
unset when the LAN needs to reach the server.
