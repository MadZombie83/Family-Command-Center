# FCC OS — Phase 0 audit and Phase 1 plan

December 2, 2026. The audit-time versions were platform prototype
0.1.0-prototype.1 and FCC application/package 0.8.13. The platform and the
application are both versioned 1.0.0 today. Product: **Your household. Your
hardware. Your data.** The live/persistent USB amendment is part of this
architecture from the outset.

## Verified existing application

| Area | Finding and reuse |
| --- | --- |
| Architecture | Existing Fastify/TypeScript server and React/Vite frontend. `dist/server/index.js` and `dist/web` are the runtime payload; no application fork. |
| Runtime | Source requires Node ≥22.5 and `node:sqlite`. The existing amd64 Debian payload includes Node 22.23.5, production dependencies and the actual compiled app. No npm step is needed on appliance first boot. |
| Database | SQLite with WAL, foreign keys and busy timeout. Keep the database, WAL and SHM together on a writable Linux filesystem; retain existing transaction durability. |
| Persistent data | `FCC_DATA_DIR` contains household DB, accounts, sessions, recipes/photos, imported calendars, device grants, secrets and branding stored in SQLite; `config.json`, `https.env`, shared-HTTPS-site configuration, Caddy configuration/certificate state and backups also live here. Overrides `FCC_DB` and `FCC_BACKUP_DIR` must be explicit and must not escape the appliance data volume. |
| Backups | Existing `scripts/backup.mjs` uses SQLite VACUUM INTO, not a live WAL file copy. Admin export/restore and existing backup tools can be reused. Configuration/certificate/browser-profile export needs a coordinated appliance backup format in Phase 4; a DB-only snapshot is not a complete appliance backup. |
| Startup | Existing Linux launchers and supervisor, Windows launcher, .deb/AppImage/Flatpak, macOS, Android and Tizen builds stay intact. New systemd units supervise FCC independently of the graphical session. |
| Onboarding | Existing new-household/admin/timezone setup, login, profiles, QR invitations, connection helpers and parent-approved TV pairing are reused. No developer family, hostname or administrator password is copied into the image. |
| Display | Existing kiosk panels, sleep/dim settings, household appearance and approved animated scenes remain in the packaged web app. The OS session launches this app; it does not recreate its screens. |
| Native dependencies | Node is architecture-specific; SQLite is built into Node. Browser, compositor, graphics, input, Wi-Fi firmware and any Caddy executable are architecture/platform-specific. The amd64 package is not an ARM64 payload. |
| Integrations | Calendar/weather/OAuth/provider services remain optional and internet-dependent. The appliance must boot and support its core local household without them. |
| CI | No existing .github workflow was present. Add image CI only after the VM build and test procedure is stable; do not invent a successful existing pipeline. |

## Foundations evaluated

Choose **Debian 13 (Trixie) Live** for the x86-64 prototype. It provides maintained
live-boot/SquashFS/persistence and BIOS/UEFI hybrid media. An official standard
live ISO is the bootstrap input, not an installer pretending to be live media.
The downloaded 13.8.0 standard image was compared with the checksum served over
official Debian HTTPS. Detached release-signature verification and release
signing must be added before public distribution; a matching downloaded hash
alone is not an independent signed provenance chain.

Raspberry Pi OS Lite 64-bit is the ARM64 candidate because it supplies Pi-specific
firmware/boot support. Share the FCC payload layout, role/data contract, scripts
and units; build a separate Pi image and use an ARM64 Node runtime. Do not boot
the amd64 ISO on Pi or claim Pi/touch/USB compatibility from a virtual machine.

Ubuntu was considered because the development host uses it, but adopting that
host installation as the image would copy unrelated software/data. A maintained
Debian Live input is cleaner. Buildroot/Yocto/custom kernels add maintenance and
are unnecessary for this phase.

