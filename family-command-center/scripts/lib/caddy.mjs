import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { projectRoot } from './config.mjs';

export const CADDY_VERSION = process.env.FCC_CADDY_VERSION ?? '2.11.9';

const OS_NAMES = {
  linux: 'linux',
  win32: 'windows',
  darwin: 'mac',
};
const ARCH_NAMES = {
  x64: 'amd64',
  arm64: 'arm64',
};

export function caddyAssetName(platform, arch, version = CADDY_VERSION) {
  const os = OS_NAMES[platform];
  const cpu = ARCH_NAMES[arch];
  if (!os || !cpu) throw new Error(`No Caddy build is available for ${platform}-${arch}`);
  const extension = platform === 'win32' ? 'zip' : 'tar.gz';
  return `caddy_${version}_${os}_${cpu}.${extension}`;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: projectRoot, encoding: 'utf8', ...options });
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} failed: ${(result.stderr || result.stdout || result.error?.message || '').trim()}`,
    );
  }
  return result;
}

/**
 * Returns an official, checksum-verified Caddy binary for one target platform.
 * The binary is cached under .temp so packaging does not re-download it.
 */
export async function ensureCaddy(platform = process.platform, arch = process.arch) {
  const asset = caddyAssetName(platform, arch);
  const cacheRoot = process.env.FCC_CADDY_CACHE
    ? path.resolve(process.env.FCC_CADDY_CACHE)
    : path.join(projectRoot, '.temp', 'caddy');
  const target = path.join(cacheRoot, CADDY_VERSION, `${platform}-${arch}`);
  const binaryName = platform === 'win32' ? 'caddy.exe' : 'caddy';
  const binary = path.join(target, binaryName);
  const license = path.join(target, 'LICENSE');

  if (existsSync(binary) && existsSync(license)) return { binary, license, version: CADDY_VERSION, asset };

  mkdirSync(target, { recursive: true });
  const archive = path.join(target, asset);
  const releaseFile = path.join(cacheRoot, CADDY_VERSION, 'release.json');
  const checksums = path.join(cacheRoot, CADDY_VERSION, `caddy_${CADDY_VERSION}_checksums.txt`);
  const base = `https://github.com/caddyserver/caddy/releases/download/v${CADDY_VERSION}`;

  // GitHub's release API exposes the SHA-256 digest of the exact asset it
  // serves. Prefer it over the signed checksum list: Caddy has occasionally
  // re-uploaded a v2.11.x asset while leaving the list with the old hash.
  let expected = '';
  if (!existsSync(releaseFile)) {
    console.log(`==> Fetching Caddy ${CADDY_VERSION} release metadata`);
    const response = await fetch(`https://api.github.com/repos/caddyserver/caddy/releases/tags/v${CADDY_VERSION}`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'family-command-center-build' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} fetching Caddy release metadata`);
    writeFileSync(releaseFile, Buffer.from(await response.arrayBuffer()));
  }
  try {
    const release = JSON.parse(readFileSync(releaseFile, 'utf8'));
    const digest = release.assets?.find((entry) => entry.name === asset)?.digest;
    if (typeof digest === 'string' && digest.startsWith('sha256:')) expected = digest.slice('sha256:'.length);
  } catch {
    // Fall back to the signed checksum list below.
  }

  if (!expected) {
    if (!existsSync(checksums)) {
      console.log(`==> Fetching Caddy ${CADDY_VERSION} checksums`);
      const response = await fetch(`${base}/caddy_${CADDY_VERSION}_checksums.txt`);
      if (!response.ok) throw new Error(`HTTP ${response.status} fetching Caddy checksums`);
      writeFileSync(checksums, Buffer.from(await response.arrayBuffer()));
    }
    const line = readFileSync(checksums, 'utf8')
      .split('\n')
      .find((entry) => entry.trim().endsWith(`  ${asset}`) || entry.trim().endsWith(` *${asset}`));
    if (!line) throw new Error(`Caddy ${CADDY_VERSION} did not publish a checksum for ${asset}`);
    expected = line.trim().split(/\s+/)[0];
  }

  if (!existsSync(archive)) {
    console.log(`==> Fetching Caddy ${CADDY_VERSION} for ${platform}-${arch}`);
    const response = await fetch(`${base}/${asset}`);
    if (!response.ok) throw new Error(`HTTP ${response.status} fetching ${asset}`);
    writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
  }

  const actual = createHash('sha256').update(readFileSync(archive)).digest('hex');
  if (actual !== expected) {
    rmSync(archive, { force: true });
    throw new Error(`Caddy ${asset} checksum did not match (expected ${expected}, got ${actual})`);
  }

  rmSync(binary, { force: true });
  rmSync(license, { force: true });
  if (archive.endsWith('.zip')) {
    run('unzip', ['-q', '-o', archive, '-d', target]);
  } else {
    run('tar', ['-xzf', archive, '-C', target]);
  }
  if (!existsSync(binary)) throw new Error(`Caddy ${asset} did not contain ${binaryName}`);
  if (!existsSync(license)) throw new Error(`Caddy ${asset} did not contain its LICENSE; refusing to package it without terms.`);
  chmodSync(binary, 0o755);
  return { binary, license: existsSync(license) ? license : null, version: CADDY_VERSION, asset };
}
