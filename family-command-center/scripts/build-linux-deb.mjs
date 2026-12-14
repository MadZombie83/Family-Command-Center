#!/usr/bin/env node
/**
 * Builds a double-click Debian/Ubuntu package with the Node runtime bundled.
 *
 *   node scripts/build-linux-deb.mjs
 *
 * Output: <release>/family-command-center-<version>-amd64.deb. `npm run package`
 * uses release/<version>/ for it.
 * The desktop entry starts the server and opens the browser; data stays in the
 * user's XDG data directory and is not removed on uninstall.
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, chmodSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { projectRoot } from './lib/config.mjs';
import { copyNodeLicense } from './lib/licenses.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const pkg = JSON.parse(readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
const version = pkg.version ?? '0.4.0';
const appSource = path.resolve(flag('app-dir', path.join(projectRoot, '.temp', 'release-stage')));
const releaseDir = path.resolve(flag('release', path.join(projectRoot, 'release')));
const nodeSource = path.resolve(
  flag('node', path.join(projectRoot, '.temp', 'linux-bundle', 'cache', 'node-v22.23.5-linux-x64', 'bin', 'node')),
);
const work = path.join(projectRoot, '.temp', 'deb-bundle');
const output = path.join(releaseDir, `family-command-center-${version}-amd64.deb`);

if (!existsSync(path.join(appSource, 'dist', 'server', 'index.js'))) {
  console.error(`No built server in ${appSource}; run npm run build or omit --app-dir.`);
  process.exit(1);
}
if (!existsSync(nodeSource)) {
  console.error(`Node runtime not found: ${nodeSource}. Pass --node /path/to/node.`);
  process.exit(1);
}
if (!existsSync(path.join(appSource, 'node_modules'))) {
  console.error('The release staging tree has no production node_modules.');
  process.exit(1);
}

const run = (command, commandArgs, options = {}) => {
  const result = spawnSync(command, commandArgs, { cwd: projectRoot, encoding: 'utf8', ...options });
  if (result.status !== 0) {
    console.error(`\n${command} ${commandArgs.join(' ')} failed:`);
    console.error(result.stderr || result.stdout || result.error?.message || '');
    process.exit(1);
  }
  return result;
};

rmSync(work, { recursive: true, force: true });
const appTarget = path.join(work, 'usr', 'lib', 'family-command-center');
const binDir = path.join(work, 'usr', 'bin');
const applications = path.join(work, 'usr', 'share', 'applications');
const autostart = path.join(work, 'etc', 'xdg', 'autostart');
const iconDir = path.join(work, 'usr', 'share', 'icons', 'hicolor', '512x512', 'apps');
for (const dir of [appTarget, binDir, applications, autostart, iconDir, path.join(work, 'DEBIAN')]) {
  mkdirSync(dir, { recursive: true });
}

cpSync(appSource, appTarget, { recursive: true });
copyNodeLicense(nodeSource, path.join(appTarget, 'docs', 'licenses'));
cpSync(nodeSource, path.join(appTarget, 'node'));
chmodSync(path.join(appTarget, 'node'), 0o755);
cpSync(path.join(projectRoot, 'linux', 'launcher.sh'), path.join(appTarget, 'launcher.sh'));
chmodSync(path.join(appTarget, 'launcher.sh'), 0o755);
cpSync(path.join(projectRoot, 'linux', 'fcc-tray.py'), path.join(appTarget, 'fcc-tray.py'));
chmodSync(path.join(appTarget, 'fcc-tray.py'), 0o755);
cpSync(path.join(projectRoot, 'web', 'public', 'icons', 'icon-512.png'), path.join(iconDir, 'family-command-center.png'));
cpSync(path.join(projectRoot, 'web', 'public', 'icons', 'icon-512.png'), path.join(appTarget, 'family-command-center.png'));

writeFileSync(
  path.join(binDir, 'family-command-center'),
  `#!/bin/sh
export FCC_APP_DIR=/usr/lib/family-command-center
export FCC_NODE_BIN=/usr/lib/family-command-center/node
exec /usr/lib/family-command-center/launcher.sh "$@"
`,
  { mode: 0o755 },
);

writeFileSync(
  path.join(applications, 'family-command-center.desktop'),
  `[Desktop Entry]
Type=Application
Name=Family Command Center
GenericName=Household organizer
Comment=Self-hosted calendar, chores, groceries, bills and trips for your household
Exec=family-command-center
Icon=family-command-center
Terminal=false
Categories=Utility;
Keywords=family;household;calendar;chores;groceries;budget;
StartupNotify=false
`,
);
cpSync(path.join(projectRoot, 'linux', 'family-command-center-settings.desktop'), path.join(applications, 'family-command-center-settings.desktop'));
cpSync(path.join(projectRoot, 'linux', 'family-command-center-tray.desktop'), path.join(applications, 'family-command-center-tray.desktop'));
copyFileSync(path.join(projectRoot, 'linux', 'family-command-center-tray.desktop'), path.join(autostart, 'family-command-center-tray.desktop'));

writeFileSync(
  path.join(work, 'DEBIAN', 'control'),
  `Package: family-command-center
Version: ${version}
Section: utils
Priority: optional
Architecture: amd64
Maintainer: Family Command Center <household@localhost>
Depends: libc6 (>= 2.28), libstdc++6, python3, python3-gi, gir1.2-gtk-3.0
Recommends: gir1.2-ayatanaappindicator3-0.1 | gir1.2-appindicator3-0.1
Description: Self-hosted household command center
 A shared dashboard for appointments, chores, groceries, bills and trips.
 The package includes its own Node runtime and production dependencies.
`,
);

writeFileSync(
  path.join(work, 'DEBIAN', 'postinst'),
  `#!/bin/sh
set -e
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database /usr/share/applications >/dev/null 2>&1 || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q /usr/share/icons/hicolor >/dev/null 2>&1 || true
fi
exit 0
`,
  { mode: 0o755 },
);
writeFileSync(
  path.join(work, 'DEBIAN', 'postrm'),
  `#!/bin/sh
set -e
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database /usr/share/applications >/dev/null 2>&1 || true
fi
exit 0
`,
  { mode: 0o755 },
);

mkdirSync(releaseDir, { recursive: true });
rmSync(output, { force: true });
run('dpkg-deb', ['--root-owner-group', '--build', work, output]);
console.log(`Built ${output} (${(statSync(output).size / 1024 / 1024).toFixed(1)} MB)`);