References: [Debian stable](https://www.debian.org/releases/),
[Debian Live manual](https://live-team.pages.debian.net/live-manual/html/live-manual.en.html),
[live-boot parameters](https://manpages.debian.org/trixie/live-boot-doc/live-boot.7.en.html),
[Ventoy persistence](https://www.ventoy.net/en/plugin_persistence.html),
[Raspberry Pi OS editions](https://www.raspberrypi.com/documentation/computers/os.html).

## Prototype decisions and dependencies

- Stage files under `platform/fcc-os` and `.temp/fcc-os`; do not install services,
  change a bootloader or partition the development computer.
- Use unprivileged `fcc-server` and `fcc-kiosk` accounts, with stable appliance
  IDs 980/981. Existing-Linux provisioning must refuse collisions rather than
  take over an existing account. No shared account password, sudo live user or
  consumer SSH service is shipped intentionally.
- Dedicated FCC systemd service: automatic crash restart, graceful stop, private
  umask, read-only application tree and a single writable household directory.
- Minimal Sway session + Chromium. Sway is configured without desktop panels,
  terminal shortcuts or default window-manager configuration. Cage is evaluated
  and available, but its missing layer-shell support makes a layered wvkbd
  keyboard problematic; do not promise keyboard support merely by installing it.
  The initial Sway keyboard is explicit/always available; automatic show/hide,
  accessibility languages and touch behavior need follow-up validation.
- Keep Chromium's sandbox/certificate checks. Standalone/server image policy
  restricts browsing to local FCC/startup origins. Display-only's configurable
  remote-origin policy still needs hardening before consumer distribution;
  do not advertise it as a locked authenticated-maintenance appliance yet.
- NetworkManager, Avahi/mDNS, browser graphics libraries, fonts, keyboard,
  Python for boot checks, curl, CA roots and firewall tooling are embedded.
  All package installation is a build-time operation inside a disposable VM.
- Image build tools: QEMU, xorriso, squashfs-tools, e2fsprogs/debugfs and Node.
  This environment lacks live-build/debootstrap and rejects root user namespaces.
  The early prototype remasters an official live image using an isolated guest;
  a pinned live-build configuration is the maintained production direction.
- Volatile bounded system logs and RAM browser caches reduce flash writes.
  Browser cookies/preferences stay persistent; SQLite durability is unchanged.
  Disable system suspend/hibernate so display sleep cannot suspend the server.

## Storage and live boot contract

Read-only OS SquashFS and writable household storage are separate. The custom
`fcc-persistence` ext4 volume uses `live/persistence.conf`, not a whole-root
union overlay for deployed households. Persist `/var/lib/fcc`, `/var/lib/fcc-os`,
NetworkManager connection/state directories and Bluetooth pairing state. Browser
profile and display-server preference are under `/var/lib/fcc-os/kiosk`.
Do not store an active DB on the Ventoy/exFAT outer filesystem; a Linux filesystem
inside the persistence image is required.

The builder's `/ union` volume is a disposable build disk only. It is not the
appliance's persistence format and must not be distributed as household storage.

Persistent boot must fail closed before starting FCC when storage is missing,
read-only, unsupported or too full. Temporary boot is explicit, warns that local
changes disappear, and warns that changes to a remote server still persist there.
Recovery does not automatically repair disks. Installation must remain disabled
until a real reviewed installer can identify targets and obtain destructive-action
confirmation. A boot-menu entry does not mean disk installation is implemented.

The boot guard also reads the existing database migration number before starting
the server, refuses a newer-than-image schema, and takes a consistent SQLite
backup before a forward migration. This is an initial safeguard, not a complete
signed update/rollback or full-appliance backup system.

Use the native live-boot label/encryption mechanisms and a Ventoy persistence
configuration pointing to the same ext4 image. Preserve existing ventoy.json;
ship an example and merge instructions, never overwrite it automatically. The
persistent entry deliberately does not restrict persistence media: Ventoy
exposes the data file as a device-mapper disk and live-boot's removable lists
exclude `/dev/dm-*`. The harness boots that non-removable attachment
(`--persistence-bus virtio`), but a real Ventoy boot still has to be run before
claiming hardware compatibility. USB SSDs with non-removable flags and LUKS
backends require specific validation.

## Missing capabilities / next phases

Phase 1 establishes staging, services, startup/storage guards, browser crash
recovery and the real FCC app in an early live image. It is not production FCC OS.

Phase 2 needs the touchscreen role/network/language/orientation wizard, hidden
Wi-Fi and keyboard integration, capability-gated OS settings, usable authenticated
maintenance exit, a narrow privileged agent and administrator authorization.
Do not expose unrestricted shell commands or add unauthenticated power/reset APIs.
Server-only provisioning should omit graphical packages entirely; early role
testing may use one universal ISO but must not launch or require a display.

Phases 3–4 need physical ARM64/x86 touch/graphics/thermal/power tests, real renderer
performance profiles (15/30/60 FPS are targets, not implemented guarantees), OS
screen-power controls, complete consistent backups, migration, signed updates,
compatibility/pre-update snapshots and tested recovery. A new ISO is not by itself
a database-compatible update/rollback mechanism. No factory reset is enabled.

The early ISO must be checked in VMs for BIOS/UEFI boot, offline core setup,
temporary and persistent modes and persistence-missing failure. Ventoy and direct
USB emulation are additional tests; physical USB, Secure Boot, touchscreens,
power-loss durability and independent-household acceptance stay unchecked until
actually performed. Keep results separate from intended capabilities.

## Proposed structure

`platform/fcc-os/{platform.json,prepare.mjs,bin/,systemd/,live/,tests/,docs/}`
contains only deployment/platform code. Shared FCC frontend, backend, data model,
branding, artwork and existing package scripts remain unchanged. Generated image
roots, downloaded inputs, VM disks, logs and ISO artifacts belong in ignored
working directories, with release manifests/checksums beside final candidates.
