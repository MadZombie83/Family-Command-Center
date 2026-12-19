#!/bin/bash
# FCC OS disk installer.
# Started only from the "Install FCC OS to a disk" boot menu entry
# (fcc.mode=install). It lists the internal disks, asks for a typed
# confirmation, erases the chosen disk and copies the running system onto it
# as a normal installed FCC OS. The USB stick is not touched.
#
# For automated tests only, the kernel command line may carry
# fcc.install.disk=/dev/vdX fcc.install.confirm=ERASE to skip the prompts.
set -uo pipefail

TTY=/dev/tty1
TARGET=/target
LOG=/tmp/fcc-install.log

say() {
  printf '%s\n' "$*" >>"$LOG" 2>/dev/null || true
  printf '%s\n' "$*" >"$TTY" 2>/dev/null || true
  printf 'installer: %s\n' "$*" >/dev/console 2>/dev/null || true
}

cleanup() {
  for d in run sys proc dev; do umount -Rl "$TARGET/$d" 2>/dev/null || true; done
  sync
  if mountpoint -q "$TARGET/boot/efi" 2>/dev/null; then umount -l "$TARGET/boot/efi" 2>/dev/null || true; fi
  if mountpoint -q "$TARGET" 2>/dev/null; then umount -l "$TARGET" 2>/dev/null || true; fi
}

fail() {
  say "Install failed: $*"
  say "Last log lines:"
  tail -n 5 "$LOG" 2>/dev/null | while IFS= read -r line; do say "  $line"; done
  say "The installer stopped. Restart the computer to try again."
  sync
  exit 1
}

cmdline=$(cat /proc/cmdline)
case " $cmdline " in
  *" fcc.mode=install "*) ;;
  *) echo 'fcc-os-installer: not an installer boot' >&2; exit 1 ;;
esac

part() {
  case "$1" in
    *[0-9]) printf '%sp%s' "$1" "$2" ;;
    *) printf '%s%s' "$1" "$2" ;;
  esac
}

say "FCC OS installer"

# Never offer the disk this live system booted from, the boot medium, or a
# disk with an ISO 9660 filesystem on it.
medium=""
for d in /run/live/medium /lib/live/mount/medium; do
  if [ -f "$d/live/filesystem.squashfs" ]; then medium=$d; break; fi
done
live_disk=""
if [ -n "$medium" ]; then
  src=$(findmnt -rn -o SOURCE --target "$medium" 2>/dev/null | head -n 1)
  if [ -n "$src" ]; then
    src=$(readlink -f "$src")
    live_disk=$(lsblk -dn -o PKNAME "$src" 2>/dev/null | head -n 1)
  fi
fi

disks=()
while read -r name type size; do
  [ "$type" = disk ] || continue
  [ "$name" = "$live_disk" ] && continue
  [ "$size" -ge $((12 * 1024 * 1024 * 1024)) ] || continue
  # Internal disks only: skip removable media, USB disks and read-only disks.
  [ "$(cat "/sys/block/$name/removable" 2>/dev/null)" = 1 ] && continue
  [ "$(cat "/sys/block/$name/ro" 2>/dev/null)" = 1 ] && continue
  [ "$(lsblk -dn -o TRAN "/dev/$name" 2>/dev/null | tr -d ' ')" = usb ] && continue
  if lsblk -nr -o FSTYPE,LABEL "/dev/$name" | grep -qi 'iso9660'; then continue; fi
  disks+=("$name")
done < <(lsblk -bdn -o NAME,TYPE,SIZE)

