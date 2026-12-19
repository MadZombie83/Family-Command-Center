import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

/**
 * Finds a JDK with a compiler: an explicit --jdk flag, JAVA_HOME, a JDK kept in
 * the checkout's .tools folder, or the system default. Returns '' when none is
 * found so callers can still use tools already on PATH.
 */
export function findJdk(explicit, projectRoot = process.cwd()) {
  const javac = process.platform === 'win32' ? 'javac.exe' : 'javac';
  const candidates = [explicit, process.env.JAVA_HOME];
  const toolsDir = path.join(projectRoot, '.tools');
  for (const name of ['jdk17', 'jdk']) candidates.push(path.join(toolsDir, name));
  if (existsSync(toolsDir)) {
    try {
      for (const entry of readdirSync(toolsDir, { withFileTypes: true })) {
        if (entry.isDirectory() && /^jdk/i.test(entry.name)) candidates.push(path.join(toolsDir, entry.name));
      }
    } catch {
      /* ignore an unreadable tools folder */
    }
  }
  candidates.push('/usr/lib/jvm/default-java');

  for (const candidate of candidates) {
    if (!candidate) continue;
    const resolved = path.resolve(candidate);
    if (existsSync(path.join(resolved, 'bin', javac))) return resolved;
  }
  return '';
}
