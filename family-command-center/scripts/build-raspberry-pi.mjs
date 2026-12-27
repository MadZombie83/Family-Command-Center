#!/usr/bin/env node
/**
 * Builds the 64-bit Raspberry Pi server archive:
 *
 *   npm run raspberry-pi:build
 *   npm run raspberry-pi:build -- --app-dir .temp/release-stage --skip-build
 *
 * Output:
 *   release/<version>/family-command-center-<version>-raspberry-pi-arm64.tar.gz
 *
 * A Raspberry Pi (Pi 3, 4, 5 or Zero 2 W with the 64-bit Raspberry Pi OS) has
 * no Node runtime and its package-manager Node is often older than the 22.5 the
 * built-in node:sqlite needs, so this archive ships the official linux-arm64
 * Node 22 build and the arm64 Caddy binary beside the prebuilt server. Nothing
 * is compiled on the Pi: `bash install-raspberry-pi.sh` runs the standard
 * installer with the bundled runtime ahead of the system one.
 *
 * 32-bit Raspberry Pi OS (armhf) is not supported: Node 22 ships no official
 * armv7 build.
 */
import { chmodSync, copyFileSync, cpSync, createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { projectRoot } from './lib/config.mjs';
import { ensureCaddy } from './lib/caddy.mjs';
import { requireBuiltApp, stageReleaseApp } from './lib/stage-app.mjs';

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};
const has = (name) => args.includes(`--${name}`);

