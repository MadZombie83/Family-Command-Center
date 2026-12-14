/** License material travels with compiled code, independently of node_modules. */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { projectRoot } from './config.mjs';

function installedPackage(name, from) {
  let directory = from;
  for (;;) {
    const candidate = path.join(directory, 'node_modules', name, 'package.json');
    if (existsSync(candidate)) return path.dirname(candidate);
    const parent = path.dirname(directory);
    if (parent === directory) throw new Error(`License inventory: missing installed package ${name}`);
    directory = parent;
  }
}

/** Reads actual installed frontend dependency license texts on every build. */
export function frontendLicenseAssets(root = projectRoot) {
  const seeds = ['react', 'react-dom', 'react-router-dom',
    '@fontsource-variable/inter', '@fontsource-variable/source-serif-4',
    '@fontsource-variable/atkinson-hyperlegible-next'];
  const visited = new Set();
  const notices = [];
  const visit = (name, from) => {
    const directory = installedPackage(name, from);
    if (visited.has(directory)) return;
    visited.add(directory);
    const pkg = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'));
    const files = readdirSync(directory).filter(file => /^(licen[cs]e|notice)(?:[._-].*)?$/i.test(file)).sort();
    if (!files.length) throw new Error(`License inventory: no license text in ${pkg.name}@${pkg.version}`);
    notices.push(`\n===== ${pkg.name}@${pkg.version} (${pkg.license ?? 'see terms below'}) =====\n` +
      files.map(file => `${file}\n${readFileSync(path.join(directory, file), 'utf8')}`).join('\n'));
    for (const dependency of Object.keys(pkg.dependencies ?? {}).sort()) visit(dependency, directory);
  };
  for (const name of seeds) visit(name, root);
  const assets = {
    'LICENSE.txt': readFileSync(path.join(root, 'LICENSE.txt'), 'utf8'),
    'THIRD_PARTY_NOTICES.md': readFileSync(path.join(root, 'THIRD_PARTY_NOTICES.md'), 'utf8'),
    'frontend-dependencies.txt': 'FCC frontend third-party license texts.\n' + notices.sort().join('\n'),
  };
  const licenses = path.join(root, 'docs', 'licenses');
  for (const file of readdirSync(licenses).sort()) {
    if (/\.txt$/i.test(file)) {
      if (Object.hasOwn(assets, file)) throw new Error(`License inventory: reserved output name ${file}`);
      assets[file] = readFileSync(path.join(licenses, file), 'utf8');
    }
  }
  return assets;
}

/** Preserve the complete Node distribution LICENSE, including embedded libraries. */
export function copyNodeLicense(binary, destination, explicit = process.env.FCC_NODE_LICENSE) {
  const candidates = [explicit, path.join(path.dirname(binary), 'LICENSE'),
    path.join(path.dirname(binary), '..', 'LICENSE')].filter(Boolean);
  const source = candidates.find(file => existsSync(file));
  if (!source) throw new Error(`Missing full Node runtime LICENSE for ${binary}; set FCC_NODE_LICENSE to the matching distribution's LICENSE.`);
  mkdirSync(destination, { recursive: true });
  copyFileSync(source, path.join(destination, 'node-LICENSE.txt'));
}
