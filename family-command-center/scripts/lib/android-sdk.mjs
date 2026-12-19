import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Finds the Android SDK the way Android Studio users usually have it: an
 * explicit --sdk flag, the environment, local.properties, a local .tools
 * checkout, or the default install location for the platform.
 */
export function findAndroidSdk(explicit, projectRoot = process.cwd()) {
  const candidates = [explicit, process.env.ANDROID_SDK_ROOT, process.env.ANDROID_HOME];

  const localProperties = path.join(projectRoot, 'android', 'local.properties');
  if (existsSync(localProperties)) {
    const sdkDir = /^sdk\.dir=(.+)$/m.exec(readFileSync(localProperties, 'utf8'))?.[1]?.trim();
    if (sdkDir) candidates.push(sdkDir.replace(/\\(.)/g, '$1'));
  }

  candidates.push(path.join(projectRoot, '.tools', 'android-sdk'));

  if (process.platform === 'win32') {
    candidates.push(path.join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk'));
  } else if (process.platform === 'darwin') {
    candidates.push(path.join(os.homedir(), 'Library', 'Android', 'sdk'));
  }
  candidates.push(
    path.join(os.homedir(), 'Android', 'Sdk'),
    path.join(os.homedir(), 'android-sdk'),
    '/usr/local/android-sdk',
    '/opt/android-sdk',
  );

  return candidates.find((candidate) => candidate && existsSync(candidate)) ?? '';
}
