#!/usr/bin/env node
/**
 * Builds the release installers into release/<version>/.
 *
 * Every version gets its own folder, so an older release is never overwritten
 * by a newer one and the downloads for a version stay together with its
 * SHA256SUMS.
 *
 *   npm run package                  # build everything this machine can build
 *   npm run package -- --skip-build  # reuse dist/, node_modules and the .wgt
 *
 * Artifacts:
 *   family-command-center-<version>-linux.tar.gz    prebuilt server + systemd installer
 *   family-command-center-<version>-amd64.deb       Linux desktop installer with Node bundled
 *   family-command-center-<version>-windows-setup.exe  Windows installer with Node bundled
 *   family-command-center-<version>-windows.zip     prebuilt portable server files
 *   family-command-center-<version>-macos-universal.zip  macOS app with Intel/Apple Silicon Node
 *   family-command-center-<version>-android.apk     signed WebView app (when an SDK is available)
 *   family-command-center-<version>-google-tv.apk   signed Google TV app (when an SDK is available)
 *   family-command-center-<version>-tizen.wgt       TV widget (sign it before installing)
 *   family-command-center-<version>-roku.zip        Roku sideload source ZIP (Roku signs it on the TV)
 *   family-command-center-<version>-raspberry-pi-arm64.tar.gz  Pi server archive with Node + Caddy
 *   SHA256SUMS
 *
 * The server archives include production node_modules, so a household only needs
 * Node.js 22.5+ for the server tarball. The .deb, .exe and macOS app include the
 * runtime as well — no npm registry access at install time. Android needs an
 * Android SDK + JDK (the checkout's .tools copies are found automatically);
 * see scripts/build-android.mjs. The Tizen .wgt is unsigned.
 */
