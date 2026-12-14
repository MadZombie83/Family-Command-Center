#!/bin/bash
# File-only, rootless-host prototype builder. Package installation is inside QEMU.
set -euo pipefail
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
platform=$(dirname "$here")
if [ "$#" -lt 3 ]; then
  echo 'Usage: build-live.sh OFFICIAL_BASE_ISO FCC_PAYLOAD_DIR NEW_WORK_DIR [VM_MEMORY_MIB]' >&2
  exit 2
fi
base=$(realpath "$1")
payload=$(realpath "$2")
work=$(realpath -m "$3")
memory=${4:-1024}
[[ "$memory" =~ ^[0-9]+$ ]] && ((memory>=1024 && memory<=8192)) || { echo 'Choose 1024–8192 MiB.' >&2; exit 2; }
# TCG is the portable default; FCC_BUILD_ACCEL=kvm is the same build on a host
# that offers /dev/kvm, which mainly shortens package installation.
accel=${FCC_BUILD_ACCEL:-tcg}
case "$accel" in tcg|kvm) ;; *) echo 'FCC_BUILD_ACCEL must be tcg or kvm.' >&2; exit 2;; esac
case "$work" in /|/dev/*|/proc/*|/sys/*|*,*|*$'\n'*) echo 'Choose a new regular work directory.' >&2; exit 2;; esac
[ ! -e "$work" ] || { echo 'Refusing to overwrite an existing work directory.' >&2; exit 2; }
for tool in node qemu-system-x86_64 xorriso mksquashfs unsquashfs mkfs.ext4 debugfs sha256sum lsinitramfs; do command -v "$tool" >/dev/null; done
expected=fc9822eea307a45ad3ff0ab4649c977658710c681cadbf2ae5efef4347c67394
actual=$(sha256sum "$base" | cut -d ' ' -f1)
[ "$actual" = "$expected" ] || { echo 'Base ISO differs from the reviewed Debian Live 13.8.0 amd64 standard image.' >&2; exit 1; }
mkdir -p "$work"
node "$platform/prepare.mjs" --root "$work/platform" --payload "$payload"
cp -a "$work/platform" "$work/builder"
node "$here/builder-overlay.mjs" "$work/builder"
xorriso -osirrox on -indev "$base" -extract /live "$work/base-live" >"$work/extract.log" 2>&1
mkdir -p "$work/seed/artifacts"
printf '/ union\n' >"$work/seed/persistence.conf"
truncate -s 16G "$work/builder.raw"
mkfs.ext4 -q -F -L fcc-build -d "$work/seed" "$work/builder.raw"
mksquashfs "$work/builder" "$work/fcc-builder.squashfs" -noappend -all-root -comp zstd -processors 2 >"$work/squashfs.log"
mksquashfs "$work/platform" "$work/fcc-platform.squashfs" -noappend -all-root -comp zstd -processors 2 >"$work/platform-squashfs.log"
printf 'filesystem.squashfs\nfcc-builder.squashfs\n' >"$work/filesystem.module"
xorriso -indev "$base" -outdev "$work/builder.iso" -boot_image any replay \
  -map "$work/fcc-builder.squashfs" /live/fcc-builder.squashfs \
  -map "$work/filesystem.module" /live/filesystem.module -commit >"$work/builder-iso.log" 2>&1
echo "Building inside QEMU. Progress log: $work/serial.log"
timeout 2700 qemu-system-x86_64 -machine "q35,accel=$accel" -cpu max -smp 2 -m "$memory" \
  -kernel "$work/base-live/vmlinuz" -initrd "$work/base-live/initrd.img" \
  -append 'boot=live noeject persistence persistence-label=fcc-build persistence-storage=filesystem fcc.build=1 console=ttyS0,115200n8 systemd.log_level=warning' \
  -drive "file=$work/builder.iso,media=cdrom,readonly=on" \
  -drive "file=$work/builder.raw,format=raw,if=virtio" \
  -netdev user,id=network -device virtio-net-pci,netdev=network \
  -display none -serial "file:$work/serial.log" -monitor none -no-reboot
grep -q FCC_OS_BUILD_COMPLETE "$work/serial.log" || { echo 'The image build did not complete. Inspect serial.log.' >&2; exit 1; }
(cd "$work" && debugfs -R 'dump /artifacts/filesystem.squashfs ./filesystem.squashfs' builder.raw)
kernel=$(find "$work/base-live" -maxdepth 1 -name 'vmlinuz-*' -printf '%f\n' | head -n 1)
[ -n "$kernel" ] || { echo 'The base ISO did not contain a versioned kernel.' >&2; exit 1; }
kver=${kernel#vmlinuz-}
(cd "$work" && debugfs -R 'dump /artifacts/packages.tsv ./packages.tsv' builder.raw)
(cd "$work" && debugfs -R "dump /artifacts/initrd.img-$kver ./initrd.img-$kver" builder.raw)
[ -s "$work/filesystem.squashfs" ] && [ -s "$work/packages.tsv" ] && [ -s "$work/initrd.img-$kver" ] \
  || { echo 'Could not extract the guest squashfs, package manifest and regenerated initramfs.' >&2; exit 1; }
# The guest already checks this; repeat it here so a base kernel mismatch can
# never ship an initramfs without the splash.
lsinitramfs "$work/initrd.img-$kver" | grep -q 'usr/share/plymouth/themes/fcc/fcc.script' \
  || { echo 'The regenerated initramfs is missing the FCC OS Plymouth theme.' >&2; exit 1; }
node "$here/remaster.mjs" "$base" "$work/filesystem.squashfs" "$work/FCC-OS-Live-amd64.iso" "$work/initrd.img-$kver" "$work/packages.tsv" "$work/fcc-platform.squashfs" "$work/platform/usr/share/doc/fcc-os/licensing"
# The remaster keeps the Debian isohybrid boot record, so the same bytes boot
# from a USB stick or a disk image. Ship them under both names: .iso for burners
# and virtual machines, .img for dd/Etcher and other image writers.
cp "$work/FCC-OS-Live-amd64.iso" "$work/FCC-OS-PC-amd64.img"
unsquashfs -l "$work/filesystem.squashfs" >"$work/root-listing.txt"
for dir in dev proc sys run tmp mnt media; do
  grep -qx "squashfs-root/$dir" "$work/root-listing.txt" || { echo "The packed image lost /$dir." >&2; exit 1; }
  ! grep -q "^squashfs-root/$dir/" "$work/root-listing.txt" || { echo "The packed image has contents under /$dir." >&2; exit 1; }
done
(cd "$work" && sha256sum FCC-OS-Live-amd64.iso FCC-OS-PC-amd64.img filesystem.squashfs fcc-platform.squashfs packages.tsv >SHA256SUMS)
echo "Prototype candidate: $work/FCC-OS-Live-amd64.iso and $work/FCC-OS-PC-amd64.img (boot validation still required)"
