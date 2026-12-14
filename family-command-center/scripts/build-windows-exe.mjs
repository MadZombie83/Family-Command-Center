#!/usr/bin/env node
/**
 * Builds a double-click Windows installer with the Node runtime included.
 *
 *   MAKENSIS=/path/to/makensis NSISDIR=/path/to/nsis/share \
 *     node scripts/build-windows-exe.mjs
 *
 * The output is <release>/family-command-center-<version>-windows-setup.exe;
 * `npm run package` writes it to release/<version>/.
 * It installs per-user under %LOCALAPPDATA%, creates Start Menu, desktop and
 * startup shortcuts, and never requires PowerShell, a command prompt or a
 * separately installed Node.js.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { projectRoot } from './lib/config.mjs';
import { copyNodeLicense } from './lib/licenses.mjs';
import { ensureCaddy } from './lib/caddy.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const pkg = JSON.parse(readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
const version = pkg.version ?? '0.4.0';
const appDir = path.resolve(flag('app-dir', path.join(projectRoot, '.temp', 'release-stage')));
const releaseDir = path.resolve(flag('release', path.join(projectRoot, 'release')));
const cacheDir = path.join(projectRoot, '.temp', 'windows-bundle');
const nodeVersion = process.env.FCC_NODE_VERSION ?? '22.23.5';
const output = path.resolve(
  flag('output', path.join(releaseDir, `family-command-center-${version}-windows-setup.exe`)),
);

if (!existsSync(path.join(appDir, 'dist', 'server', 'index.js'))) {
  console.error(`No built server in ${appDir}; run npm run build or omit --app-dir.`);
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

const download = async (url, destination) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  writeFileSync(destination, Buffer.from(await response.arrayBuffer()));
};

async function ensureNodeExe() {
  const explicit = flag('node', '');
  if (explicit) {
    const candidate = path.resolve(explicit);
    if (!existsSync(candidate)) {
      console.error(`Node.exe not found: ${candidate}`);
      process.exit(1);
    }
    return candidate;
  }

  const cached = [
    path.join(cacheDir, 'node.exe'),
    path.join(cacheDir, `node-v${nodeVersion}-win-x64`, 'node.exe'),
  ].find((candidate) => existsSync(candidate));
  if (cached) return cached;

  mkdirSync(cacheDir, { recursive: true });
  const archiveName = `node-v${nodeVersion}-win-x64.zip`;
  const archive = path.join(cacheDir, archiveName);
  if (!existsSync(archive)) {
    console.log(`==> Fetching Node.js ${nodeVersion} for Windows`);
    const base = `https://nodejs.org/dist/v${nodeVersion}`;
    const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text();
    const line = sums.split('\n').find((entry) => entry.trim().endsWith(`  ${archiveName}`));
    if (!line) throw new Error(`Could not find ${archiveName} in Node's checksums`);
    const [expected] = line.trim().split(/\s+/);
    await download(`${base}/${archiveName}`, archive);
    const actual = createHash('sha256').update(readFileSync(archive)).digest('hex');
    if (actual !== expected) throw new Error('Node.js download checksum did not match');
  }

  const extracted = path.join(cacheDir, `node-v${nodeVersion}-win-x64`);
  if (!existsSync(path.join(extracted, 'node.exe'))) {
    rmSync(extracted, { recursive: true, force: true });
    run('unzip', ['-q', archive, '-d', cacheDir]);
  }
  const found = path.join(extracted, 'node.exe');
  if (!existsSync(found)) throw new Error('The Node.js archive did not contain node.exe');
  return found;
}

function findMakensis() {
  const candidates = [
    flag('nsis', ''),
    process.env.MAKENSIS,
    '/usr/bin/makensis',
    '/usr/local/bin/makensis',
  ].filter(Boolean);
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (existsSync(resolved)) return resolved;
  }
  const probe = spawnSync('makensis', ['-VERSION'], { encoding: 'utf8' });
  if (!probe.error) return 'makensis';
  console.error('NSIS makensis was not found. Pass --nsis /path/to/makensis or set MAKENSIS.');
  process.exit(1);
}

const nodeExe = await ensureNodeExe();
copyNodeLicense(nodeExe, path.join(appDir, 'docs', 'licenses'));
const bundledCaddy = path.join(appDir, 'caddy', 'caddy.exe');
const caddyExe = existsSync(bundledCaddy) ? null : await ensureCaddy('win32', 'x64');
const makensis = findMakensis();
const nsisDir = process.env.NSISDIR
  ?? (makensis === 'makensis' ? '/usr/share/nsis' : path.resolve(path.dirname(makensis), '..', 'share', 'nsis'));
if (!existsSync(nsisDir)) {
  console.error(`NSIS support files were not found at ${nsisDir}; set NSISDIR.`);
  process.exit(1);
}
if (!existsSync(path.join(appDir, 'node_modules'))) {
  console.error('The release staging tree has no production node_modules; cannot build a self-contained installer.');
  process.exit(1);
}

mkdirSync(releaseDir, { recursive: true });
rmSync(output, { force: true });
console.log('==> Building the Windows installer with bundled Node.js and app files');
const result = run(makensis, [
  '-V2',
  `-DPAYLOAD=${appDir}`,
  `-DNODE_EXE=${nodeExe}`,
  ...(caddyExe ? [`-DCADDY_EXE=${caddyExe.binary}`] : []),
  `-DPROJECT=${projectRoot}`,
  `-DOUTPUT=${output}`,
  `-DVERSION=${version}`,
  path.join(projectRoot, 'windows', 'installer.nsi'),
], {
  env: { ...process.env, NSISDIR: nsisDir },
  stdio: 'inherit',
});
if (!existsSync(output)) {
  console.error('NSIS finished without creating the installer.');
  process.exit(1);
}
console.log(`\nBuilt ${output} (${(statSync(output).size / 1024 / 1024).toFixed(1)} MB)`);
