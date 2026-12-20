# FCC OS — engineering prototype

**Your household. Your hardware. Your data.**

This is an additional FCC deployment platform. It uses the existing packaged FCC
application, not a fork. The platform version in `platform.json` tracks the
application release, so both are 1.0.0.

The plan for one image that starts Carribrary and FCC together, with one public
HTTPS setup and two DuckDNS names, is
[COMBINED_APPLIANCE_PLAN.md](docs/COMBINED_APPLIANCE_PLAN.md). It is a design and
work plan, not a built image. Phase 0 findings and the phased
implementation plan are in [AUDIT_AND_PLAN.md](docs/AUDIT_AND_PLAN.md).
Validation is recorded separately; the presence of a build script is not a
compatibility certification.

## Safety and scope

The tools stage files and create regular image files. They do not install
services on the development computer, write USB devices, partition disks, alter
bootloaders, or replace an installed operating system. Existing output paths
are refused. The isolated image builder sees only its ISO and disposable VM disk.

The Phase 1 prototype is not consumer-ready. Network/role/accessibility setup,
authenticated system maintenance, display-only navigation hardening, update
signatures, complete backup/migration UI, encrypted persistence creation and
persistence expansion remain follow-ups. The disk installer is a prototype: it
is checked in virtual machines only and erases the disk it is given. Do not use
the prototype as the only copy of a real household. No physical Pi, touch, USB,
Secure Boot or Ventoy compatibility is implied by VM results.

## Disk install (prototype)

The boot menu entry "Install FCC OS to a disk - erases the disk" starts the
installer. It lists the internal disks (never the boot stick or the boot
medium), asks for the disk number, then asks you to type `ERASE`. It makes a
GPT disk with a 1 MiB BIOS boot partition, a 512 MiB FAT EFI partition, an ext4
system partition (about half the disk, 6–24 GiB) and an ext4 household data
partition that uses the rest of the disk. Disks under 12 GB are not offered. It copies the system from the boot
medium, writes `/etc/fstab`, builds the initramfs, installs GRUB for BIOS and
UEFI and writes the boot menu.

A system started from that disk has no `boot=live` on its command line, so the
storage guard runs in `installed` mode: `/var/lib/fcc` is its own data
partition and household data can use all of it. The live stick is unchanged:
persistent and temporary live modes work as before.

Settings → Household storage shows the data partition's free and total space.
When the disk has free space after that partition (for example after the disk
is copied to a bigger one), **Grow storage** grows the partition and its ext4
filesystem online. The server asks polkit to start one unit, `fcc-os-grow`,
which runs `/usr/lib/fcc-os/bin/grow-data.sh` as root; the script refuses to run
on a live USB session.

## Platform layout

- Application: `/opt/fcc` (read-only during normal operation).
- Household DB, config, certificates and backups: `/var/lib/fcc` (fcc-server).
- Appliance state and Chromium profile: `/var/lib/fcc-os` (private kiosk subdir).
- Boot safety status: `/run/fcc-os` (volatile).
- Services: `fcc-os-storage`, `fcc-os-server`, `fcc-os-shell`, `fcc-os-kiosk`.
- Network state: NetworkManager keyfiles/state and Bluetooth state on the same
  Linux persistence volume.

Server and kiosk are separate services/accounts. Display sleep or a browser
restart does not stop the server. No browser sandbox/certificate bypass is used
in the appliance session. No SSH or shared administrator password is configured.

## Reproduce an amd64 prototype

Build-time host tools: Node ≥22.5, QEMU x86-64, xorriso, squashfs-tools,
e2fsprogs/debugfs, initramfs-tools (`lsinitramfs`) and coreutils. Package
installation happens inside the guest, not on the host. Internet is needed at
build time to populate the offline image. The boot harness additionally requires
`tesseract` for BIOS menu selection. Final appliance boot does not run npm or
fetch packages.

1. Obtain the official Debian Live 13.8.0 amd64 **standard** ISO from Debian's
   official live-image directory. Compare with its official SHA-256 manifest.
   The reviewed base hash is
   `fc9822eea307a45ad3ff0ab4649c977658710c681cadbf2ae5efef4347c67394`.
   Public release provenance still needs detached-signature validation.
