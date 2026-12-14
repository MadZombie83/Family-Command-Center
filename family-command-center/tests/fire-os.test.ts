import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
const bytes = (file: string) => readFileSync(path.join(root, file));

function pngSize(file: string): { width: number; height: number; colorType: number } {
  const data = bytes(file);
  assert.equal(data.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${file} is not a PNG`);
  return {
    width: data.readUInt32BE(16),
    height: data.readUInt32BE(20),
    colorType: data[25],
  };
}

function jpegSize(file: string): { width: number; height: number } {
  const data = bytes(file);
  assert.equal(data[0], 0xff, `${file} is not a JPEG`);
  assert.equal(data[1], 0xd8, `${file} is not a JPEG`);
  let offset = 2;
  while (offset < data.length) {
    if (data[offset] !== 0xff) { offset += 1; continue; }
    const marker = data[offset + 1];
    if (marker === 0xd8 || marker === 0xd9) { offset += 2; continue; }
    const length = data.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { height: data.readUInt16BE(offset + 5), width: data.readUInt16BE(offset + 7) };
    }
    offset += 2 + length;
  }
  throw new Error(`${file} has no JPEG size marker`);
}

test('the Fire TV manifest keeps Amazon TV filtering and remote launch requirements', () => {
  const manifest = read('android/tv/AndroidManifest.xml');
  assert.match(manifest, /package="com\.familycommandcenter\.tv"/);
  assert.match(manifest, /android\.software\.leanback" android:required="true"/);
  assert.match(manifest, /android\.intent\.category\.LEANBACK_LAUNCHER/);
  assert.match(manifest, /android\.hardware\.touchscreen" android:required="false"/);
  assert.match(manifest, /android:screenOrientation="landscape"/);
  assert.doesNotMatch(manifest, /android\.permission\.CAMERA/);
  assert.doesNotMatch(manifest, /android\.permission\.POST_NOTIFICATIONS/);
  assert.doesNotMatch(manifest, /amazon\.hardware\.fire_tv/, 'the shared TV APK must stay installable on Google TV too');
});

test('the TV shell keeps its origin and recovery checks on Fire OS 5', () => {
  const activity = read('android/src/com/familycommandcenter/app/GoogleTvActivity.java');
  assert.match(activity, /shouldOverrideUrlLoading\(WebView view, String url\)/);
  assert.match(activity, /onReceivedError\(WebView view, int errorCode, String description, String failingUrl\)/);
  assert.match(activity, /return !trusted\(url\)/);
  assert.match(activity, /class ModernTvClient extends TvClient/);
  assert.match(activity, /Build\.VERSION\.SDK_INT >= 23/);
  assert.doesNotMatch(activity, /FCC for Google TV/);
  assert.doesNotMatch(read('android/assets/tv-setup.html'), /FCC for Google TV/);
});

test('Fire tablet and Fire TV builds are separate, explicit flavors', () => {
  const builder = read('scripts/build-android.mjs');
  assert.match(builder, /--fire-tv/);
  assert.match(builder, /--fire-tablet/);
  assert.match(builder, /minSdk: 22/);
  assert.match(builder, /build-fire-tv/);
  assert.match(builder, /build-fire-tablet/);
  assert.match(builder, /family-command-center-fire-tv\.apk/);
  assert.match(builder, /family-command-center-fire-tablet\.apk/);
  assert.match(builder, /--release/);
  assert.match(builder, /FCC_ANDROID_STORE_PASS/);
  assert.match(builder, /FCC_ANDROID_KEY_ALIAS/);
  assert.match(builder, /signing: release \? 'release' : 'debug'/);
  const scripts = JSON.parse(read('package.json')).scripts as Record<string, string>;
  assert.equal(scripts['fire-tv:build'], 'node scripts/build-android.mjs --fire-tv');
  assert.equal(scripts['fire-tablet:build'], 'node scripts/build-android.mjs --fire-tablet');
  assert.equal(scripts['amazon:build'], 'node scripts/build-amazon.mjs');
  const amazon = read('scripts/build-amazon.mjs');
  assert.match(amazon, /--fire-tablet/);
  assert.match(amazon, /--fire-tv/);
});

test('Amazon store assets keep the sizes and transparency Amazon requires', () => {
  const tvIcon = pngSize('store/amazon/fire-tv/icon-1280x720.png');
  assert.deepEqual(tvIcon, { width: 1280, height: 720, colorType: 2 }, 'Fire TV icon is RGB, not transparent');
  assert.deepEqual(pngSize('store/amazon/tablet/icon-512.png'), { width: 512, height: 512, colorType: 6 });
  assert.deepEqual(pngSize('store/amazon/tablet/icon-114.png'), { width: 114, height: 114, colorType: 6 });
  assert.deepEqual(jpegSize('store/amazon/fire-tv/background-1920x1080.jpg'), { width: 1920, height: 1080 });
  assert.deepEqual(jpegSize('store/amazon/tablet/promotional-1024x500.jpg'), { width: 1024, height: 500 });
  for (const file of [
    'store/amazon/fire-tv/screenshot-1-my-day.png',
    'store/amazon/fire-tv/screenshot-2-calendar.png',
    'store/amazon/fire-tv/screenshot-3-kitchen.png',
    'store/amazon/tablet/screenshot-1-dashboard.png',
    'store/amazon/tablet/screenshot-2-calendar.png',
    'store/amazon/tablet/screenshot-3-groceries.png',
  ]) {
    assert.deepEqual(pngSize(file), { width: 1920, height: 1080, colorType: 2 }, `${file} must be an RGB 1920x1080 PNG`);
  }
  const doc = read('docs/FIRE_OS.md');
  assert.match(doc, /Reviewer access is a real requirement/);
  assert.match(doc, /FCC_ANDROID_KEYSTORE/);
  assert.match(doc, /Supported devices/);
});
