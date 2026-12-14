#!/usr/bin/env node
/**
 * Builds both Amazon Appstore binaries from the same source:
 *
 *   npm run amazon:build                  # debug-signed, for device checks
 *   npm run amazon:build -- --release     # store-signed (see build-android.mjs)
 *
 * The tablet APK is the existing WebView phone app. The Fire TV APK is the
 * existing TV app with minSdk 22 for Fire OS 5 televisions. Both use their own
 * output directory and never overwrite the Google TV or phone APK.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { projectRoot } from './lib/config.mjs';

const forwarded = process.argv.slice(2);
for (const flavor of ['--fire-tablet', '--fire-tv']) {
  const result = spawnSync(process.execPath, [path.join(projectRoot, 'scripts', 'build-android.mjs'), flavor, ...forwarded], {
    cwd: projectRoot,
    stdio: 'inherit',
    env: process.env,
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log('\nAmazon Appstore binaries are ready in android/build-fire-tablet and android/build-fire-tv.');
