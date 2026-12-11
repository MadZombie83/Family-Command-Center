#!/usr/bin/env node
/**
 * Builds a flashable Raspberry Pi SD-card image with Family Command Center on it:
 *
 *   npm run raspberry-pi:image
 *   npm run raspberry-pi:image -- --base .temp/pi/raspios-lite-arm64.img
 *
 * Output:
 *   release/<version>/family-command-center-<version>-raspberry-pi-arm64.img
 *
 * The base is the official 64-bit Raspberry Pi OS Lite image. The arm64
 * Raspberry Pi archive from `npm run raspberry-pi:build` (bundled Node.js 22,
 * arm64 Caddy, production dependencies) is copied into /opt/fcc-payload on the
 * root filesystem, with `fcc-install` added to /usr/local/sbin. Nothing in the
 * image runs as root by itself: after the first boot the owner creates their
 * account and runs `fcc-install`, which starts the normal per-user service.
 *
 * The host needs no root rights. The ext4 partition is edited offline with
 * debugfs, so no loop device or mount is used.
 */
import { copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, writeSync, closeSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { projectRoot } from './lib/config.mjs';

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};

const pkg = JSON.parse(readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
const version = pkg.version ?? '0.0.0';
const releaseDir = path.resolve(flag('release') ?? path.join(projectRoot, 'release', version));
// debugfs splits its command file on spaces, so the work directory must not
// contain any: the project path usually does. It also holds a full copy of the
// root filesystem, so keep it on disk rather than in a memory tmpfs.
const workDir = path.join(process.env.FCC_PI_WORK ?? '/var/tmp', 'fcc-pi-image');
const baseImage = path.resolve(flag('base') ?? path.join(projectRoot, '.temp', 'pi', 'raspios-lite-arm64.img'));
const payloadSource = path.resolve(
  flag('payload') ?? path.join(releaseDir, `family-command-center-${version}-raspberry-pi-arm64.tar.gz`),
);
const outputImage = path.join(releaseDir, `family-command-center-${version}-raspberry-pi-arm64.img`);

const fail = (message) => {
  console.error(`raspberry-pi:image: ${message}`);
  process.exit(1);
};

const run = (command, commandArgs, options = {}) => {
  const result = spawnSync(command, commandArgs, { cwd: projectRoot, encoding: 'utf8', ...options });
  if (result.status !== 0) {
    console.error(`\n${command} ${commandArgs.join(' ')} failed:`);
    console.error(result.stderr || result.stdout || result.error?.message || '');
    process.exit(1);
  }
  return result.stdout ?? '';
};

// The card image is larger than 2 GiB, so hash it in chunks.
const sha256 = (file) => {
  const hash = createHash('sha256');
  const fd = openSync(file, 'r');
  const buffer = Buffer.alloc(4 * 1024 * 1024);
  let read = 0;
  while ((read = readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, read));
  closeSync(fd);
  return hash.digest('hex');
};

if (!existsSync(baseImage)) fail(`base image not found: ${baseImage}`);
if (!existsSync(payloadSource)) fail(`payload not found: ${payloadSource} (run npm run raspberry-pi:build first)`);

mkdirSync(workDir, { recursive: true });
mkdirSync(releaseDir, { recursive: true });

// The base image is the official Raspberry Pi OS Lite, so the partition layout
// is a small FAT boot partition followed by one ext4 root filesystem.
const table = run('sfdisk', ['-d', baseImage]);
const partitions = [];
for (const line of table.split('\n')) {
  const match = /start=\s*(\d+),\s*size=\s*(\d+),\s*type=([0-9a-fA-F]+)/.exec(line);
  if (match) partitions.push({ start: Number(match[1]), size: Number(match[2]), type: match[3].toLowerCase() });
}
const root = partitions.filter((part) => part.type === '83').sort((a, b) => b.size - a.size)[0];
if (!root) fail('the base image has no Linux (type 83) partition');
console.log(`==> Root filesystem: ${root.size * 512} bytes at sector ${root.start}`);

const rootPart = path.join(workDir, 'root.ext4');
const extract = spawnSync('dd', ['if=' + baseImage, 'of=' + rootPart, 'bs=512', 'skip=' + root.start, 'count=' + root.size, 'status=none']);
if (extract.status !== 0) fail('could not extract the root filesystem');
run('e2fsck', ['-f', '-y', rootPart]);

const info = run('dumpe2fs', ['-h', rootPart]);
const field = (name) => Number((new RegExp(`^${name}:\\s+(\\d+)$`, 'm').exec(info) ?? [])[1]);
const blockSize = field('Block size');
const freeBytes = field('Free blocks') * blockSize;
const payloadBytes = statSync(payloadSource).size;
console.log(`==> Free space: ${(freeBytes / 1024 / 1024).toFixed(0)} MB, payload: ${(payloadBytes / 1024 / 1024).toFixed(0)} MB`);
if (freeBytes < payloadBytes + 64 * 1024 * 1024) fail('the base image has too little free space for the payload');

const payloadName = path.basename(payloadSource);
const installScript = path.join(workDir, 'fcc-install');
writeFileSync(
  installScript,
  `#!/usr/bin/env bash
# Installs Family Command Center ${version} from this SD card.
# No sudo: the server runs as you and keeps its data in ~/family-command-center/data.
set -euo pipefail
payload="$(ls /opt/fcc-payload/family-command-center-*-raspberry-pi-arm64.tar.gz | head -n 1)"
dest="\${FCC_DIR:-$HOME/family-command-center}"
mkdir -p "$dest"
echo "==> Unpacking Family Command Center ${version} to $dest"
tar -xzf "$payload" -C "$dest" --strip-components=1
cd "$dest"
bash install-raspberry-pi.sh "$@"
echo
echo "Family Command Center ${version} is running. Open the address printed above"
echo "on a phone, tablet or TV browser on the same network."
echo "Keep it running after logout: sudo loginctl enable-linger \\"$USER\\""
`,
  { mode: 0o755 },
);

const motd = path.join(workDir, 'motd-fcc');
writeFileSync(
  motd,
  `Family Command Center ${version} is on this card.
Install it for this account with:  fcc-install
`,
);

const readme = path.join(workDir, 'INSTALL-FIRST.txt');
writeFileSync(
  readme,
  `Family Command Center ${version} - Raspberry Pi image
=====================================================

This is the official 64-bit Raspberry Pi OS Lite image (arm64) with the Family
Command Center server on it. Use a Pi 3, 4, 5 or Zero 2 W and a card of 16 GB or
more. 32-bit Raspberry Pi OS cannot run it.

1. Write this .img to the card (Raspberry Pi Imager, or
   sudo dd if=<file>.img of=/dev/sdX bs=4M status=progress oflag=sync).
2. Boot the Pi, finish the Raspberry Pi OS first-run setup and log in.
3. Install Family Command Center for your account:
       fcc-install
   It prints the LAN address, for example http://192.168.1.20:8123.
4. Open that address on a phone, tablet or TV browser and create the household.
5. Optional, so the server keeps running after you log out:
       sudo loginctl enable-linger "$USER"

The server files live in ~/family-command-center, the household data in
~/family-command-center/data. Take a backup from Settings > Data & backups
before you change the card.

Public HTTPS (optional):
       cd ~/family-command-center
       bash install-raspberry-pi.sh --domain family.example.com --email you@example.com
Forward router TCP 80 -> 8080 and TCP 443 -> 8443 and point the DNS name at the
house's public IP.
`,
);

const payloadCopy = path.join(workDir, 'payload.tar.gz');
copyFileSync(payloadSource, payloadCopy);
const debugfsScript = path.join(workDir, 'debugfs.txt');
writeFileSync(
  debugfsScript,
  [
    'mkdir /opt/fcc-payload',
    'cd /opt/fcc-payload',
    `write ${payloadCopy} ${payloadName}`,
    `write ${readme} INSTALL-FIRST.txt`,
    'cd /usr/local/sbin',
    `write ${installScript} fcc-install`,
    'sif /usr/local/sbin/fcc-install mode 0100755',
    'mkdir /etc/motd.d',
    `write ${motd} /etc/motd.d/fcc-install`,
    '',
  ].join('\n'),
);
run('debugfs', ['-w', '-f', debugfsScript, rootPart]);
const listing = run('debugfs', ['-R', 'ls -l /opt/fcc-payload', rootPart]);
if (!listing.includes(payloadName)) fail('the payload was not written into the image');
run('e2fsck', ['-f', '-y', rootPart]);

// Write the edited filesystem back into a copy of the official image.
console.log('==> Writing the image');
copyFileSync(baseImage, outputImage);
const rootBytes = statSync(rootPart).size;
const source = openSync(rootPart, 'r');
const target = openSync(outputImage, 'r+');
const buffer = Buffer.alloc(8 * 1024 * 1024);
let written = 0;
while (written < rootBytes) {
  const read = readSync(source, buffer, 0, Math.min(buffer.length, rootBytes - written), written);
  if (read <= 0) fail('the root filesystem changed while it was copied');
  let offset = 0;
  while (offset < read) {
    offset += writeSync(target, buffer, offset, read - offset, root.start * 512 + written + offset);
  }
  written += read;
}
closeSync(source);
closeSync(target);

// One SHA256SUMS per version folder, covering whatever is in it.
const lines = run('bash', ['-c', `cd ${JSON.stringify(releaseDir)} && sha256sum *`])
  .split('\n')
  .filter((line) => line && !line.includes('SHA256SUMS'))
  .map((line) => line.replace(/\s+\*?/, '  '));
writeFileSync(path.join(releaseDir, 'SHA256SUMS'), `${lines.join('\n')}\n`);

console.log('\nRaspberry Pi image:');
console.log(`  ${path.basename(outputImage)}  ${(statSync(outputImage).size / 1024 / 1024).toFixed(0)} MB`);
console.log(`  sha256 ${sha256(outputImage)}`);
console.log(`  SHA256SUMS updated in ${path.relative(projectRoot, releaseDir)}/`);
