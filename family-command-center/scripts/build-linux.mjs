#!/usr/bin/env node
/**
 * Builds the single-file Linux desktop packages:
 *
 *   npm run linux:build
 *   npm run linux:build -- --skip-flatpak
 *   npm run linux:build -- --app-dir .temp/release-stage --skip-build
 *
 * Output:
 *   <release>/family-command-center-<version>-x86_64.AppImage
 *   <release>/family-command-center-<version>-x86_64.flatpak
 * `npm run package` writes both to release/<version>/.
 *
 * Both bundle a Node runtime, the built server and its production dependencies,
 * so the host only needs the AppImage/Flatpak runtime. The server still owns the
 * SQLite data: AppImage uses $XDG_DATA_HOME/family-command-center, Flatpak uses
 * its sandboxed app-data directory. A Flatpak bundle needs an installed
 * org.freedesktop.Platform runtime; AppImage needs no system packages.
 */
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { projectRoot } from './lib/config.mjs';
import { copyNodeLicense } from './lib/licenses.mjs';
import { requireBuiltApp, stageReleaseApp } from './lib/stage-app.mjs';

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};
const has = (name) => args.includes(`--${name}`);

const pkg = JSON.parse(readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
const version = pkg.version ?? '0.4.0';
const releaseDir = path.resolve(flag('release') ?? path.join(projectRoot, 'release'));
const workDir = path.join(projectRoot, '.temp', 'linux-bundle');
const cacheDir = path.join(workDir, 'cache');
const appDirSource = flag('app-dir');
const skipBuild = has('skip-build');
const skipAppImage = has('skip-appimage');
const skipFlatpak = has('skip-flatpak');
const onlyAppImage = has('appimage-only');
const onlyFlatpak = has('flatpak-only');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const APPIMAGETOOL_VERSION = '1.9.1';
const APPIMAGETOOL_URL = `https://github.com/AppImage/appimagetool/releases/download/${APPIMAGETOOL_VERSION}/appimagetool-x86_64.AppImage`;
const APPIMAGETOOL_SHA256 = 'ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0';
const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

const run = (command, commandArgs, options = {}) => {
  const result = spawnSync(command, commandArgs, { cwd: projectRoot, encoding: 'utf8', ...options });
  if (result.status !== 0) {
    console.error(`\n${command} ${commandArgs.join(' ')} failed:`);
    console.error(result.stderr || result.stdout || result.error?.message || '');
    process.exit(1);
  }
  return result;
};

mkdirSync(workDir, { recursive: true });
mkdirSync(releaseDir, { recursive: true });

if (!appDirSource && !skipBuild) {
  console.log('==> Building the server and web client');
  run(npm, ['run', 'build'], { stdio: 'inherit' });
}

const download = async (url, destination) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  writeFileSync(destination, Buffer.from(await response.arrayBuffer()));
};

/**
 * Bundle an official Node build rather than the machine's binary: it keeps the
 * AppImage usable on distributions older than the build host.
 */
const ensureNode = async () => {
  const explicit = flag('node') ?? process.env.FCC_NODE_BINARY;
  if (explicit) {
    if (!existsSync(explicit)) {
      console.error(`Node binary not found: ${explicit}`);
      process.exit(1);
    }
    return explicit;
  }

  const cached = existsSync(cacheDir)
    ? readdirSync(cacheDir).find((name) => name.startsWith('node-v') && name.endsWith('-linux-x64'))
    : undefined;
  if (cached) {
    const candidate = path.join(cacheDir, cached, 'bin', 'node');
    if (existsSync(candidate)) return candidate;
  }

  try {
    console.log('==> Fetching a portable Node.js 22 runtime');
    mkdirSync(cacheDir, { recursive: true });
    const base = 'https://nodejs.org/dist/latest-v22.x';
    const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text();
    const line = sums.split('\n').find((entry) => entry.trim().endsWith('-linux-x64.tar.xz'));
    if (!line) throw new Error('Could not find the Linux x64 Node tarball');
    const [expected, archiveName] = line.trim().split(/\s+/);
    const archive = path.join(cacheDir, archiveName);
    if (!existsSync(archive)) await download(`${base}/${archiveName}`, archive);
    const actual = sha256File(archive);
    if (actual !== expected) throw new Error('Node.js download checksum did not match');
    run('tar', ['-xJf', archive, '-C', cacheDir]);
    const node = path.join(cacheDir, archiveName.replace(/\.tar\.xz$/, ''), 'bin', 'node');
    if (!existsSync(node)) throw new Error('Node.js tarball did not contain bin/node');
    return node;
  } catch (error) {
    console.warn(`==> ${error.message}`);
    console.warn('==> Falling back to this machine\'s Node; the package may need a similarly recent glibc');
    return process.execPath;
  }
};