const pkg = JSON.parse(readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
const version = pkg.version ?? '0.4.0';
const releaseDir = path.resolve(flag('release') ?? path.join(projectRoot, 'release', version));
const workDir = path.join(projectRoot, '.temp', 'raspberry-pi');
const cacheDir = path.join(workDir, 'cache');
const appDirSource = flag('app-dir');
const skipBuild = has('skip-build');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const run = (command, commandArgs, options = {}) => {
  const result = spawnSync(command, commandArgs, { cwd: projectRoot, encoding: 'utf8', ...options });
  if (result.status !== 0) {
    console.error(`\n${command} ${commandArgs.join(' ')} failed:`);
    console.error(result.stderr || result.stdout || result.error?.message || '');
    process.exit(1);
  }
  return result;
};

// Stream large artifacts (such as the multi-GB ISO) instead of buffering them.
const sha256File = (file) => new Promise((resolve, reject) => {
  const hash = createHash('sha256');
  createReadStream(file)
    .on('data', (chunk) => hash.update(chunk))
    .on('end', () => resolve(hash.digest('hex')))
    .on('error', reject);
});

mkdirSync(workDir, { recursive: true });
mkdirSync(releaseDir, { recursive: true });

if (!appDirSource && !skipBuild) {
  console.log('==> Building the server and web client');
  run(npm, ['run', 'build'], { stdio: 'inherit' });
}

// A private copy of the app: the arm64 runtime and Caddy are added below, and
// the tree passed with --app-dir may be shared with the other builds.
const copyBuiltApp = () => {
  const copy = path.join(workDir, 'app');
  rmSync(copy, { recursive: true, force: true });
  cpSync(requireBuiltApp(appDirSource), copy, { recursive: true });
  return copy;
};

const app = appDirSource
  ? copyBuiltApp()
  : stageReleaseApp({
      destination: path.join(workDir, 'app'),
      stripDocs: ['ARCHITECTURE.md', 'BRANDING.md', 'TV.md'],
      run,
    });

/** Official Node build, checksum-verified, unpacked to <app>/node. */
const installNode = async (app) => {
  const target = path.join(app, 'node');
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });

  const base = 'https://nodejs.org/dist/latest-v22.x';
  const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text();
  const line = sums.split('\n').find((entry) => entry.trim().endsWith('-linux-arm64.tar.xz'));
  if (!line) throw new Error('Could not find the linux-arm64 Node tarball');
  const [expected, archiveName] = line.trim().split(/\s+/);

  console.log(`==> Fetching ${archiveName} for the Pi`);
  mkdirSync(cacheDir, { recursive: true });
  const archive = path.join(cacheDir, archiveName);
  if (!existsSync(archive)) {
    const response = await fetch(`${base}/${archiveName}`);
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${base}/${archiveName}`);
    writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
  }
  const actual = createHash('sha256').update(readFileSync(archive)).digest('hex');
  if (actual !== expected) throw new Error('Node.js download checksum did not match');
  run('tar', ['-xJf', archive, '-C', target, '--strip-components=1']);
  const node = path.join(target, 'bin', 'node');
  if (!existsSync(node)) throw new Error('Node.js tarball did not contain bin/node');
  chmodSync(node, 0o755);
  return { node, archiveName };
};

const { archiveName: nodeArchive } = await installNode(app);

console.log('==> Adding the arm64 Caddy build for automatic public HTTPS');
const caddy = await ensureCaddy('linux', 'arm64');
rmSync(path.join(app, 'caddy'), { recursive: true, force: true });
mkdirSync(path.join(app, 'caddy'), { recursive: true });
copyFileSync(caddy.binary, path.join(app, 'caddy', 'caddy'));
chmodSync(path.join(app, 'caddy', 'caddy'), 0o755);
if (caddy.license) copyFileSync(caddy.license, path.join(app, 'caddy', 'LICENSE'));

const launcher = path.join(app, 'install-raspberry-pi.sh');
writeFileSync(
  launcher,
  `#!/usr/bin/env bash
# Family Command Center ${version} on a 64-bit Raspberry Pi.
#
#   bash install-raspberry-pi.sh
#   bash install-raspberry-pi.sh --domain family.example.com --email you@example.com
#
# Runs the standard installer with the bundled Node.js 22 runtime first on PATH,
# so nothing has to be installed or compiled on the Pi.
set -euo pipefail
ROOT="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
export PATH="$ROOT/node/bin:$PATH"
echo "==> Using the bundled Node.js $("$ROOT/node/bin/node" -p process.versions.node)"
exec bash "$ROOT/scripts/install.sh" "$@"
`,
);
chmodSync(launcher, 0o755);

writeFileSync(
  path.join(app, 'RASPBERRY-PI.txt'),
  `Family Command Center ${version} for Raspberry Pi
================================================

For a Raspberry Pi 3, 4, 5 or Zero 2 W running the 64-bit Raspberry Pi OS
(arm64). 32-bit Raspberry Pi OS cannot run this: Node.js 22 has no armv7 build.

The archive already contains Node.js 22 (${nodeArchive.replace(/-linux-arm64\.tar\.xz$/, '')}),
the arm64 Caddy binary and the production dependencies. Nothing is compiled on
the Pi and no packages need installing first. It needs about 400 MB of disk
once unpacked; a 16 GB card is plenty.

Install
  tar xzf family-command-center-${version}-raspberry-pi-arm64.tar.gz
  cd family-command-center-${version}-raspberry-pi-arm64
  bash install-raspberry-pi.sh

That starts a user service (family-command-center.service) and prints the LAN
address, e.g. http://192.168.1.20:8123. Data lives in ./data next to the app.

Public HTTPS
  bash install-raspberry-pi.sh --domain family.example.com --email you@example.com
  Forward router TCP 80 -> 8080 and TCP 443 -> 8443, and point the DNS name at
  the house's public IP.

Useful commands
  systemctl --user status family-command-center
  systemctl --user restart family-command-center
  journalctl --user -u family-command-center -f

Keep the process alive without logging in (optional, once)
  sudo loginctl enable-linger "$USER"

Updating
  Stop the service, unpack the new archive somewhere new and run
  bash install-raspberry-pi.sh again; it reuses the existing data folder and
  HTTPS settings. Take a backup first (Settings -> Data & backups).

The Pi serves the household; the phones, TVs and computers on the LAN just open
the printed address. A Pi Zero 2 W works for a small household, a Pi 4/5 is
comfortable.
`,
);

console.log('==> Creating the Raspberry Pi archive');
// One top-level folder, so extracting does not spill into the current directory
// and the instructions can say `cd family-command-center-<version>-raspberry-pi-arm64`.
// The tree is hard-linked, not copied: the archive is read-only from here.
const folder = `family-command-center-${version}-raspberry-pi-arm64`;
const outer = path.join(workDir, folder);
rmSync(outer, { recursive: true, force: true });
run('cp', ['-al', app, outer]);
const output = path.join(releaseDir, `${folder}.tar.gz`);
rmSync(output, { force: true });
run('tar', ['-czf', output, '-C', workDir, folder]);

// One SHA256SUMS per version folder, covering whatever is in it.
const entries = readdirSync(releaseDir).filter((entry) => entry !== 'SHA256SUMS' && !entry.startsWith('.'));
const lines = [];
for (const entry of entries) {
  const file = path.join(releaseDir, entry);
  if (!statSync(file).isFile()) continue;
  lines.push(`${await sha256File(file)}  ${entry}`);
}
writeFileSync(path.join(releaseDir, 'SHA256SUMS'), `${lines.join('\n')}\n`);

console.log('\nRaspberry Pi package:');
console.log(`  ${path.basename(output)}  ${(statSync(output).size / 1024 / 1024).toFixed(1)} MB`);
console.log(`  SHA256SUMS (${lines.length + 1} files in ${path.relative(projectRoot, releaseDir)}/)`);
