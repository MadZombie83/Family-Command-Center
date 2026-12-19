#!/usr/bin/env node
/**
 * Builds the Android sideload package.
 *
 *   ANDROID_SDK_ROOT=$HOME/Android/Sdk node scripts/build-android.mjs
 *   node scripts/build-android.mjs --sdk /opt/android-sdk
 *   node scripts/build-android.mjs --fire-tv --release
 *
 * The app is a thin WebView shell around the same household web app the browser
 * and TV load; it asks for the server address once and stores it on the device.
 * Output: android/build/family-command-center.apk, signed with a local debug key
 * so it can be sideloaded. Shipping through a store needs your own release key:
 * pass --release and set FCC_ANDROID_KEYSTORE, FCC_ANDROID_STORE_PASS and
 * FCC_ANDROID_KEY_ALIAS (and optionally FCC_ANDROID_KEY_PASS).
 *
 * Flavors: --fire-tablet for an Amazon tablet APK, --fire-tv for an Amazon Fire
 * TV APK. Fire TV uses minSdk 22 so Fire OS 5 televisions can install it; the
 * same WebView shell and TV activity are used. --tv remains Google TV.
 *
 * Needs a JDK 17+ and an Android SDK with Build-Tools and Platform 34+ (newer
 * versions, JAVA_HOME, and .tools/android-sdk plus .tools/jdk17 are found
 * automatically):
 *   sdkmanager "platforms;android-34" "build-tools;34.0.0"
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { projectRoot } from './lib/config.mjs';
import { findAndroidSdk } from './lib/android-sdk.mjs';
import { findJdk } from './lib/jdk.mjs';

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};
const fireTv = args.includes('--fire-tv');
const fireTablet = args.includes('--fire-tablet');
const googleTv = args.includes('--tv');
const release = args.includes('--release');
if ([googleTv, fireTv, fireTablet].filter(Boolean).length > 1) {
  console.error('Choose one flavor: --tv, --fire-tv or --fire-tablet.');
  process.exit(1);
}
const television = googleTv || fireTv;
const flavor = fireTv
  ? {
      id: 'fire-tv',
      television: true,
      buildDir: 'build-fire-tv',
      apk: 'family-command-center-fire-tv.apk',
      platform: 'fire-tv',
      applicationId: 'com.familycommandcenter.tv',
      minSdk: 22,
    }
  : television
    ? {
        id: 'google-tv',
        television: true,
        buildDir: 'build-google-tv',
        apk: 'family-command-center-google-tv.apk',
        platform: 'google-tv',
        applicationId: 'com.familycommandcenter.tv',
        minSdk: 24,
      }
    : fireTablet
      ? {
          id: 'fire-tablet',
          television: false,
          buildDir: 'build-fire-tablet',
          apk: 'family-command-center-fire-tablet.apk',
          platform: 'fire-tablet',
          applicationId: 'com.familycommandcenter.app',
          minSdk: 24,
        }
      : {
          id: 'android',
          television: false,
          buildDir: 'build',
          apk: 'family-command-center.apk',
          platform: 'android',
          applicationId: 'com.familycommandcenter.app',
          minSdk: 24,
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

const javaHome = findJdk(flag('jdk'), projectRoot);
const javaBin = javaHome ? path.join(javaHome, 'bin') : '';
const env = {
  ...process.env,
  ...(javaHome ? { JAVA_HOME: javaHome } : {}),
  PATH: javaBin ? `${javaBin}${path.delimiter}${process.env.PATH}` : process.env.PATH,
};
const probes = { java: ['-version'], javac: ['-version'], jar: ['--version'], keytool: ['-help'], zip: ['-v'] };
for (const [tool, probe] of Object.entries(probes)) {
  const found = spawnSync(tool, probe, { env, encoding: 'utf8' });
  if (found.error) {
    console.error(`Missing ${tool}. Install a JDK 17+ and make sure it is on PATH (or set JAVA_HOME; .tools/jdk17 is also checked).`);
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
const outDir = path.join(sourceDir, flavor.buildDir);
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
const sourceManifest = path.join(sourceDir, flavor.television ? 'tv/AndroidManifest.xml' : 'AndroidManifest.xml');
const manifest = path.join(outDir, 'AndroidManifest.xml');
writeFileSync(
  manifest,
  readFileSync(sourceManifest, 'utf8')
    .replace(/android:versionCode="[^"]*"/, `android:versionCode="${versionCode}"`)
    .replace(/android:versionName="[^"]*"/, `android:versionName="${version}"`)
    .replace(/android:minSdkVersion="[^"]*"/, `android:minSdkVersion="${flavor.minSdk}"`),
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
if (flavor.television) cpSync(path.join(sourceDir, 'tv', 'res'), resDir, { recursive: true });
copyFileSync(path.join(projectRoot, 'docs', 'licenses', 'zxing.txt'), path.join(assetsDir, 'zxing-LICENSE.txt'));
copyFileSync(path.join(projectRoot, 'LICENSE.txt'), path.join(assetsDir, 'LICENSE.txt'));
copyFileSync(path.join(projectRoot, 'THIRD_PARTY_NOTICES.md'), path.join(assetsDir, 'THIRD_PARTY_NOTICES.md'));
cpSync(path.join(projectRoot, 'docs', 'licenses'), path.join(assetsDir, 'licenses'), { recursive: true });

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
  '--min-sdk-version', String(flavor.minSdk),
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
run(d8, ['--release', '--lib', androidJar, '--min-api', String(flavor.minSdk), '--output', dexDir, path.join(outDir, 'classes.jar'), qrJar]);
run('zip', ['-qj', unsigned, path.join(dexDir, 'classes.dex')]);

console.log('==> Aligning and signing');
const aligned = path.join(outDir, 'aligned.apk');
run(zipalign, ['-f', '4', unsigned, aligned]);

// A store build must use the owner's release key. The debug key is only for
// sideloading; it is kept stable so an APK installs over the previous one.
const configuredKeystore = flag('keystore') ?? process.env.FCC_ANDROID_KEYSTORE;
const keystore = configuredKeystore ?? path.join(os.homedir(), '.android', 'debug.keystore');
const storePassword = release
  ? flag('store-password') ?? process.env.FCC_ANDROID_STORE_PASS
  : 'android';
const keyAlias = release
  ? flag('key-alias') ?? process.env.FCC_ANDROID_KEY_ALIAS
  : process.env.FCC_ANDROID_KEY_ALIAS ?? 'androiddebugkey';
const keyPassword = release
  ? flag('key-password') ?? process.env.FCC_ANDROID_KEY_PASS ?? storePassword
  : process.env.FCC_ANDROID_KEY_PASS ?? 'android';
if (release && (!configuredKeystore || !storePassword || !keyAlias)) {
  console.error('A store build needs a release key. Set:');
  console.error('  FCC_ANDROID_KEYSTORE=/path/to/release.keystore');
  console.error('  FCC_ANDROID_STORE_PASS=...');
  console.error('  FCC_ANDROID_KEY_ALIAS=...');
  console.error('  FCC_ANDROID_KEY_PASS=...   # optional when it matches the store password');
  console.error('Do not commit the keystore or its passwords.');
  process.exit(1);
}
if (release && !existsSync(keystore)) {
  console.error(`Release keystore not found: ${keystore}`);
  process.exit(1);
}
mkdirSync(path.dirname(keystore), { recursive: true });
if (!release && !existsSync(keystore)) {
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

const apk = path.join(outDir, flavor.apk);
run(apksigner, [
  'sign',
  '--ks', keystore,
  '--ks-key-alias', keyAlias,
  '--ks-pass', 'env:FCC_SIGN_STORE_PASSWORD',
  '--key-pass', 'env:FCC_SIGN_KEY_PASSWORD',
  '--out', apk,
  aligned,
], { env: { ...env, FCC_SIGN_STORE_PASSWORD: storePassword, FCC_SIGN_KEY_PASSWORD: keyPassword } });
run(apksigner, ['verify', '--print-certs', apk]);

// Check the finished APK, not only the source manifest. A wrong package, SDK
// level or feature would make Amazon filter the binary to the wrong devices.
console.log('==> Verifying the APK manifest');
const badging = spawnSync(aapt2, ['dump', 'badging', apk], { env, encoding: 'utf8' });
if (badging.status !== 0) {
  console.error(`aapt2 could not inspect ${apk}: ${badging.stderr || badging.stdout}`);
  process.exit(1);
}
const facts = badging.stdout;
const expected = [
  [`package: name='${flavor.applicationId}'`, 'application ID'],
  [`minSdkVersion:'${flavor.minSdk}'`, 'minimum SDK'],
  [`targetSdkVersion:'34'`, 'target SDK'],
];
if (flavor.television) {
  expected.push(
    ['leanback-launchable-activity', 'Leanback launcher'],
    ["uses-feature-not-required: name='android.hardware.touchscreen'", 'optional touchscreen'],
  );
  if (facts.includes("uses-permission: name='android.permission.CAMERA'")) {
    console.error('The TV APK must not request camera permission.');
    process.exit(1);
  }
} else {
  expected.push(["launchable-activity: name='com.familycommandcenter.app.MainActivity'", 'phone/tablet launcher']);
}
for (const [needle, label] of expected) {
  if (!facts.includes(needle)) {
    console.error(`The APK is missing its ${label} (${needle}).`);
    process.exit(1);
  }
}
rmSync(unsigned, { force: true });
rmSync(aligned, { force: true });

const size = statSync(apk).size;
writeFileSync(
  path.join(outDir, 'build-info.json'),
  `${JSON.stringify({ version, versionCode, platform: flavor.platform, applicationId: flavor.applicationId, minSdk: flavor.minSdk, signing: release ? 'release' : 'debug', apk, bytes: size, builtAt: new Date().toISOString(), sdk }, null, 2)}\n`,
);
console.log(`\nBuilt ${apk} (${(size / 1024).toFixed(0)} kB, version ${version} / ${versionCode}, ${release ? 'release' : 'debug'} signed)`);
console.log(`Sideload it with: adb install -r android/${flavor.buildDir}/${flavor.apk}`);