const ensureAppImageTool = async () => {
  const explicit = flag('appimagetool') ?? process.env.APPIMAGETOOL;
  if (explicit) {
    if (!existsSync(explicit)) throw new Error(`appimagetool not found: ${explicit}`);
    if (sha256File(explicit) !== APPIMAGETOOL_SHA256) {
      throw new Error('appimagetool override checksum did not match');
    }
    return explicit;
  }
  const tool = path.join(cacheDir, `appimagetool-${APPIMAGETOOL_VERSION}-x86_64.AppImage`);
  if (existsSync(tool)) {
    if (sha256File(tool) === APPIMAGETOOL_SHA256) return tool;
    rmSync(tool, { force: true });
  }
  console.log(`==> Fetching appimagetool ${APPIMAGETOOL_VERSION}`);
  mkdirSync(cacheDir, { recursive: true });
  await download(APPIMAGETOOL_URL, tool);
  if (sha256File(tool) !== APPIMAGETOOL_SHA256) {
    rmSync(tool, { force: true });
    throw new Error('appimagetool download checksum did not match');
  }
  chmodSync(tool, 0o755);
  return tool;
};

const iconSource = path.join(projectRoot, 'web', 'public', 'icons', 'icon-512.png');
if (!existsSync(iconSource)) {
  console.error(`Missing ${iconSource}. Run: node scripts/make-icons.mjs`);
  process.exit(1);
}

// Runtime docs do not need the development history, but the install and backup
// guides stay with the bundle.
const app = appDirSource
  ? requireBuiltApp(appDirSource)
  : stageReleaseApp({
      destination: path.join(workDir, 'app'),
      stripDocs: ['ARCHITECTURE.md', 'BRANDING.md', 'TV.md'],
      run,
    });
const node = await ensureNode();
copyNodeLicense(node, path.join(app, 'docs', 'licenses'));

const buildAppImage = async () => {
  console.log('==> Building the AppImage');
  const appimageDir = path.join(workDir, 'AppDir');
  rmSync(appimageDir, { recursive: true, force: true });
  mkdirSync(path.join(appimageDir, 'usr', 'bin'), { recursive: true });
  mkdirSync(path.join(appimageDir, 'usr', 'libexec', 'family-command-center'), { recursive: true });
  mkdirSync(path.join(appimageDir, 'usr', 'share', 'applications'), { recursive: true });
  mkdirSync(path.join(appimageDir, 'usr', 'share', 'icons', 'hicolor', '512x512', 'apps'), { recursive: true });

  cpSync(app, path.join(appimageDir, 'usr', 'app'), { recursive: true });
  copyFileSync(node, path.join(appimageDir, 'usr', 'bin', 'node'));
  chmodSync(path.join(appimageDir, 'usr', 'bin', 'node'), 0o755);

  const launcher = path.join(appimageDir, 'usr', 'libexec', 'family-command-center', 'launcher.sh');
  copyFileSync(path.join(projectRoot, 'linux', 'launcher.sh'), launcher);
  chmodSync(launcher, 0o755);

  copyFileSync(path.join(projectRoot, 'linux', 'AppRun'), path.join(appimageDir, 'AppRun'));
  chmodSync(path.join(appimageDir, 'AppRun'), 0o755);

  copyFileSync(path.join(projectRoot, 'linux', 'family-command-center.desktop'), path.join(appimageDir, 'family-command-center.desktop'));
  copyFileSync(
    path.join(projectRoot, 'linux', 'family-command-center.desktop'),
    path.join(appimageDir, 'usr', 'share', 'applications', 'family-command-center.desktop'),
  );
  for (const entry of ['family-command-center-settings.desktop', 'family-command-center-tray.desktop']) {
    copyFileSync(path.join(projectRoot, 'linux', entry), path.join(appimageDir, 'usr', 'share', 'applications', entry));
  }
  copyFileSync(iconSource, path.join(appimageDir, 'family-command-center.png'));
  copyFileSync(iconSource, path.join(appimageDir, '.DirIcon'));
  copyFileSync(iconSource, path.join(appimageDir, 'usr', 'share', 'icons', 'hicolor', '512x512', 'apps', 'family-command-center.png'));

  const tool = await ensureAppImageTool();
  const output = path.join(releaseDir, `family-command-center-${version}-x86_64.AppImage`);
  rmSync(output, { force: true });
  run(tool, ['--no-appstream', appimageDir, output], {
    env: {
      ...process.env,
      ARCH: 'x86_64',
      VERSION: version,
      // Work even where the AppImage FUSE helper is unavailable.
      APPIMAGE_EXTRACT_AND_RUN: '1',
    },
  });
  chmodSync(output, 0o755);
  return output;
};