ask_disk=""
ask_confirm=""
for arg in $cmdline; do
  case "$arg" in
    fcc.install.disk=*) ask_disk=${arg#*=} ;;
    fcc.install.confirm=*) ask_confirm=${arg#*=} ;;
  esac
done

DISK=""
if [ -n "$ask_disk" ] && [ "$ask_confirm" = ERASE ]; then
  for d in "${disks[@]}"; do
    if [ "/dev/$d" = "$ask_disk" ]; then DISK=/dev/$d; fi
  done
  [ -n "$DISK" ] || fail "$ask_disk is not an internal disk this computer can install to."
  say "Unattended install to $DISK (fcc.install.disk)."
else
  [ "${#disks[@]}" -gt 0 ] || fail "No internal disk of at least 12 GB was found."
  while [ -z "$DISK" ]; do
    say ""
    say "Choose the disk to erase and install FCC OS on:"
    index=0
    for d in "${disks[@]}"; do
      index=$((index + 1))
      say "  $index) /dev/$d  $(lsblk -dn -o SIZE "/dev/$d" | tr -d ' ')  $(lsblk -dn -o MODEL "/dev/$d" | tr -s ' ')"
    done
    say ""
    printf 'Disk number (1-%s), or q to quit: ' "$index" >"$TTY" 2>/dev/null
    if ! read -r choice <"$TTY"; then fail "Could not read from the screen keyboard."; fi
    case "$choice" in
      q|Q|quit) say "Install cancelled. Nothing was erased."; sync; exit 0 ;;
      ''|*[!0-9]*) say "Enter a number."; continue ;;
    esac
    if [ "$choice" -lt 1 ] || [ "$choice" -gt "$index" ]; then say "Enter a number from 1 to $index."; continue; fi
    DISK=/dev/${disks[$((choice - 1))]}
  done
  say ""
  say "WARNING: all data on $DISK will be erased."
  say "FCC OS will be installed on $DISK. The USB stick is not changed."
  printf 'Type ERASE to continue: ' >"$TTY" 2>/dev/null
  if ! read -r answer <"$TTY"; then fail "Could not read from the screen keyboard."; fi
  if [ "$answer" != ERASE ]; then say "Install cancelled. Nothing was erased."; sync; exit 0; fi
fi

trap cleanup EXIT

say ""
say "Installing FCC OS on $DISK. Do not switch off the computer."

while read -r child; do
  [ -n "$child" ] && umount -R "$child" 2>/dev/null || true
done < <(lsblk -nrno PATH "$DISK" | tail -n +2)

wipefs -aq "$DISK" >/dev/null 2>&1 || fail "Could not clear $DISK."
# The OS partition has a fixed size; household data gets its own partition with
# the rest of the disk, so it can grow into free space later (for example after
# the system is copied to a bigger disk).
disk_mib=$(( $(lsblk -bdn -o SIZE "$DISK") / 1048576 ))
root_mib=$((disk_mib / 2))
if [ "$root_mib" -lt 8192 ]; then root_mib=8192; fi
if [ "$root_mib" -gt 24576 ]; then root_mib=24576; fi
if [ "$((disk_mib - 514 - root_mib))" -lt 4096 ]; then root_mib=$((disk_mib - 514 - 4096)); fi
if [ "$root_mib" -lt 6144 ]; then fail "The disk is too small for an FCC OS install."; fi
root_sectors=$((root_mib * 2048))
if ! sfdisk --quiet --wipe always "$DISK" >/dev/null 2>>"$LOG" <<PART
label: gpt
start=2048, size=2048, type=21686148-6449-6E6F-744E-656564454649, name="bios-boot"
size=1048576, type=C12A7328-F81F-11D2-BA4B-00A0C93EC93B, name="EFI"
size=$root_sectors, type=0FC63DAF-8483-4772-8E79-3D69D8477DE4, name="FCC OS"
type=0FC63DAF-8483-4772-8E79-3D69D8477DE4, name="FCC data"
PART
then fail "Could not partition $DISK."; fi
udevadm settle
efi_part=$(part "$DISK" 2)
root_part=$(part "$DISK" 3)
data_part=$(part "$DISK" 4)
for _ in $(seq 1 30); do
  if [ -b "$efi_part" ] && [ -b "$root_part" ] && [ -b "$data_part" ]; then break; fi
  sleep 0.5
done
[ -b "$efi_part" ] && [ -b "$root_part" ] && [ -b "$data_part" ] || fail "The new partitions did not appear."

say "Formatting the new partitions..."
mkfs.vfat -F 32 -n FCCESP "$efi_part" >>"$LOG" 2>&1 || fail "Could not format the boot partition."
mkfs.ext4 -q -F -L fcc-root "$root_part" >>"$LOG" 2>&1 || fail "Could not format the system partition."
mkfs.ext4 -q -F -L fcc-data "$data_part" >>"$LOG" 2>&1 || fail "Could not format the data partition."

mkdir -p "$TARGET"
mount "$root_part" "$TARGET" >>"$LOG" 2>&1 || fail "Could not mount the new system partition."
mkdir -p "$TARGET/boot/efi"
mount "$efi_part" "$TARGET/boot/efi" >>"$LOG" 2>&1 || fail "Could not mount the new boot partition."

