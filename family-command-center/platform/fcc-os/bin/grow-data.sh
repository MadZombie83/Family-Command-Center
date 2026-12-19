#!/bin/sh
# Grow the installed household data partition into free space at the end of its
# disk, then grow the ext4 filesystem online while /var/lib/fcc is mounted.
# Started by fcc-os-grow.service, which polkit lets only the household server
# start. It refuses to work on the live USB session.
set -eu

RESULT=/run/fcc-os/storage-grow.json
LOG=/var/lib/fcc-os/log/grow.log

say() {
  printf '%s grow: %s\n' "$(date -Is)" "$*" >>"$LOG" 2>/dev/null || true
}

# finish ok|false message  — write the result file the server reads back.
finish() {
  mkdir -p /run/fcc-os 2>/dev/null || true
  escaped=$(printf '%s' "$2" | sed 's/\\/\\\\/g; s/"/\\"/g')
  printf '{"ok":%s,"message":"%s"}\n' "$1" "$escaped" >"$RESULT.tmp"
  mv -f "$RESULT.tmp" "$RESULT"
  chmod 644 "$RESULT" 2>/dev/null || true
  sync
  say "$2"
}

fail() {
  finish false "$1"
  exit 1
}

mkdir -p /var/lib/fcc-os/log 2>/dev/null || true

if grep -qw 'boot=live' /proc/cmdline; then
  fail 'Storage growth works only on an installed FCC OS. The live USB session uses its persistence file.'
fi

source=$(findmnt -no SOURCE --target /var/lib/fcc 2>/dev/null | head -n 1) || true
[ -n "$source" ] || fail 'Household storage is not mounted.'
case "$source" in
  /dev/*) ;;
  *) fail 'Household storage is not on a local disk partition.' ;;
esac
source=$(readlink -f "$source")
name=${source#/dev/}
[ -f "/sys/class/block/$name/partition" ] || fail 'Household storage is not a disk partition.'
fstype=$(findmnt -no FSTYPE --target /var/lib/fcc 2>/dev/null | head -n 1) || true
[ "$fstype" = ext4 ] || fail 'Household storage must be an ext4 partition to grow it.'
disk=$(lsblk -dn -o PKNAME "$source" | head -n 1) || true
[ -n "$disk" ] || fail 'The disk of the household storage partition was not found.'
last=$(lsblk -nrno NAME "/dev/$disk" 2>/dev/null | tail -n 1) || true
[ "$last" = "$name" ] || fail 'The household storage partition is not the last partition on its disk, so growing it could overlap another partition.'
partnum=$(cat "/sys/class/block/$name/partition")
start=$(cat "/sys/class/block/$name/start")
psecs=$(cat "/sys/class/block/$name/size")
dsecs=$(cat "/sys/block/$disk/size")
# The last 1 MiB (2048 sectors) of the disk holds the backup partition table.
newsecs=$((dsecs - start - 2048))
if [ "$newsecs" -le "$((psecs + 2048))" ]; then
  fail 'There is no free disk space after the household storage partition to grow into.'
fi

say "growing $source on /dev/$disk partition $partnum from $psecs to $newsecs sectors"
if ! printf ', %s\n' "$newsecs" | sfdisk -q --no-reread --force -N "$partnum" "/dev/$disk" >>"$LOG" 2>&1; then
  fail 'The partition table could not be changed.'
fi
# Tell the kernel about the new partition end without rebooting.
if ! partx -u "/dev/$disk" >>"$LOG" 2>&1; then
  if ! partprobe "/dev/$disk" >>"$LOG" 2>&1; then
    fail 'The partition table changed, but the kernel could not re-read it. Reboot the computer, then try Grow storage again.'
  fi
fi
active=$(blockdev --getsz "$source" 2>/dev/null || echo "$psecs")
if [ "$active" -lt "$newsecs" ]; then
  fail 'The partition table changed, but the kernel did not pick up the new size. Reboot the computer, then try Grow storage again.'
fi
if ! resize2fs "$source" >>"$LOG" 2>&1; then
  fail 'The partition grew, but its filesystem could not be grown.'
fi
sync
sectors=$(blockdev --getsz "$source" 2>/dev/null || echo "$psecs")
gib=$((sectors / 2097152))
if [ "$gib" -lt 1 ]; then gib=1; fi
finish true "Household storage grew to about ${gib} GB."