const flatpakRuntime = () => {
  const probe = spawnSync('flatpak', ['list', '--runtime', '--columns=application,branch,arch'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) return undefined;
  const branches = probe.stdout
    .split('\n')
    .map((line) => line.split('\t'))
    .filter(([name, , arch]) => name === 'org.freedesktop.Platform' && arch === 'x86_64')
    .map(([, branch]) => branch)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  return branches[0];
};

const buildFlatpak = () => {
  const branch = flatpakRuntime();
  if (!branch) {
    console.log('==> Skipping Flatpak: no x86_64 org.freedesktop.Platform runtime is installed');
    console.log('    Install it with: flatpak install --user flathub org.freedesktop.Platform//25.08');
    return undefined;
  }

  console.log(`==> Building the Flatpak bundle (runtime ${branch})`);
  const flatpakDir = path.join(workDir, 'flatpak');
  rmSync(flatpakDir, { recursive: true, force: true });
  const files = path.join(flatpakDir, 'files');
  for (const dir of [
    path.join(files, 'bin'),
    path.join(files, 'libexec', 'family-command-center'),
    path.join(files, 'share', 'applications'),
    path.join(files, 'share', 'icons', 'hicolor', '512x512', 'apps'),
  ]) {
    mkdirSync(dir, { recursive: true });
  }

  cpSync(app, path.join(files, 'share', 'family-command-center'), { recursive: true });
  copyFileSync(node, path.join(files, 'bin', 'node'));
  chmodSync(path.join(files, 'bin', 'node'), 0o755);

  const launcher = path.join(files, 'libexec', 'family-command-center', 'launcher.sh');
  copyFileSync(path.join(projectRoot, 'linux', 'launcher.sh'), launcher);
  chmodSync(launcher, 0o755);

  const wrapper = path.join(files, 'bin', 'family-command-center');
  copyFileSync(path.join(projectRoot, 'linux', 'flatpak', 'family-command-center-wrapper.sh'), wrapper);
  chmodSync(wrapper, 0o755);

  copyFileSync(
    path.join(projectRoot, 'linux', 'flatpak', 'org.familycommandcenter.FamilyCommandCenter.desktop'),
    path.join(files, 'share', 'applications', 'org.familycommandcenter.FamilyCommandCenter.desktop'),
  );
  copyFileSync(
    iconSource,
    path.join(files, 'share', 'icons', 'hicolor', '512x512', 'apps', 'org.familycommandcenter.FamilyCommandCenter.png'),
  );

  const id = 'org.familycommandcenter.FamilyCommandCenter';
  writeFileSync(
    path.join(flatpakDir, 'metadata'),
    `[Application]\nname=${id}\nruntime=org.freedesktop.Platform/x86_64/${branch}\ncommand=family-command-center\n\n[Context]\nshared=network;\nsockets=fallback-x11;wayland;\ntalk-name=org.freedesktop.portal.Desktop;\n`,
  );

  run('flatpak', [
    'build-finish',
    flatpakDir,
    '--command=family-command-center',
    '--share=network',
    '--socket=fallback-x11',
    '--socket=wayland',
    '--talk-name=org.freedesktop.portal.Desktop',
  ], { stdio: 'inherit' });

  const repo = path.join(workDir, 'flatpak-repo');
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(repo, { recursive: true });
  run('flatpak', ['build-export', '--arch=x86_64', repo, flatpakDir, 'stable'], { stdio: 'inherit' });

  const output = path.join(releaseDir, `family-command-center-${version}-x86_64.flatpak`);
  rmSync(output, { force: true });
  run('flatpak', ['build-bundle', repo, output, id, 'stable'], { stdio: 'inherit' });
  return output;
};

const built = [];
if (!onlyFlatpak && !skipAppImage) built.push(await buildAppImage());
if (!onlyAppImage && !skipFlatpak) {
  const flatpak = buildFlatpak();
  if (flatpak) built.push(flatpak);
}

console.log('\nLinux desktop packages:');
for (const file of built) {
  console.log(`  ${path.basename(file)}  ${(statSync(file).size / 1024 / 1024).toFixed(1)} MB`);
}
