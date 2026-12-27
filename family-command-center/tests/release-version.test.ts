import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The version is owned by package.json and stamped by the build scripts. The
// manifests and docs below are written by hand, so they drifted before
// (Android 800/0.8.0 and the Tizen widget 0.8.0 while the package was 0.8.15).
// Keep them tied to the release instead of trusting the next bump.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
const { version } = JSON.parse(read('package.json')) as { version: string };
const [major = 0, minor = 0, patch = 0] = version.split('.').map((part) => Number(part) || 0);
const versionCode = String(major * 10000 + minor * 100 + patch);

const captured = (source: string, pattern: RegExp, file: string) => {
  const value = pattern.exec(source)?.[1];
  assert.ok(value, `${file} no longer contains the version field this test reads`);
  return value;
};

test('the lockfile and the Windows installer default carry the package version', () => {
  const lock = JSON.parse(read('package-lock.json')) as {
    version: string;
    packages: Record<string, { version?: string }>;
  };
  assert.equal(lock.version, version, 'package-lock.json top-level version');
  assert.equal(lock.packages['']?.version, version, 'package-lock.json root package version');
  assert.equal(
    captured(read('windows/installer.nsi'), /!ifndef VERSION\n\s+!define VERSION "([^"]+)"/, 'windows/installer.nsi'),
    version,
    'windows/installer.nsi fallback VERSION',
  );
});

test('the Android, Tizen, Roku and FCC OS manifests carry the package version', () => {
  const android = read('android/AndroidManifest.xml');
  assert.equal(
    captured(android, /android:versionName="([^"]+)"/, 'android/AndroidManifest.xml'),
    version,
    'android:versionName',
  );
  assert.equal(
    captured(android, /android:versionCode="([^"]+)"/, 'android/AndroidManifest.xml'),
    versionCode,
    'android:versionCode',
  );
  const googleTv = read('android/tv/AndroidManifest.xml');
  assert.equal(
    captured(googleTv, /android:versionName="([^"]+)"/, 'android/tv/AndroidManifest.xml'),
    version,
    'Google TV android:versionName',
  );
  assert.equal(
    captured(googleTv, /android:versionCode="([^"]+)"/, 'android/tv/AndroidManifest.xml'),
    versionCode,
    'Google TV android:versionCode',
  );
  assert.equal(
    captured(read('tizen/config.xml'), /\/tv" version="([^"]+)"/, 'tizen/config.xml'),
    version,
    'Tizen widget version',
  );
  const roku = read('roku/manifest');
  assert.equal(captured(roku, /^major_version=(\d+)$/m, 'roku/manifest'), String(major), 'Roku major_version');
  assert.equal(captured(roku, /^minor_version=(\d+)$/m, 'roku/manifest'), String(minor), 'Roku minor_version');
  assert.equal(captured(roku, /^build_version=(\d+)$/m, 'roku/manifest'), String(patch), 'Roku build_version');
  assert.equal(
    (JSON.parse(read('platform/fcc-os/platform.json')) as { version: string }).version,
    version,
    'FCC OS platform.json version',
  );
});

test('the documentation names the package version as the current release', () => {
  assert.equal(
    captured(read('docs/RELEASE_NOTES.md'), /^# (\d+\.\d+\.\d+)$/m, 'docs/RELEASE_NOTES.md'),
    version,
    'docs/RELEASE_NOTES.md latest heading',
  );
  for (const file of ['README.md', 'docs/INSTALL.md', 'docs/TV.md']) {
    assert.equal(
      captured(read(file), /Current release: \*\*([^*]+)\*\*/, file),
      version,
      `${file} current release`,
    );
  }
  for (const file of [
    'docs/DEVELOPMENT_STATUS.md',
    'docs/FEATURE_REVIEW.md',
    'docs/PUBLIC_ACCESS_AUDIT.md',
    'docs/DISPLAY_EXPANSION_AUDIT.md',
  ]) {
    assert.equal(
      captured(read(file), /## Current status \(([^,]+),/, file),
      version,
      `${file} current status`,
    );
  }
  assert.equal(
    captured(read('platform/fcc-os/README.md'), /so both are ([0-9]+\.[0-9]+\.[0-9]+)/, 'platform/fcc-os/README.md'),
    version,
    'FCC OS README platform version',
  );
  assert.equal(
    captured(read('platform/fcc-os/docs/AUDIT_AND_PLAN.md'), /both versioned ([0-9.]+) today/, 'platform/fcc-os/docs/AUDIT_AND_PLAN.md'),
    version,
    'FCC OS audit plan version',
  );
});
