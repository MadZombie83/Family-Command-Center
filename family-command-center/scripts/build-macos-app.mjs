#!/usr/bin/env node
/**
 * Builds a double-click macOS application bundle with Node included.
 *
 *   node scripts/build-macos-app.mjs
 *
 * Output: <release>/family-command-center-<version>-macos-universal.zip.
 * `npm run package` uses release/<version>/.
 * The app contains both Intel and Apple Silicon Node runtimes; the launcher
 * chooses the matching one at startup. It is unsigned, so Gatekeeper may ask
 * the user to right-click Open the first time.
 */
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
const appSource = path.resolve(flag('app-dir', path.join(projectRoot, '.temp', 'release-stage')));
const releaseDir = path.resolve(flag('release', path.join(projectRoot, 'release')));
const cacheDir = path.join(projectRoot, '.temp', 'macos-bundle');
const nodeVersion = process.env.FCC_NODE_VERSION ?? '22.23.5';
const work = path.join(projectRoot, '.temp', 'macos-app');
const appName = 'Family Command Center.app';
const appPath = path.join(work, appName);
const output = path.join(releaseDir, `family-command-center-${version}-macos-universal.zip`);

if (!existsSync(path.join(appSource, 'dist', 'server', 'index.js'))) {
  console.error(`No built server in ${appSource}; run npm run build or omit --app-dir.`);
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

const download = async (url, destination) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  writeFileSync(destination, Buffer.from(await response.arrayBuffer()));
};

async function ensureNode(arch) {
  const explicit = flag(arch, '');
  if (explicit) {
    const candidate = path.resolve(explicit);
    if (!existsSync(candidate)) {
      console.error(`Node binary for ${arch} not found: ${candidate}`);
      process.exit(1);
    }
    return candidate;
  }

  mkdirSync(cacheDir, { recursive: true });
  const archiveName = `node-v${nodeVersion}-darwin-${arch}.tar.gz`;
  const archive = path.join(cacheDir, archiveName);
  if (!existsSync(archive)) {
    console.log(`==> Fetching Node.js ${nodeVersion} for macOS ${arch}`);
    const base = `https://nodejs.org/dist/v${nodeVersion}`;
    const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text();
    const line = sums.split('\n').find((entry) => entry.trim().endsWith(`  ${archiveName}`));
    if (!line) throw new Error(`Could not find ${archiveName} in Node's checksums`);
    const [expected] = line.trim().split(/\s+/);
    await download(`${base}/${archiveName}`, archive);
    const actual = createHash('sha256').update(readFileSync(archive)).digest('hex');
    if (actual !== expected) throw new Error(`Node.js ${arch} download checksum did not match`);
  }
  const extracted = path.join(cacheDir, `node-v${nodeVersion}-darwin-${arch}`);
  if (!existsSync(path.join(extracted, 'bin', 'node'))) {
    rmSync(extracted, { recursive: true, force: true });
    run('tar', ['-xzf', archive, '-C', cacheDir]);
  }
  const found = path.join(extracted, 'bin', 'node');
  if (!existsSync(found)) throw new Error(`The Node.js ${arch} archive did not contain bin/node`);
  return found;
}

const nodeX64 = await ensureNode('x64');
const nodeArm64 = await ensureNode('arm64');
const caddyX64 = await ensureCaddy('darwin', 'x64');
const caddyArm64 = await ensureCaddy('darwin', 'arm64');

rmSync(work, { recursive: true, force: true });
const contents = path.join(appPath, 'Contents');
const macos = path.join(contents, 'MacOS');
const resources = path.join(contents, 'Resources');
mkdirSync(macos, { recursive: true });
mkdirSync(resources, { recursive: true });

cpSync(appSource, path.join(resources, 'app'), { recursive: true });
copyNodeLicense(nodeX64, path.join(resources, 'app', 'docs', 'licenses'));
copyNodeLicense(nodeArm64, path.join(resources, 'app', 'docs', 'licenses', 'node-arm64'));
rmSync(path.join(resources, 'app', 'caddy'), { recursive: true, force: true });
mkdirSync(path.join(resources, 'app', 'caddy'), { recursive: true });
cpSync(caddyX64.binary, path.join(resources, 'app', 'caddy', 'caddy-x64'));
cpSync(caddyArm64.binary, path.join(resources, 'app', 'caddy', 'caddy-arm64'));
chmodSync(path.join(resources, 'app', 'caddy', 'caddy-x64'), 0o755);
chmodSync(path.join(resources, 'app', 'caddy', 'caddy-arm64'), 0o755);
if (caddyX64.license) cpSync(caddyX64.license, path.join(resources, 'app', 'caddy', 'LICENSE'));
cpSync(nodeX64, path.join(resources, 'node-x64'));
cpSync(nodeArm64, path.join(resources, 'node-arm64'));
chmodSync(path.join(resources, 'node-x64'), 0o755);
chmodSync(path.join(resources, 'node-arm64'), 0o755);

const launcher = path.join(macos, 'Family Command Center');
writeFileSync(
  launcher,
  `#!/bin/sh
set -eu
umask 077
HERE="$(cd "$(dirname "$0")/../Resources" && pwd)"
APP="$HERE/app"
DATA="$HOME/Library/Application Support/Family Command Center"
case "$(uname -m)" in
  arm64) NODE="$HERE/node-arm64" ;;
  x86_64) NODE="$HERE/node-x64" ;;
  *) echo "Unsupported Mac architecture: $(uname -m)" >&2; exit 1 ;;
esac

mkdir -p "$DATA/logs"
chmod 700 "$DATA" "$DATA/logs" 2>/dev/null || true
if [ -f "$DATA/https.env" ]; then
  set -a
  . "$DATA/https.env"
  set +a
fi
OPEN_URL="http://localhost:8123"

if curl -fsS --max-time 1 http://127.0.0.1:8123/api/health >/dev/null 2>&1; then
  open "$OPEN_URL"
  exit 0
fi

if [ -f "$APP/dist/server/supervisor.js" ]; then
  FCC_ROOT="$APP" FCC_PORT=8123 FCC_DATA_DIR="$DATA" FCC_CONTROL_PORT=8124 "$NODE" "$APP/dist/server/supervisor.js" >>"$DATA/logs/server.log" 2>&1 &
else
  FCC_ROOT="$APP" FCC_PORT=8123 FCC_DATA_DIR="$DATA" "$NODE" "$APP/dist/server/index.js" >>"$DATA/logs/server.log" 2>&1 &
fi
PID=$!
i=0
while [ "$i" -lt 30 ]; do
  if curl -fsS --max-time 1 http://127.0.0.1:8123/api/health >/dev/null 2>&1; then
    break
  fi
  sleep 0.3
  i=$((i + 1))
done
open "$OPEN_URL"
wait "$PID"
`,
  { mode: 0o755 },
);
chmodSync(launcher, 0o755);

writeFileSync(
  path.join(contents, 'Info.plist'),
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleDisplayName</key><string>Family Command Center</string>
  <key>CFBundleExecutable</key><string>Family Command Center</string>
  <key>CFBundleIdentifier</key><string>org.familycommandcenter.FamilyCommandCenter</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>Family Command Center</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${version}</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
`,
);

mkdirSync(releaseDir, { recursive: true });
rmSync(output, { force: true });
run('zip', ['-qry', output, appName], { cwd: work });
console.log(`Built ${output} (${(statSync(output).size / 1024 / 1024).toFixed(1)} MB)`);
