/**
 * Shared release staging.
 *
 * The Linux server archive, the desktop bundles and the Raspberry Pi archive all
 * ship the same server tree: `dist/`, the production dependencies, the
 * installer scripts and the runtime docs. This module is the single copy of
 * that tree, so `npm run package` and the standalone builders cannot drift
 * apart.
 */
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { projectRoot } from './config.mjs';

const TREE_FILES = ['package.json', 'package-lock.json', 'README.md', 'THIRD_PARTY_NOTICES.md', 'LICENSE.txt'];
const MAINTENANCE_SCRIPTS = ['backup.mjs', 'restore.mjs', 'soak.mjs'];
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

/**
 * Resolves an `--app-dir` argument to a tree that holds a built server, or
 * exits with the message the builders share.
 */
export function requireBuiltApp(appDir) {
  const source = path.resolve(appDir);
  if (!existsSync(path.join(source, 'dist', 'server', 'index.js'))) {
    console.error(`No built server in ${source}; run npm run build or omit --app-dir.`);
    process.exit(1);
  }
  return source;
}

/**
 * Writes a release-ready server tree to `destination`.
 *
 *  - installerScripts: `scripts/<name>` files to ship (install.sh, install-windows.ps1…)
 *  - stripDocs: runtime docs to leave out of the bundle (development history)
 *  - installDependencies: run the production `npm ci` inside the tree
 *  - run: the caller's command runner, so a failed install is reported the same
 *    way as the rest of that build
 */
export function stageReleaseApp({
  destination,
  installerScripts = ['install.sh'],
  stripDocs = [],
  installDependencies = true,
  run,
}) {
  if (!existsSync(path.join(projectRoot, 'LICENSE.txt'))) throw new Error('Missing FCC LICENSE.txt');
  rmSync(destination, { recursive: true, force: true });
  mkdirSync(destination, { recursive: true });

  for (const file of TREE_FILES) {
    const from = path.join(projectRoot, file);
    if (existsSync(from)) copyFileSync(from, path.join(destination, file));
  }
  cpSync(path.join(projectRoot, 'dist'), path.join(destination, 'dist'), { recursive: true });

  const docs = path.join(projectRoot, 'docs');
  if (existsSync(docs)) {
    cpSync(docs, path.join(destination, 'docs'), { recursive: true });
    for (const file of stripDocs) rmSync(path.join(destination, 'docs', file), { force: true });
  }

  // Never ship a household's own settings: a fresh install writes its own.
  const config = path.join(projectRoot, 'config');
  if (existsSync(config)) {
    cpSync(config, path.join(destination, 'config'), {
      recursive: true,
      filter: (source) => !source.endsWith('fcc.config.json'),
    });
  }

  copyFileSync(path.join(projectRoot, 'linux', 'fcc-tray.py'), path.join(destination, 'fcc-tray.py'));
  chmodSync(path.join(destination, 'fcc-tray.py'), 0o755);
  copyFileSync(path.join(projectRoot, 'web', 'public', 'icons', 'icon-512.png'), path.join(destination, 'family-command-center.png'));

  const scripts = path.join(destination, 'scripts');
  mkdirSync(path.join(scripts, 'lib'), { recursive: true });
  for (const file of [...installerScripts, ...MAINTENANCE_SCRIPTS]) {
    copyFileSync(path.join(projectRoot, 'scripts', file), path.join(scripts, file));
  }
  copyFileSync(path.join(projectRoot, 'scripts', 'lib', 'config.mjs'), path.join(scripts, 'lib', 'config.mjs'));

  const windowsCmd = path.join(scripts, 'install-windows.cmd');
  if (existsSync(windowsCmd)) {
    // cmd.exe needs CRLF line endings.
    writeFileSync(windowsCmd, readFileSync(windowsCmd, 'utf8').replace(/\r?\n/g, '\r\n'));
  }

  if (installDependencies) {
    if (!run) throw new Error('stageReleaseApp needs a run helper to install dependencies');
    console.log('==> Installing production dependencies into the release');
    run(npm, ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: destination });
    rmSync(path.join(destination, 'node_modules', '.bin'), { recursive: true, force: true });
  }

  return destination;
}
