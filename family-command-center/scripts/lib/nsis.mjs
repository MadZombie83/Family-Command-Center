import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

/**
 * Resolves makensis and its support directory from an explicit path or
 * MAKENSIS, the checkout's local .tools/nsis folder, standard install paths,
 * or PATH. Returns null when no compiler is found.
 */
export function resolveNsis(requested, projectRoot = process.cwd()) {
  const candidates = requested
    ? [requested]
    : [
        path.join(projectRoot, '.tools', 'nsis', 'usr', 'bin', 'makensis'),
        path.join(projectRoot, '.tools', 'nsis', 'bin', 'makensis'),
        '/usr/bin/makensis',
        '/usr/local/bin/makensis',
      ];
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (existsSync(resolved)) return { makensis: resolved, nsisDir: resolveNsisDir(resolved) };
  }
  if (!requested) {
    const probe = spawnSync('makensis', ['-VERSION'], { encoding: 'utf8' });
    if (!probe.error) return { makensis: 'makensis', nsisDir: resolveNsisDir('makensis') };
  }
  return null;
}

function resolveNsisDir(makensis) {
  if (process.env.NSISDIR) return path.resolve(process.env.NSISDIR);
  if (makensis === 'makensis') return existsSync('/usr/share/nsis') ? '/usr/share/nsis' : '';
  return path.resolve(path.dirname(makensis), '..', 'share', 'nsis');
}
