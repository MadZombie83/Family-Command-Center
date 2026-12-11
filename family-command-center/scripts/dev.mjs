#!/usr/bin/env node
/**
 * Runs the API and the Vite dev server together with prefixed, readable logs.
 * The web dev server proxies /api to the API so both run on their own ports.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const children = [];
let shuttingDown = false;

const COLOURS = { api: '\u001b[36m', web: '\u001b[35m', reset: '\u001b[0m' };

function run(name, command, args, env) {
  const child = spawn(command, args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);

  const prefix = `${COLOURS[name]}${name.padEnd(3)}${COLOURS.reset} `;
  const pipe = (stream, target) => {
    let buffer = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) target.write(`${prefix}${line}\n`);
    });
    stream.on('end', () => {
      if (buffer) target.write(`${prefix}${buffer}\n`);
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);

  child.on('exit', (code) => {
    if (shuttingDown) return;
    console.error(`${prefix}exited with code ${code ?? 'null'} — shutting down the other process`);
    shutdown(code ?? 1);
  });

  return child;
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  setTimeout(() => process.exit(code), 300).unref();
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

const apiPort = process.env.FCC_PORT ?? '8123';
const apiUrl = process.env.FCC_API_URL ?? `http://127.0.0.1:${apiPort}`;
const webPort = process.env.FCC_WEB_PORT ?? '5173';

run('api', 'npx', ['tsx', 'watch', 'server/index.ts'], { FCC_PORT: apiPort, FCC_DEV_WEB_PORT: webPort });
run('web', 'npx', ['vite', '--port', webPort, '--strictPort'], { FCC_API_URL: apiUrl });

console.log(`\n  Family Command Center dev\n  web  http://localhost:${webPort}\n  api  ${apiUrl}\n`);
