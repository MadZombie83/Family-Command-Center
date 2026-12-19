# FCC OS distribution licensing

FCC's proprietary source-available license applies to FCC-original software,
not to the Debian system, firmware, fonts or bundled third-party runtimes.
Selling an FCC OS image does not remove recipients' rights in those components.

The December 13, 2026 audit inspected the prior ISO bytes without mounting,
installing, booting or rebuilding that image. See AUDIT-2026-12-13.md. The
December 14, 2026 audit covers the rebuilt image
`22ef558c5e44f554f58b46f3ff2ad3ce243310ae318bbf019cacfd84b5854101` and is the
current audit. See AUDIT-2026-12-14.md. The rebuilt image contains the
previously missing FCC, Node and boot-font notices at both notice locations. It
passed a UEFI temporary boot and the no-storage refusal control; it was not
booted with a real household database. The earlier `5df0619b…` image is kept
only as the audit basis for the final build.

## Prepared materials

The current compliance directory is
`compliance/fcc-os/22ef558c5e44f554f58b46f3ff2ad3ce243310ae318bbf019cacfd84b5854101/`.
It contains the notices and matching sources for the final ISO, verified against
signature-checked Debian indexes. The earlier `5df0619b…` folder is kept as the
first-build basis, and `compliance/fcc-os/b0fa3250409ec309/` is preserved and
still records the original ISO. Both are intentionally excluded from Git because they contain several
gigabytes of matching third-party source archives. Preserve them independently of
build caches. Neither is an installer. Their READMEs describe the collected
notices, source archives, signatures, checksums and remaining release checks.
Public project source should contain the small audit inventories and collection
scripts; the current inventory is `inventory-2026-12-14/`, and the earlier
inventory is kept for comparison. Publish the large source material alongside a
future ISO, not as private Git development history or an unrelated
current-version source link.

## Repeating the audit

Use a new empty directory for each ISO hash. Never use a block device or mount a
household persistence drive. With `xorriso -osirrox on -indev IMAGE.iso -extract`,
extract `/live`, `/boot/grub`, `/firmware`, `/pool`, `/pool-udeb` and `/.disk` to
that directory. Preserve the complete ISO SHA-256 first.

With `unsquashfs`, extract `/usr/share/doc`, `/usr/share/common-licenses`,
`/var/lib/dpkg/status`, `/var/lib/dpkg/info`, `/etc/apt`, `/var/lib/apt/lists` and
`/usr/share/keyrings` from `filesystem.squashfs`; extract the separate FCC
platform squashfs to a different root. These are read-only inputs to:

```sh
python3 scripts/audit-fcc-os-licenses.py \
  --base-root AUDIT/base --overlay-root AUDIT/overlay \
  --iso-root AUDIT/iso --output AUDIT/results
python3 scripts/plan-fcc-os-debian-sources.py \
  AUDIT/results/corresponding-source-required.tsv \
  AUDIT/base/usr/share/keyrings/debian-archive-keyring.gpg AUDIT/indexes
python3 scripts/collect-fcc-os-debian-sources.py \
  AUDIT/indexes/source-download-plan.json AUDIT/debian-sources
```

The source planner verifies Debian InRelease signatures using the supplied
keyring, then checks the Sources index SHA-256 before resolving exact source
versions. The collector checks every source archive's signed-index size and
SHA-256. Review any unresolved/failed records; do not substitute a newer version.
The manifest conservatively collects complete sources for all represented Debian
source packages, including permissively licensed ones, rather than guessing
obligations from a package's name.

`collect-fcc-os-go-licenses.py BUILD-INFO.txt DIRECTORY` separately retrieves Go
module sources and full notices and checks the module h1 checksums embedded in
the audited Caddy binary. No downloaded source is installed or executed.

## Automatic inclusion in the next build

`prepare.mjs` now stages the validated notices at
`/usr/share/doc/fcc-os/licensing/`, installs the matching full Node license into
FCC's docs, and includes current FCC/artwork notices. `build-live.sh` passes
that same directory to `remaster.mjs`, which verifies its file checksums and maps
it to `/FCC-OS-LICENSES/` at the ISO root. Direct remaster calls must also supply
the staged-license directory as their final argument; omission is an error.

The default input is the current compliance folder above. On another build host,
restore that complete folder or set `FCC_OS_LICENSE_BUNDLE` to its absolute path.
The source repository intentionally does not contain the 4.2 GB archive set.
No download or rebuild is performed automatically by the notice helper.

Before guest/package building, the helper checks every notice and
corresponding-source checksum. Merely retaining a source filename is not enough;
corrupt archived contents stop staging. It streams source hashing to avoid
loading multi-gigabyte archives into memory. Node, Caddy and the
payload dependency lockfile must match the audited hashes in
`inventory/payload-lock.json`. A mismatch stops the build and requires refreshing
the licensing audit; it never substitutes an unrelated runtime license. Changing
Debian packages in the build still requires a final-image audit and source update.

The ISO includes notice text, inventories, source checksum references and an
explicit source-access explanation, **not** the large source archives. Preserve
and provide those separately with the eventual distribution. Staging baseline
notices is not a claim that a newly built image has passed its final audit.

Source-only checks (no ISO, persistence image or package creation):

```sh
node --test platform/fcc-os/tests/licensing.test.mjs
node --test --test-name-pattern='staging refuses' platform/fcc-os/tests/platform.test.mjs
```

## Before a future binary distribution

1. Re-run against the exact final ISO. Its hash will change after notices or any
   other contents change; this audit cannot certify those future bytes.
2. The build automatically includes the prepared FCC/artwork, Node, Go, Caddy,
   dependency and font notices. Verify their presence in the final image. Keep Debian `/usr/share/doc/*/copyright`, common licenses,
   firmware license files and per-package notices intact.
3. Retain exact build recipes, patches/configuration changes and corresponding
   source, including bootloader/kernel/initramfs components and LGPL obligations.
   Check boot-media binaries against their exact upstream build/version; installed
   package metadata alone does not prove the boot images' source correspondence.
4. Keep non-free firmware unmodified where required, reproduce all vendor terms,
   and respect hardware-use, patent, reverse-engineering and endorsement clauses.
   Preserve recipients' separate GPL/LGPL rights in other components.
5. Provide matching source access with the ISO download and with USB deliveries.
   Verify the download URLs and retain the archives. Do not ship a written offer
   unless the distributor has adopted and can fulfill its actual obligations.
6. If selling preinstalled hardware, review any applicable GPLv3 installation-
   information requirement and avoid locks that defeat recipient rights.
7. Check branding, privacy/service terms and consumer obligations for the actual
   distributor; the software license is not a complete commercial product policy.

References: https://www.debian.org/CD/vendors/legal and
https://www.debian.org/doc/manuals/debian-faq/redistributing.en.html .

## Production-readiness review — December 14, 2026

See [the independent review](PRODUCTION-REVIEW-2026-12-14.md). The candidate's
licensing/boot audit is retained as historical evidence. Later source fixes do
not change that existing ISO or make it a production release. In-image version
labels now come from the actual staged FCC payload, separately from the prior
audit's version and image hash.