2. Extract a clean existing FCC amd64 Debian package into an empty work folder
   using `dpkg-deb -x`. Its `usr/lib/family-command-center` directory includes
   Node, production dependencies, server, frontend and approved local artwork.
   Use the package's release checksum; never copy an installation's private data.
3. Run:

   ```sh
   bash platform/fcc-os/live/build-live.sh \
     /path/to/debian-live-13.8.0-amd64-standard.iso \
     /path/to/extracted/usr/lib/family-command-center \
     /path/to/NEW-build-directory 1024
   ```

   The directory must not exist. The guest gets a sparse 16 GiB disposable build
   disk. Monitor `serial.log`; hardware-free TCG emulation is substantially slower
   than accelerated virtualization, so `FCC_BUILD_ACCEL=kvm` runs the same
   builder on a host that offers `/dev/kvm` (TCG stays the default). A build is
   not a boot validation.

   Run boot validations one at a time on a TCG host. Three concurrent VMs on this
   host made every health-dependent run exceed the 300 s health budget while the
   controls still passed; run alone, the same runs pass. `--timeout-ms` can be
   raised, but running boots in sequence is the honest fix.

4. The candidate ISO, root filesystem, package-version manifest and SHA256SUMS
   are generated only after the guest reports successful completion. Read the
   actual validation report before distributing them.

   The build writes the image twice under two names: `FCC-OS-Live-amd64.iso` for
   burners and virtual machines, and `FCC-OS-PC-amd64.img` for `dd`, Etcher and
   other image writers. The bytes are the same: the Debian boot record is
   isohybrid, so one image boots from CD, USB stick or disk.

   The [1.0.0 downloads release](https://github.com/MadZombie83/Family-Command-Center-Downloads/releases/tag/v1.0.0)
   splits the live ISO into `FCC-OS-Live-1.0.0-amd64.iso.part-aa` and
   `FCC-OS-Live-1.0.0-amd64.iso.part-ab`. Rejoin and check them as shown in
   [`docs/INSTALL.md`](../../docs/INSTALL.md#release-packages) to get
   `FCC-OS-Live-1.0.0-amd64.iso`.

The prototype iteration is pinned to the FCC package selected at build time.
It does not silently absorb concurrent application edits. Production builds need
pinned package repositories/SOURCE_DATE_EPOCH, license/source provenance,
signing and artifact retention before claiming bit-for-bit reproducibility.

## Deterministic boot harness

The committed test harness replaces the former throwaway key-loop script:

```sh
node platform/fcc-os/tests/boot-harness.mjs \
  --firmware bios|uefi --mode persistent|temporary|recovery \
  --iso /path/to/FCC-OS-Live-amd64.iso \
  --output /path/to/NEW-boot-evidence \
  [--persistence-image /path/to/COPY-of-fcc-persistence.dat] \
  [--persistence-bus usb|virtio] \
  --expect-db-sha256 64_HEX_CHARACTERS (persistent mode, required)
```

`--output` must not exist. The harness chooses free loopback ports, starts an
isolated QEMU machine, waits for the visible boot menu, requests the selected
entry, and polls `/api/health` through the guest. It does not send keys on a
timer or use a fixed host port. Persistent mode also requires the persistence
image and the expected database hash. For persistent mode it reads the ext4
mount count before and after boot and requires it to increase, then verifies
the database. It cannot pass by merely reaching an unpersisted health endpoint.
After a successful boot it also reads the kiosk framebuffer and fails when the
appliance painted a blank or single-colour screen, recording the frame as
`kiosk.ppm`: a running server behind a blank screen is still unusable.

UEFI menus are read from the serial console. BIOS menus are read from QEMU's VGA
screenshot, and the refusal control reads the startup notice back from a VGA
screenshot, so both require `tesseract`. The host also needs
`qemu-system-x86_64`, TianoCore/OVMF images for UEFI, `e2fsprogs`, `debugfs`,
`squashfs-tools`, and Node 22.5 or newer.

Persistent mode attaches the supplied ext4 image and must use a copy when the
original needs preserving. After the guest powers down, the harness extracts
`/var/lib/fcc/family-command-center.db` and its `-wal`/`-shm` companions, runs
`e2fsck`, checks SQLite `integrity_check`, and writes the main file's SHA-256.
A non-empty WAL is refused because the logical database could differ even when
the main file is byte-identical. Persistent mode requires `--expect-db-sha256`;
the run fails if the extracted database does not match. The result records
`unchanged: true`, its table count, byte size, and the mount-count increase,
plus the persistence image's byte size and SHA-256 and the bus it was attached
on (`usb` or `virtio`), so the evidence names the attachment that was tested.
A temporary run is reported with no persistence media attached; failure to
mount the supplied image is a failure, not a temporary success. The image is
attached as a removable USB partition by default. `--persistence-bus virtio`
attaches it as a non-removable disk instead, which is how Ventoy's device-mapper
persistence backend appears to the guest; that is the attachment the persistent
entry must handle, because live-boot's removable-media lists skip `/dev/dm-*`.

Every `result.json` also records the ISO's byte size and SHA-256 and the harness
file's own SHA-256, git commit and `dirty` state. Pass
`--expect-iso-sha256 64_HEX_CHARACTERS` (copy it from `SHA256SUMS`) to refuse a
different image before QEMU starts; the harness then fails without creating the
output directory. A dirty harness means the file differs from that commit, and the
recorded harness SHA-256 says exactly what ran.

### Negative controls

A passing boot proves the success path, not the fail-closed path the household
safety rules depend on. Two controls are cheap and repeatable.

```sh
# Persistent entry with no persistence media: FCC must never answer health.
node platform/fcc-os/tests/boot-harness.mjs \
  --firmware uefi --mode persistent \
  --iso /path/to/FCC-OS-Live-amd64.iso \
  --output /path/to/NEW-refusal-evidence \
  --expect-iso-sha256 64_HEX_CHARACTERS \
  --expect-startup-refusal
```

The refusal run records `fccStarted: false`, `health: null`, which GRUB entry it
booted, `refusalSettleMs`, the measured `healthAbsenceMs` and a readable
`serialTail`. After the guest reaches a login prompt it watches `/api/health` for
the whole `--refusal-settle-ms` window (default 30000, 5000–300000), so the
control asserts an observed absence rather than a five-second guess. It cannot
pass if FCC starts without its saved storage, and it cannot be combined with
`--persistence-image` or `--expect-db-sha256`. A control treats any HTTP
response, including 503 while starting, as FCC running, and also fails when the
connection is accepted but never answered. QEMU user networking accepts the host
side even when the guest refuses it, so only a guest reset proves FCC is not
listening; a timeout is ambiguous and fails closed.

`--mode recovery` boots the "Install FCC OS to a disk" menu entry instead. It also requires
a login prompt and no FCC, and it accepts an optional `--persistence-image`. The
harness copies that image into the output directory and replays its ext4 journal
there with `e2fsck`, so the journal is clean before the run being tested; it then
attaches only the copy and requires `householdUnchanged: true`, the household
database inside the copy is byte-identical afterwards. The entry now starts
the real installer on its text console; the harness gives it no target disk and
no unattended answer flags, so it waits at its prompt and installs nothing.

Raw image bytes can change even when nothing is installed: the observed image
still had an un-replayed ext4 journal (its database inode reported 4 KB while
651 KB was committed in the journal), and the run replayed it. The harness
therefore cleans its own copy first and records `mediaBytesChanged`, which was
false once the copy was clean. The control asserts the household data, not the
whole image, and never attaches the source image. If the copy has no household
database, `householdUnchanged` is null and the evidence claims only that FCC did
not start.

The guard's own refusal text reaches neither the harness's serial socket nor the
health port, so these controls record the serial tail and the measured health
absence. Because the request is that the appliance explain itself on screen, the
refusal control also reads the kiosk startup page back with `tesseract` after
the health-absence window and fails unless the notice names both the missing
volume and Temporary live mode (`refusalScreen`). A bare Sway background, the
splash still up, or the older generic wording all fail it. The control therefore
runs until the kiosk paints, for up to `--timeout-ms` past the health-absence
window; under TCG that first paint took 9-23 s after the settle window in the
validated runs. The second database control runs the second-boot procedure above
with one character changed in `--expect-db-sha256` and requires exit status 1,
proving the comparison is not skipped.

### Result fields

A successful boot records `ok`, `firmware`, `mode`, `iso {path, bytes, sha256}`,
`harness {path, sha256, commit, dirty}`, `health`, `splash` and `modeEvidence`, plus
`persistence` and `database` for persistent runs. Refusal and recovery runs record
`expectation`, `fccStarted`, `loginPrompt`, `bootEntry`, `refusalSettleMs`,
`healthAbsenceMs`, `householdUnchanged`, `mediaBytesChanged`, `refusalScreen`
and `serialTail` instead of `health` and `persistence`. `refusalScreen` is
`{atMs, evidence, text}` for the persistent refusal control and null for the
recovery control; it records the OCR text that satisfied the check and leaves
`refusal-screen.ppm` as the frame it came from. `bootEntry` is null for BIOS
runs, because the VGA menu does not expose which entry is highlighted; every
UEFI run, including normal boots, fails if the last entry GRUB marked is not the
one requested. `iso` became an object when identity was added; read `iso.path`
for the previous string value. A failed run writes `failure.json` with the same
`iso` and `harness` records and the serial tail.

A second-boot check against an existing household therefore looks like:

```sh
cp fcc-persistence.dat second-boot.dat
node platform/fcc-os/tests/boot-harness.mjs \
  --firmware bios --mode persistent \
  --iso /path/to/FCC-OS-Live-amd64.iso \
  --persistence-image second-boot.dat \
  --output .temp/fcc-os/boot-tests/second-boot \
  --expect-db-sha256 64_HEX_CHARACTERS
```

Every normal run also samples the VGA device every 1.2 s after menu selection
and records `splash` (`sampledFrames`, `artworkFrames`,
`menuReferenceMatchedArtwork`, `menuLikeFrames`, `firstArtworkMs`,
`lastArtworkMs`, `maxGapMs`, `evidence`, `best`). After the entry keys stop the
countdown and before pressing Enter it captures `menu.ppm`, the menu exactly as
it is at handoff; on UEFI it first waits for GRUB's theme artwork to paint,
because GRUB draws the text menu before its background and that text frame is
not what a slow handoff would leave up. A UEFI run **fails** if the theme has
not painted within 3.6 s, because the reference would then be the wrong screen.
`menuReferenceMatchedArtwork` records whether that reference matched the artwork
(true once the UEFI theme is up; the dimmed BIOS menu is recorded as false and
relies on the menu comparison instead). It fails unless at least two screenshots
taken five or more seconds after selection match the committed 8×8 artwork grid
within a mean channel difference of 20 **and** differ from that menu frame on a
16×16 grid by a worst-cell difference of at least 20 and a mean difference of at
least 2. The second check matters because the menu already paints the artwork:
measured worst-cell differences are 49–99 (mean 6–23) for the real splash but 0
for the menu itself, so a slow kernel handoff that leaves GRUB's screen up
cannot pass. The mean also rejects a loading line printed over the menu, which
moves one cell but not the average. A normal run also fails when matched frames
are more than 3.6 s apart (`maxGapMs`), so a splash that vanished and returned
cannot pass. The best frame is written to `splash.ppm`; recovery and refusal
runs record `splash` without requiring it. The evidence proves the artwork is on screen during the
OS boot, not which plymouth instance painted the first frame; the initramfs
does contain plymouthd and the theme.

The harness writes `result.json` on success, `failure.json` plus the serial tail
on failure, `serial.log`, `qemu.out`, and, for persistent runs, `persisted.db`
and the filesystem/dump logs. It never formats a disk or installs a bootloader.

## Boot splash

Both boot menus paint the FCC OS artwork from
`Assets/Family Command Center OS Splash.png`:

- UEFI: GRUB loads `/boot/grub/fcc-menu.pf2`, a 24 px DejaVu Sans Mono so the
  menu is readable at 1080p from across a room (`unicode.pf2` is the fallback;
  without any font gfxterm draws the markers as missing-glyph boxes), then paints
  `/boot/grub/splash.png` at `1920x1080` when the machine offers it.
  `terminal_output gfxterm console` keeps the console terminal listed because the
  boot harness reads the selected entry from serial; dropping it would blind the
  check. The console terminal also echoes the text menu onto the framebuffer,
  which is the duplicate small menu over the artwork in `menu.ppm`; that is
  pre-existing menu behavior, not part of the splash.
- BIOS: ISOLINUX `vesamenu` paints `/isolinux/splash.png`, a 640×480 composite of
  the artwork over a blurred, dimmed copy of itself.

The image also carries plymouth, so the artwork is not limited to the menu:
`live/plymouth/fcc/` is a static script theme. Its `splash.png` is the master
artwork; the script fits it without distortion, letterboxing 4:3 panels in the
artwork's own border colour and refitting if the DRM driver changes mode. The
QEMU runs exercise 1280×800 only; other sizes use the same fit code.
`live/packages.list` installs plymouth, `build-guest.sh` copies the theme,
selects it with `plymouth-set-default-theme fcc` and regenerates the initramfs
before the root is packed, and `remaster.mjs` maps that initramfs as
`/live/initrd.img` (and under its versioned name) for both firmware paths.
Debian's live-tools wrapper normally refuses initramfs updates on a live system;
the builder sets the distribution's `/.live-build` marker for the regeneration
and removes it before packing, so the shipped image keeps the read-only-media
guard. The theme needs only the base plymouth package, not `plymouth-themes`,
because it uses the script plugin and no label or animation module.

The screen is black between GRUB's handoff and plymouth's first frame: the
kernel loads the 139 MB initramfs before plymouth can run. Under the harness's
TCG emulation the first artwork frame arrives 25.7–38.5 s after selection
(about 26–39 s; host load varies), so the artwork covers the systemd boot but
is not continuous with the menu (GRUB clears its menu on boot). Faster hardware
shortens the gap; the harness records it as `firstArtworkMs`. The kernel
command line carries `splash plymouth.ignore-serial-consoles`; without
the second flag plymouth defers to `ttyS0`, which the serial console and the
boot harness use, and the display would stay dark for the whole OS boot. The
serial login prompt is unaffected because plymouth owns only the DRM console.
`fcc-os-kiosk.service` is ordered after `plymouth-quit.service`, so the artwork
stays up through the storage check and the local shell server and leaves the
display just before sway starts.

`live/make-splash.py` owns all derivations (Pillow required):

```sh
python3 platform/fcc-os/live/make-splash.py   # rewrites live/boot and live/plymouth PNGs
grub-mkfont -s 24 -o platform/fcc-os/live/boot/grub-menu.pf2 \
  /usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf
```

The bitmap is DejaVu Sans Mono; `live/boot/FONT-NOTICE.txt` carries its
attribution and licence pointer.

`remaster.mjs` maps the committed files into the ISO, so the image build needs
no image tooling and the committed PNGs are what ships. The generator and
`remaster.mjs` share one layout contract: make-splash dims the top band and
darkens from y=380 for the GRUB menu and the vesamenu hint, while remaster sets
`menu vshift 1` (entries above the artwork) and `menu tabmsgrow 28` (hint in the
darkened band). Change one and re-shoot both menus. The BIOS band fits four
entries; a fifth needs the panel moved.

`make-splash.py` also writes `live/plymouth/fcc/splash.png` and
`live/plymouth/signature.json`, an 8×8 grid of block averages. The boot harness
uses that grid to recognise the artwork in QEMU screenshots without an image
library; it is committed so the harness and the theme cannot drift apart.

## Boot modes and roles

The candidate boot menu contains persistent live, temporary live, installer and
recovery choices. The installer choice starts the prototype disk installer
described under "Disk install (prototype)" above; recovery remains a separate
prototype entry that stops FCC without changing disks. Installed mode belongs
to a system booted from a disk installed by that installer.

- Persistent: requires mounted writable Linux household/settings volumes; never
  silently starts a fresh household when persistence is missing. With no
  `fcc-persistence` volume the guard refuses and the startup screen says so:
  "No fcc-persistence volume was found, so FCC has not started and your saved
  household was not replaced. Reboot and choose `Temporary live mode` at the
  boot menu to run without saving." The appliance cannot reboot itself, so that
  screen waits for the power button. The UEFI menu preselects Persistent live
  mode after eight seconds (`set timeout=8`), so the choice has to be made inside
  that countdown. A mounted volume that is read-only, full or not ext4 gets its
  own message instead, so the screen never suggests Temporary for a recoverable
  storage fault. The notice is drawn by the kiosk startup page, so a browser that
  never paints leaves the screen blank; the refusal itself still holds, but there
  is no second text-console notice yet.
- Temporary: explicitly warns that local changes disappear; remote-household
  changes remain saved on the remote server.
- Recovery: FCC is stopped; no automatic formatting or filesystem repair.
- Roles: `fcc.role=standalone`, `fcc.role=server`, `fcc.role=display` are validated
  kernel parameters. Standalone is the prototype default. Server skips the
  graphical services. Display creates no household DB and uses parent-approved
  FCC TV pairing on the selected remote server.

`prepare.mjs --role ...` can stage a role-specific default. A touchscreen role
picker is Phase 2 work; editing boot options is an engineering test procedure,
not the intended consumer setup flow.

## Persistence image and Ventoy

Create a **new file**, never a device:

```sh
node platform/fcc-os/create-persistence.mjs /path/to/NEW-fcc-persistence.dat 4096
```

This produces a private ext4 image labeled `fcc-persistence`, with selective
`persistence.conf`. Existing files, block devices and invalid sizes are refused.
It does not contain an existing household. Do not put an active SQLite DB directly
on exFAT. The optional outer Ventoy filesystem may contain the ext4 image file.

The `persistence.conf` paths map subdirectories *inside* the image onto the live
system with bind mounts: `/var/lib/fcc` mounts the image's `var/lib/fcc`, and so
on for the other four paths. That is why a stock Ventoy Debian image (`/ union`,
label `persistence`) is not used: a union root puts those paths on the overlay
instead of a dedicated ext4 mount, so the guard does not accept it as household
storage. Use this creator so the label and the paths match the image.

The release layout follows:

```text
FCC-OS-Live/
  FCC-OS-Live-amd64.iso
  persistence/fcc-persistence.dat
  ventoy/ventoy.json.example
  tools/create-persistence.mjs
  tools/live/persistence.conf
  README.md
  SHA256SUMS
```

Copy the folder onto an existing Ventoy data partition, and merge the example's
`persistence` entry into the existing `/ventoy/ventoy.json`. Do not overwrite
other Ventoy settings. Add `"autosel": 1` so Ventoy boots the image without its
persistence prompt; without it Ventoy shows a prompt and waits for a choice. A
`control` entry with
`"VTOY_DEFAULT_IMAGE": "/FCC-OS-Live/FCC-OS-Live-amd64.iso"` highlights the
image in the menu on Ventoy versions that support the key; a `VTOY_MENU_TIMEOUT`
would also boot it without a keypress, but leave that off unless the installed
Ventoy version is known, because an unsupported default image plus a timeout
boots the first image instead.
Ventoy maps the data file as a device-mapper disk, and the persistent entry does
not restrict persistence media, so live-boot finds it by its `fcc-persistence`
label. That attachment is boot-tested in QEMU as a non-removable virtio disk
(`--persistence-bus virtio`); an actual Ventoy boot on hardware is still an open
test, as is native direct USB imaging.

Encrypted image creation and non-destructive expansion need additional reviewed
tools/UI; do not tell households these are already implemented. Do not manually
resize a mounted or only-copy household image. Boot-time encrypted-storage
support and USB SSD removable flags need explicit validation; the persistence
entry itself no longer filters by media type, so removable and non-removable
attachments reach the same guard.

## Source checks

The committed entry point runs every source check below:

```sh
sh platform/fcc-os/tests/check.sh
```

Or run them individually:

```sh
node --test platform/fcc-os/tests/*.test.mjs
python3 -m unittest discover -s platform/fcc-os/tests -p '*_test.py'
bash -n platform/fcc-os/live/*.sh
sh -n platform/fcc-os/bin/browser-session.sh
npm run typecheck
node --import tsx --test --test-concurrency=2 tests/*.test.ts
```

The staging/storage tests use temporary files and loopback servers only. Tests
cover overwrite refusal, secret exclusion, persistent filesystem validation,
schema downgrade refusal/pre-migration snapshots and remote display preferences.

See [Debian Live](https://live-team.pages.debian.net/live-manual/html/live-manual.en.html),
[Ventoy persistence](https://www.ventoy.net/en/plugin_persistence.html),
and the audit's references for the selected foundations.

## Distribution licensing

See [the licensing audit and source-bundle instructions](licensing/README.md) before
distributing an ISO. The December 13 audit prepares notices and matching source
for existing image bytes; it does not rebuild or certify a future image.
