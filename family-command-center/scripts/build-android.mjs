#!/usr/bin/env node
/**
 * Builds the Android sideload package.
 *
 *   ANDROID_SDK_ROOT=$HOME/Android/Sdk node scripts/build-android.mjs
 *   node scripts/build-android.mjs --sdk /opt/android-sdk
 *
 * The app is a thin WebView shell around the same household web app the browser
 * and TV load; it asks for the server address once and stores it on the device.
 * Output: android/build/family-command-center.apk, signed with a local debug key
 * so it can be sideloaded. Shipping through a store needs your own release key.
 *
 * Needs a JDK 17+ and an Android SDK with Build-Tools and Platform 34+ (newer
 * installed versions are detected automatically):
 *   sdkmanager "platforms;android-34" "build-tools;34.0.0"
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { projectRoot } from './lib/config.mjs';
import { findAndroidSdk } from './lib/android-sdk.mjs';

const args = process.argv.slice(2);
const television = args.includes('--tv');
const flag = (name) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};

const sdk = findAndroidSdk(flag('sdk'), projectRoot);
if (!sdk) {
  console.error('Android SDK not found. In Android Studio, open SDK Manager and install a Platform and Build-Tools (34 or newer).');
  console.error('Then pass its path with --sdk, or set ANDROID_SDK_ROOT. For example:');
  console.error('  node scripts/build-android.mjs --sdk "$HOME/Android/Sdk"');
  process.exit(1);
}

const dirNames = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name) : []);
const newest = (a, b) => b.localeCompare(a, undefined, { numeric: true });
const requestedBuildTools = flag('build-tools');
const buildToolsVersion = requestedBuildTools ?? dirNames(path.join(sdk, 'build-tools')).filter((name) => /^\d+\.\d+\.\d+$/.test(name)).sort(newest)[0];
const requestedPlatform = flag('platform');
const platformVersion = requestedPlatform ?? dirNames(path.join(sdk, 'platforms')).map((name) => /^android-(\d+)$/.exec(name)?.[1]).filter(Boolean).map(Number).sort((a, b) => b - a)[0];
if (!buildToolsVersion || !platformVersion) {
  console.error('No Android Build-Tools or Platform found. Install at least build-tools;34.0.0 and platforms;android-34:');
  console.error('  sdkmanager "platforms;android-34" "build-tools;34.0.0"');
  process.exit(1);
}
const buildTools = path.join(sdk, 'build-tools', buildToolsVersion);
const androidJar = path.join(sdk, 'platforms', `android-${platformVersion}`, 'android.jar');
const aapt2 = path.join(buildTools, 'aapt2');
const d8 = path.join(buildTools, 'd8');
const zipalign = path.join(buildTools, 'zipalign');
const apksigner = path.join(buildTools, 'apksigner');
for (const tool of [aapt2, d8, zipalign, apksigner, androidJar]) {
  if (!existsSync(tool)) {
    console.error(`Missing ${tool}. Install a Build-Tools and Platform (34 or newer) with sdkmanager.`);
    process.exit(1);
  }
}

const javaHome = process.env.JAVA_HOME ?? '';
const javaBin = javaHome ? path.join(javaHome, 'bin') : '';
const env = { ...process.env, PATH: javaBin ? `${javaBin}${path.delimiter}${process.env.PATH}` : process.env.PATH };
const probes = { java: ['-version'], javac: ['-version'], jar: ['--version'], keytool: ['-help'], zip: ['-v'] };
for (const [tool, probe] of Object.entries(probes)) {
  const found = spawnSync(tool, probe, { env, encoding: 'utf8' });
  if (found.error) {
    console.error(`Missing ${tool}. Install a JDK 17+ and make sure it is on PATH (or set JAVA_HOME).`);
    process.exit(1);
  }
}

const pkg = JSON.parse(readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
const version = pkg.version ?? '0.4.0';
const [major = 0, minor = 0, patch = 0] = String(version).split('.').map((part) => Number(part) || 0);
const versionCode = major * 10000 + minor * 100 + patch;

const sourceDir = path.join(projectRoot, 'android');
const qrVersion = '3.5.4';
const qrHash = '71de5d89341b5fcf5dd89da7f44e84d825d0e084cdf3ec77c9abe26b0f0ceb13';
const dependencyDir = path.join(projectRoot, '.temp', 'android-deps');
mkdirSync(dependencyDir, { recursive: true });
const qrJar = path.join(dependencyDir, `core-${qrVersion}.jar`);
if (!existsSync(qrJar)) {
  console.log('==> Downloading the pinned local QR decoder');
  const response = await fetch(`https://repo.maven.apache.org/maven2/com/google/zxing/core/${qrVersion}/core-${qrVersion}.jar`);
  if (!response.ok) throw new Error(`QR decoder download failed: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== qrHash) throw new Error('QR decoder checksum mismatch');
  writeFileSync(qrJar, bytes);
}
if (createHash('sha256').update(readFileSync(qrJar)).digest('hex') !== qrHash) throw new Error('Cached QR decoder checksum mismatch');
const outDir = path.join(sourceDir, television ? 'build-google-tv' : 'build');
const resDir = path.join(outDir, 'res');
const assetsDir = path.join(outDir, 'assets');
const classesDir = path.join(outDir, 'classes');
const genDir = path.join(outDir, 'gen');
const dexDir = path.join(outDir, 'dex');
for (const dir of [outDir, classesDir, genDir, dexDir, path.join(resDir, 'mipmap-xxxhdpi')]) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}
rmSync(assetsDir, { recursive: true, force: true });
mkdirSync(assetsDir, { recursive: true });

// aapt2 link does not reliably override version attributes that are already
// present in the manifest. Stamp the release version into a generated copy so
// the APK metadata cannot drift from package.json.
const sourceManifest = path.join(sourceDir, television ? 'tv/AndroidManifest.xml' : 'AndroidManifest.xml');
const manifest = path.join(outDir, 'AndroidManifest.xml');
writeFileSync(
  manifest,
  readFileSync(sourceManifest, 'utf8')
    .replace(/android:versionCode="[^"]*"/, `android:versionCode="${versionCode}"`)
    .replace(/android:versionName="[^"]*"/, `android:versionName="${version}"`),
);

const icon = path.join(projectRoot, 'web', 'public', 'icons', 'icon-192.png');
if (!existsSync(icon)) {
  console.error(`Missing ${icon}. Run: node scripts/make-icons.mjs`);
  process.exit(1);
}
copyFileSync(icon, path.join(resDir, 'mipmap-xxxhdpi', 'ic_launcher.png'));
copyFileSync(icon, path.join(assetsDir, 'icon.png'));
copyFileSync(path.join(sourceDir, 'assets', 'setup.html'), path.join(assetsDir, 'setup.html'));
copyFileSync(path.join(sourceDir, 'assets', 'tv-setup.html'), path.join(assetsDir, 'tv-setup.html'));
if (television) cpSync(path.join(sourceDir, 'tv', 'res'), resDir, { recursive: true });
copyFileSync(path.join(projectRoot, 'docs', 'licenses', 'zxing.txt'), path.join(assetsDir, 'zxing-LICENSE.txt'));

const run = (command, commandArgs, options = {}) => {
  const result = spawnSync(command, commandArgs, { env, encoding: 'utf8', ...options });
  if (result.status !== 0) {
    console.error(`\n${path.basename(command)} failed:`);
    console.error(result.stderr || result.stdout || result.error?.message || '');
    process.exit(1);
  }
  return result;
};

console.log('==> Compiling resources');
const compiled = path.join(outDir, 'compiled.zip');
run(aapt2, ['compile', '--dir', resDir, '-o', compiled]);

console.log('==> Linking the APK');
const unsigned = path.join(outDir, 'unsigned.apk');
run(aapt2, [
  'link',
  '-o', unsigned,
  '-I', androidJar,
  '--manifest', manifest,
  '-A', assetsDir,
  '--java', genDir,
  '--min-sdk-version', '24',
  '--target-sdk-version', '34',
  '--version-code', String(versionCode),
  '--version-name', version,
  compiled,
]);

console.log('==> Compiling Java');
const sources = [];
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith('.java')) sources.push(full);
  }
};
walk(path.join(sourceDir, 'src'));
walk(genDir);
run('javac', ['-source', '8', '-target', '8', '-classpath', [androidJar, qrJar].join(path.delimiter), '-d', classesDir, ...sources]);

console.log('==> Dexing');
run('jar', ['cf', path.join(outDir, 'classes.jar'), '-C', classesDir, '.']);
run(d8, ['--release', '--lib', androidJar, '--min-api', '24', '--output', dexDir, path.join(outDir, 'classes.jar'), qrJar]);
run('zip', ['-qj', unsigned, path.join(dexDir, 'classes.dex')]);

console.log('==> Aligning and signing');
const aligned = path.join(outDir, 'aligned.apk');
run(zipalign, ['-f', '4', unsigned, aligned]);

// Keep one debug key across builds: regenerating it would make each APK
// uninstallable over the previous one. ~/.android/debug.keystore is the
// standard location shared with Android Studio.
const keystore = process.env.FCC_ANDROID_KEYSTORE ?? path.join(os.homedir(), '.android', 'debug.keystore');
mkdirSync(path.dirname(keystore), { recursive: true });
if (!existsSync(keystore)) {
  run('keytool', [
    '-genkeypair',
    '-keystore', keystore,
    '-storepass', 'android',
    '-keypass', 'android',
    '-alias', 'androiddebugkey',
    '-dname', 'CN=Android Debug,O=Android,C=US',
    '-keyalg', 'RSA',
    '-keysize', '2048',
    '-validity', '10000',
  ]);
}

const apk = path.join(outDir, television ? 'family-command-center-google-tv.apk' : 'family-command-center.apk');
run(apksigner, [
  'sign',
  '--ks', keystore,
  '--ks-pass', 'pass:android',
  '--key-pass', 'pass:android',
  '--out', apk,
  aligned,
]);
run(apksigner, ['verify', '--print-certs', apk]);
rmSync(unsigned, { force: true });
rmSync(aligned, { force: true });

const size = statSync(apk).size;
writeFileSync(
  path.join(outDir, 'build-info.json'),
  `${JSON.stringify({ version, versionCode, platform: television ? 'google-tv' : 'android', applicationId: television ? 'com.familycommandcenter.tv' : 'com.familycommandcenter.app', apk, bytes: size, builtAt: new Date().toISOString(), sdk }, null, 2)}\n`,
);
console.log(`\nBuilt ${apk} (${(size / 1024).toFixed(0)} kB, version ${version} / ${versionCode})`);
console.log(`Sideload it with: adb install -r ${television ? 'android/build-google-tv/family-command-center-google-tv.apk' : 'android/build/family-command-center.apk'}`);
