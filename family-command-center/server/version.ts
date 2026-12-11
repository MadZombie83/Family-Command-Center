import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The server is started from the folder that contains package.json (or from
 * FCC_ROOT). Keep the API version tied to the release metadata instead of
 * maintaining another hard-coded string in the routes.
 */
function readAppVersion(): string {
  const root = process.env.FCC_ROOT ? path.resolve(process.env.FCC_ROOT) : process.cwd();
  try {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export const APP_VERSION = readAppVersion();