[ -n "$medium" ] || medium=/run/live/medium
squashes=()
if [ -f "$medium/live/filesystem.module" ]; then
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    if [ -f "$medium/live/$name" ]; then squashes+=("$medium/live/$name"); fi
  done <"$medium/live/filesystem.module"
fi
if [ "${#squashes[@]}" -eq 0 ]; then
  for f in "$medium/live/filesystem.squashfs" "$medium/live/fcc-platform.squashfs"; do
    if [ -f "$f" ]; then squashes+=("$f"); fi
  done
fi
[ "${#squashes[@]}" -gt 0 ] || fail "The system files could not be found on the boot medium."
for s in "${squashes[@]}"; do
  say "Copying $(basename "$s") to the disk..."
  unsquashfs -f -no-progress -d "$TARGET" "$s" >/dev/null 2>>"$LOG" || fail "Could not copy $(basename "$s") to the disk."
done

root_uuid=$(blkid -s UUID -o value "$root_part")
efi_uuid=$(blkid -s UUID -o value "$efi_part")
data_uuid=$(blkid -s UUID -o value "$data_part")
if [ -z "$root_uuid" ] || [ -z "$efi_uuid" ] || [ -z "$data_uuid" ]; then fail "Could not read the new filesystem ids."; fi
cat >"$TARGET/etc/fstab" <<EOF
UUID=$root_uuid / ext4 errors=remount-ro 0 1
UUID=$efi_uuid /boot/efi vfat umask=0077 0 2
UUID=$data_uuid /var/lib/fcc ext4 defaults 0 2
EOF
cat >"$TARGET/etc/default/grub" <<'EOF'
GRUB_DEFAULT=0
GRUB_TIMEOUT=3
GRUB_DISTRIBUTOR="FCC OS"
GRUB_CMDLINE_LINUX_DEFAULT="quiet splash plymouth.ignore-serial-consoles"
GRUB_CMDLINE_LINUX=""
EOF

for d in dev proc sys run; do
  mount --rbind "/$d" "$TARGET/$d" >>"$LOG" 2>&1 || fail "Could not prepare /$d for the installed system."
  # A recursive bind of a shared mount (for example /sys/fs/cgroup) would let
  # an unmount under /target unmount the live system's own mount.
  mount --make-rslave "$TARGET/$d" >>"$LOG" 2>&1 || fail "Could not isolate /$d for the installed system."
done

say "Building the startup image for the installed system..."
touch "$TARGET/.live-build"
if ! chroot "$TARGET" /bin/sh -c 'DEBIAN_FRONTEND=noninteractive update-initramfs -c -k all' >>"$LOG" 2>&1; then
  rm -f "$TARGET/.live-build"
  fail "Could not build the startup image."
fi
rm -f "$TARGET/.live-build"

say "Installing the boot loaders..."
bios_ok=0
uefi_ok=0
if chroot "$TARGET" grub-install --target=i386-pc --boot-directory=/boot "$DISK" >>"$LOG" 2>&1; then bios_ok=1
else say "The legacy BIOS boot loader was not installed."; fi
if chroot "$TARGET" grub-install --target=x86_64-efi --efi-directory=/boot/efi --boot-directory=/boot --no-nvram --removable >>"$LOG" 2>&1; then uefi_ok=1
else say "The UEFI fallback boot loader was not installed."; fi
if [ -d /sys/firmware/efi ]; then
  if chroot "$TARGET" grub-install --target=x86_64-efi --efi-directory=/boot/efi --boot-directory=/boot >>"$LOG" 2>&1; then uefi_ok=1
  else say "The firmware boot entry was not registered; the fallback boot file is used instead."; fi
fi
if [ "$bios_ok" != 1 ] && [ "$uefi_ok" != 1 ]; then fail "No boot loader could be installed."; fi
if ! chroot "$TARGET" update-grub >>"$LOG" 2>&1; then fail "Could not write the boot menu."; fi

cp "$LOG" "$TARGET/var/log/fcc-install.log" 2>/dev/null || true
cleanup
trap - EXIT
sync
say ""
say "FCC_OS_INSTALL_COMPLETE"
say "FCC OS is installed on $DISK. Remove the USB stick, then let the computer start from its disk."
sleep 8
systemctl reboot --no-block
