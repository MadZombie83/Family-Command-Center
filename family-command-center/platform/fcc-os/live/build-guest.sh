#!/bin/bash
# Only booted inside the isolated image-building VM. No host disks are attached.
set -euo pipefail
exec > >(tee -a /var/log/fcc-os-build.log /dev/ttyS0) 2>&1
trap 'echo "FCC_OS_BUILD_FAILED line=$LINENO"; sync' ERR
grep -qw 'fcc.build=1' /proc/cmdline || { echo 'Not an FCC OS builder boot'; exit 1; }
test -b /dev/disk/by-label/fcc-build || { echo 'Missing dedicated build disk'; exit 1; }
export DEBIAN_FRONTEND=noninteractive
printf 'nameserver 10.0.2.3\n' >/etc/resolv.conf
systemctl start systemd-networkd
for attempt in $(seq 1 60); do
  if ip route show default | grep -q default; then break; fi
  sleep 1
done
cat >/etc/apt/sources.list <<'SOURCES'
deb https://deb.debian.org/debian trixie main non-free-firmware
deb https://security.debian.org/debian-security trixie-security main non-free-firmware
deb https://deb.debian.org/debian trixie-updates main non-free-firmware
SOURCES
# Do not start package services while preparing the offline image.
printf '#!/bin/sh\nexit 101\n' >/usr/sbin/policy-rc.d
chmod 755 /usr/sbin/policy-rc.d
apt-get update
apt-get install -y --no-install-recommends $(grep -v '^#' /usr/lib/fcc-os/packages.list | tr '\n' ' ')
# Plymouth keeps the FCC OS artwork on screen while the kernel, initramfs and
# systemd come up, until the appliance session starts. The theme is static, so
# the script plugin is the only module it needs. Regenerate the initramfs before the root is packed and
# export it: remaster.mjs maps it as /live/initrd.img for both firmwares.
install -d /usr/share/plymouth/themes/fcc
cp -a /usr/lib/fcc-os/plymouth/fcc/. /usr/share/plymouth/themes/fcc/
plymouth-set-default-theme fcc
# Debian's live-tools wrapper refuses to rebuild the initramfs because the boot
# media is a read-only ISO. /.live-build is the distribution's marker for a root
# being assembled by a builder; set it for the regeneration and remove it before
# packing so the shipped live system keeps the read-only-media guard.
touch /.live-build
update-initramfs -u -k "$(uname -r)"
rm -f /.live-build
lsinitramfs "/boot/initrd.img-$(uname -r)" | grep -q '^usr/share/plymouth/themes/fcc/fcc.script$' \
  || { echo 'The initramfs is missing the FCC OS Plymouth theme.'; exit 1; }
lsinitramfs "/boot/initrd.img-$(uname -r)" | grep -q '^usr/sbin/plymouthd$' \
  || { echo 'The initramfs is missing plymouthd.'; exit 1; }
systemd-sysusers
systemd-tmpfiles --create
systemctl enable NetworkManager avahi-daemon nftables
# polkitd authorizes the fcc-server account to run systemctl poweroff. Its unit
# is normally D-Bus activated, but enable it when the package provides an alias
# so a rule can never sit behind a daemon that nothing starts.
systemctl enable polkit 2>/dev/null || true
systemctl disable systemd-networkd 2>/dev/null || true
# Never ship a passwordless Debian live account, sudo grant, or installed SSH.
rm -f /etc/sudoers.d/live /etc/sudoers.d/live-config /etc/systemd/system/fcc-os-build.service
rm -f /etc/systemd/system/multi-user.target.wants/fcc-os-build.service
rm -f /etc/systemd/system/multi-user.target.wants/systemd-networkd.service
rm -f /etc/systemd/network/20-fcc-builder.network
rm -f /usr/sbin/policy-rc.d
passwd -l root
apt-get clean
output=$(findmnt -rn -S /dev/disk/by-label/fcc-build -o TARGET | head -n 1)
if [ -z "$output" ]; then
  output=$(findmnt -rn -S "$(readlink -f /dev/disk/by-label/fcc-build)" -o TARGET | head -n 1)
fi
test -n "$output"
mkdir -p "$output/artifacts"
dpkg-query -W -f='${Package}\t${Version}\n' >"$output/artifacts/packages.tsv"
cp "/boot/initrd.img-$(uname -r)" "$output/artifacts/initrd.img-$(uname -r)"
cp /var/log/fcc-os-build.log "$output/artifacts/build.log"
# Root is a union of the official base and our changes. Volatile mounts,
# credentials created while building, and the build filesystem are excluded.
rm -f /etc/machine-id /var/lib/dbus/machine-id
touch /etc/machine-id
rm -f /etc/ssh/ssh_host_*
# Keep every volatile mount point present but empty in the image. Hidden X11
# socket directories are not matched by the tmp/* exclusion below.
find /tmp -mindepth 1 -maxdepth 1 -name '.*' -exec rm -rf -- {} +
test -z "$(find /tmp -mindepth 1 -maxdepth 1 -name '.*' -print -quit)"
mksquashfs / "$output/artifacts/filesystem.squashfs" -comp zstd -Xcompression-level 8 -processors 2 \
  -noappend -wildcards -e 'proc/*' 'sys/*' 'dev/*' 'run/*' 'tmp/*' 'tmp/.*' 'mnt/*' 'media/*' \
  'var/cache/apt/*' 'var/log/*' 'root/.bash_history' 'usr/lib/fcc-os/build-guest.sh' 'usr/lib/fcc-os/plymouth'
sync
echo 'FCC_OS_BUILD_COMPLETE'
systemctl poweroff
