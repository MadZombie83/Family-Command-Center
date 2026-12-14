import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { frontendLicenseAssets, copyNodeLicense } from '../scripts/lib/licenses.mjs';

test('compiled frontend carries full dependency/font licenses and FCC notice', () => {
  const assets = frontendLicenseAssets();
  assert.match(assets['LICENSE.txt'], /FCC Source-Available Proprietary License/);
  for (const name of ['react', 'react-dom', 'react-router', 'scheduler', 'cookie', 'set-cookie-parser',
    '@fontsource-variable/inter', '@fontsource-variable/source-serif-4', '@fontsource-variable/atkinson-hyperlegible-next']) {
    assert.ok(assets['frontend-dependencies.txt'].includes(`===== ${name}@`), name);
    const directory = path.join(process.cwd(), 'node_modules', name);
    const licenseFile = name === 'react-router' ? 'LICENSE.md' : 'LICENSE';
    assert.ok(assets['frontend-dependencies.txt'].includes(readFileSync(path.join(directory, licenseFile), 'utf8')), `complete ${name} terms`);
  }
  assert.match(assets['frontend-dependencies.txt'], /SIL OPEN FONT LICENSE/i);
  assert.match(assets['frontend-dependencies.txt'], /Permission is hereby granted/);
  assert.match(assets['weather-data.txt'], /OpenStreetMap contributors/);
});

test('binary-only runtime packaging refuses missing license and copies full original text', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'fcc-node-license-'));
  try {
    const bin = path.join(root, 'bin');
    const output = path.join(root, 'out');
    mkdirSync(bin);
    const node = path.join(bin, 'node');
    writeFileSync(node, 'fixture binary');
    assert.throws(() => copyNodeLicense(node, output, ''), /Missing full Node runtime LICENSE/);
    const license = 'Node license\r\nEmbedded library terms\r\n';
    writeFileSync(path.join(root, 'LICENSE'), license);
    copyNodeLicense(node, output, '');
    assert.equal(readFileSync(path.join(output, 'node-LICENSE.txt'), 'utf8'), license);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