import { chmodSync, copyFileSync, cpSync, createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { projectRoot } from './lib/config.mjs';
import { findAndroidSdk } from './lib/android-sdk.mjs';
import { findJdk } from './lib/jdk.mjs';
import { ensureCaddy } from './lib/caddy.mjs';
import { assertGenericTizenConfig } from './lib/distribution.mjs';
import { stageReleaseApp } from './lib/stage-app.mjs';

const args = process.argv.slice(2);
const has = (name) => args.includes(`--${name}`);
const skipBuild = has('skip-build');
const skipTizen = has('skip-tizen');
const skipAndroid = has('skip-android');
const skipGoogleTv = has('skip-google-tv');
const skipRoku = has('skip-roku');
const skipDesktop = has('skip-desktop');
const skipWindowsExe = has('skip-windows-exe');
const skipMacos = has('skip-macos');
const skipDeb = has('skip-deb');
const skipRaspberryPi = has('skip-raspberry-pi');
// Forward an explicit NSIS path; the Windows builder finds local, MAKENSIS or
// PATH copies itself.
const nsisFlag = args.indexOf('--nsis');
const nsisArg = nsisFlag >= 0 ? args[nsisFlag + 1] : undefined;

const pkg = JSON.parse(readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
const version = pkg.version ?? '0.4.0';
const releaseRoot = path.join(projectRoot, 'release');
const releaseDir = path.join(releaseRoot, version);
const stageDir = path.join(projectRoot, '.temp', 'release-stage');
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

if (!skipBuild) {
  console.log('==> Building the server and web client');
  run(npm, ['run', 'build']);
}

console.log('==> Building the Tizen package');
if (!skipTizen) run(process.execPath, ['scripts/build-tizen.mjs']);

const tizenWgt = path.join(projectRoot, 'tizen', 'build', 'family-command-center.wgt');
if (existsSync(tizenWgt)) {
  const check = spawnSync('unzip', ['-p', tizenWgt, 'config.js'], { encoding: 'utf8' });
  if (check.status !== 0) throw new Error('Cannot verify the Tizen widget configuration. Install unzip or rebuild the widget.');
  assertGenericTizenConfig(check.stdout);
}
const androidApk = path.join(projectRoot, 'android', 'build', 'family-command-center.apk');
const googleTvApk = path.join(projectRoot, 'android', 'build-google-tv', 'family-command-center-google-tv.apk');
// Never ship an APK from an older build under the new version.
const reusableApk = (file) => {
  if (!existsSync(file)) return null;
  const infoPath = path.join(path.dirname(file), 'build-info.json');
  const built = existsSync(infoPath) ? JSON.parse(readFileSync(infoPath, 'utf8')).version : null;
  return built === version ? file : null;
};
let androidPackage = null;
let googleTvPackage = null;
if (!skipAndroid) {
  const sdk = findAndroidSdk(undefined, projectRoot);
  if (sdk) {
    const jdk = findJdk(undefined, projectRoot);
    console.log(`==> Building the Android app (SDK: ${sdk}${jdk ? `, JDK: ${jdk}` : ''})`);
    run(process.execPath, ['scripts/build-android.mjs', '--sdk', sdk]);
    androidPackage = androidApk;
    if (!skipGoogleTv) {
      console.log('==> Building the Google TV app');
      run(process.execPath, ['scripts/build-android.mjs', '--tv', '--sdk', sdk]);
      googleTvPackage = googleTvApk;
    }
  } else {
    androidPackage = reusableApk(androidApk);
    if (!skipGoogleTv) googleTvPackage = reusableApk(googleTvApk);
    if (androidPackage || googleTvPackage) {
      console.log('==> Using the existing Android packages (no Android SDK found)');
    } else {
      console.log('==> Skipping Android and Google TV: install an Android SDK (Platform + Build-Tools 34+) or pass ANDROID_SDK_ROOT');
    }
  }
}

for (const file of ['package.json', 'package-lock.json', 'README.md', 'THIRD_PARTY_NOTICES.md', 'LICENSE.txt']) {
  if (!existsSync(path.join(projectRoot, file))) {
    console.error(`Missing ${file}; cannot assemble a release.`);
    process.exit(1);
  }
}

console.log('==> Staging the release tree');
stageReleaseApp({
  destination: stageDir,
  installerScripts: ['install.sh', 'install-windows.ps1', 'install-windows.cmd', 'install-tizen.sh'],
  run,
});

// A first-run note that does not assume the reader opened docs/.
const androidSection = androidPackage
  ? `Android
  Copy family-command-center-${version}-android.apk to the phone and open it.
  Allow installing unknown apps for the browser or file manager you used.
  Enter the server address on first launch (for example http://192.168.1.20:8123).
  Settings -> This device -> Change server address repoints it later.`
  : `Android
  This release does not include an APK: build it with npm run android:build on a
  machine with an Android SDK, then run npm run package again.`;

const readme = `Family Command Center ${version}
=================================

Self-hosted household app. The server is one Node.js 22.5+ process; no cloud,
no database server, no build tools needed on the household machine.

Linux
  tar xzf family-command-center-${version}-linux.tar.gz
  cd family-command-center-${version}
  bash scripts/install.sh
  # then open the printed LAN address; keeps data in ./data
  # HTTPS: bash scripts/install.sh --domain family.example.com --email you@example.com
  # Caddy is included. Forward router TCP 80 -> 8080 and TCP 443 -> 8443.

Linux desktop (Debian/Ubuntu)
  Double-click family-command-center-${version}-amd64.deb in your software center.

  Linux desktop (single file)
  Double-click family-command-center-${version}-x86_64.AppImage.
  If your file manager offers only Extract, allow executing the file in its
  Properties first, then double-click it. It adds a tray icon with Start, Stop,
  Restart and Server & Caddy settings. Flatpak is available for app stores.

  Windows
  Double-click family-command-center-${version}-windows-setup.exe.
  Node.js and the tray are included; no command prompt or PowerShell is needed.
  It installs per-user, creates shortcuts, starts the server and opens
  http://localhost:8123. Right-click the tray icon for Start, Stop, Restart and
  Server & Caddy settings. The Start menu also has a Server Setup shortcut.
  If you already have Caddy, choose "Use an existing Caddy installation" on
  that page; it finds the program for you.
  If other devices cannot connect, allow TCP 8123 (or 8443/8080 for HTTPS)
  in Windows Firewall.

Raspberry Pi (64-bit Raspberry Pi OS)
  tar xzf family-command-center-${version}-raspberry-pi-arm64.tar.gz
  cd family-command-center-${version}-raspberry-pi-arm64
  bash install-raspberry-pi.sh
  # Node.js 22 and Caddy for arm64 are included; nothing is compiled on the Pi.
  # HTTPS: bash install-raspberry-pi.sh --domain family.example.com --email you@example.com

macOS
  Unzip family-command-center-${version}-macos-universal.zip and open
  "Family Command Center.app". Intel and Apple Silicon are included.
  Caddy is included; use Settings -> Server setup for public HTTPS. The app is
  unsigned; right-click Open the first time if Gatekeeper asks.

${androidSection}

Samsung TV
  The .wgt must be signed with a Samsung certificate for that TV's DUID before
  a retail set will install it. See docs/TV.md, then use scripts/install-tizen.sh.

Google TV and Android TV
  Install family-command-center-${version}-google-tv.apk with
  adb install -r, or copy it to the device and open it. Enter the server address
  on first launch. It uses the same household server as the other apps.

Roku
  family-command-center-${version}-roku.zip is a sideload source package, not a
  signed store channel. Add it in Roku developer mode: Settings -> System ->
  Advanced system settings -> Developer mode, then upload the ZIP from the
  developer page on the TV. Roku signs it on the device.

Calendar connections
  Open Settings -> Server setup to paste Google/Microsoft client IDs and secrets
  (masked, no config file). Then open Settings -> Connections for the exact
  callback URL. The complete step-by-step setup is in Help -> Calendar
  connections and docs/CALENDAR_SYNC.md.

Updating (no uninstall needed)
  Windows: run the new windows-setup.exe. It stops and replaces the old app and
  keeps %LOCALAPPDATA%\\Family Command Center\\data. The tray icon and Start-menu
  Server Setup entry are recreated automatically.
  Debian/Ubuntu: install the new .deb over the old one; data stays in
  ~/.local/share/family-command-center.
  AppImage: stop the old app, replace the AppImage file, launch the new one; data
  stays in ~/.local/share/family-command-center.
  Flatpak: flatpak install --user the new .flatpak; data stays in the app's data
  directory.
  macOS: quit the app and replace the .app; data stays in Application Support.
  Linux server: stop the service, unpack the new archive, and run
  bash scripts/install.sh. It reuses the existing data folder and HTTPS settings.
  Take a backup first (Settings -> Data & backups, or npm run backup).
  Full guide: docs/UPGRADING.md

Licences and attribution
  See THIRD_PARTY_NOTICES.md and caddy/LICENSE. The production dependencies'
  licence files are kept in node_modules.
`;
writeFileSync(path.join(stageDir, 'INSTALL-FIRST.txt'), readme);

console.log(`==> Creating archives in ${path.relative(projectRoot, releaseDir)}/`);
// Only this version's folder is replaced; other releases stay untouched.
rmSync(releaseDir, { recursive: true, force: true });
mkdirSync(releaseDir, { recursive: true });

const linuxName = `family-command-center-${version}-linux.tar.gz`;
const windowsName = `family-command-center-${version}-windows.zip`;

// Keep platform binaries out of the other platform's package. The Windows
// portable zip and installer get their own staging copy with caddy.exe.
const windowsStage = path.join(projectRoot, '.temp', 'windows-stage');
rmSync(windowsStage, { recursive: true, force: true });
cpSync(stageDir, windowsStage, { recursive: true });

console.log('==> Adding Caddy for automatic public HTTPS');
const linuxCaddy = await ensureCaddy('linux', 'x64');
const linuxCaddyDir = path.join(stageDir, 'caddy');
mkdirSync(linuxCaddyDir, { recursive: true });
copyFileSync(linuxCaddy.binary, path.join(linuxCaddyDir, 'caddy'));
chmodSync(path.join(linuxCaddyDir, 'caddy'), 0o755);
if (linuxCaddy.license) copyFileSync(linuxCaddy.license, path.join(linuxCaddyDir, 'LICENSE'));

const windowsCaddy = await ensureCaddy('win32', 'x64');
const windowsCaddyDir = path.join(windowsStage, 'caddy');
mkdirSync(windowsCaddyDir, { recursive: true });
copyFileSync(windowsCaddy.binary, path.join(windowsCaddyDir, 'caddy.exe'));
if (windowsCaddy.license) copyFileSync(windowsCaddy.license, path.join(windowsCaddyDir, 'LICENSE'));

// One top-level folder, so extracting does not spill into the current directory
// and the instructions can say `cd family-command-center-<version>`.
const linuxFolder = `family-command-center-${version}`;
const linuxStageRoot = path.join(projectRoot, '.temp', 'linux-archive');
const linuxStage = path.join(linuxStageRoot, linuxFolder);
rmSync(linuxStageRoot, { recursive: true, force: true });
mkdirSync(linuxStageRoot, { recursive: true });
run('cp', ['-al', stageDir, linuxStage]);
run('tar', ['-czf', path.join(releaseDir, linuxName), '-C', linuxStageRoot, linuxFolder]);
run('zip', ['-qr', path.join(releaseDir, windowsName), '.'], { cwd: windowsStage });

const artifacts = [path.join(releaseDir, linuxName), path.join(releaseDir, windowsName)];

if (!skipDeb) {
  console.log('==> Building the Debian/Ubuntu desktop package');
  run(process.execPath, [
    'scripts/build-linux-deb.mjs',
    '--app-dir', stageDir,
    '--release', releaseDir,
  ], { stdio: 'inherit' });
  artifacts.push(path.join(releaseDir, `family-command-center-${version}-amd64.deb`));
}

if (!skipWindowsExe) {
  console.log('==> Building the Windows installer with bundled Node.js');
  run(process.execPath, [
    'scripts/build-windows-exe.mjs',
    '--app-dir', windowsStage,
    '--release', releaseDir,
    ...(nsisArg ? ['--nsis', nsisArg] : []),
  ], { stdio: 'inherit' });
  artifacts.push(path.join(releaseDir, `family-command-center-${version}-windows-setup.exe`));
}

if (!skipMacos) {
  console.log('==> Building the macOS application bundle');
  run(process.execPath, [
    'scripts/build-macos-app.mjs',
    '--app-dir', stageDir,
    '--release', releaseDir,
  ], { stdio: 'inherit' });
  artifacts.push(path.join(releaseDir, `family-command-center-${version}-macos-universal.zip`));
}

if (!skipDesktop) {
  console.log('==> Building the Linux desktop packages');
  run(process.execPath, [
    'scripts/build-linux.mjs',
    '--app-dir', stageDir,
    '--release', releaseDir,
    '--skip-build',
  ]);
  for (const name of readdirSync(releaseDir).filter((entry) => (entry.endsWith('.AppImage') || entry.endsWith('.flatpak')) && entry.includes(`-${version}-`))) {
    artifacts.push(path.join(releaseDir, name));
  }
}

if (!skipRaspberryPi) {
  console.log('==> Building the Raspberry Pi (arm64) archive');
  run(process.execPath, [
    'scripts/build-raspberry-pi.mjs',
    '--app-dir', stageDir,
    '--release', releaseDir,
    '--skip-build',
  ], { stdio: 'inherit' });
  artifacts.push(path.join(releaseDir, `family-command-center-${version}-raspberry-pi-arm64.tar.gz`));
}

if (androidPackage && existsSync(androidPackage)) {
  const target = path.join(releaseDir, `family-command-center-${version}-android.apk`);
  copyFileSync(androidPackage, target);
  artifacts.push(target);
}
if (googleTvPackage && existsSync(googleTvPackage)) {
  const target = path.join(releaseDir, `family-command-center-${version}-google-tv.apk`);
  copyFileSync(googleTvPackage, target);
  artifacts.push(target);
}
if (!skipRoku) {
  console.log('==> Building the Roku sideload package');
  // The Roku builder refuses to overwrite, and the release folder is new each
  // time, so assemble into .temp/ and copy the finished ZIP in.
  const staged = path.join(projectRoot, '.temp', `roku-${version}.zip`);
  rmSync(staged, { force: true });
  run(process.execPath, ['scripts/build-roku.mjs', staged]);
  const target = path.join(releaseDir, `family-command-center-${version}-roku.zip`);
  copyFileSync(staged, target);
  rmSync(staged, { force: true });
  artifacts.push(target);
}
if (existsSync(tizenWgt)) {
  const target = path.join(releaseDir, `family-command-center-${version}-tizen.wgt`);
  copyFileSync(tizenWgt, target);
  artifacts.push(target);
}

const lines = [];
for (const artifact of artifacts) {
  const hash = await sha256File(artifact);
  lines.push(`${hash}  ${path.basename(artifact)}`);
}
writeFileSync(path.join(releaseDir, 'SHA256SUMS'), `${lines.join('\n')}\n`);

console.log('\nRelease artifacts:');
for (const artifact of artifacts) {
  console.log(`  ${path.basename(artifact)}  ${(statSync(artifact).size / 1024 / 1024).toFixed(1)} MB`);
}
console.log(`  SHA256SUMS`);
