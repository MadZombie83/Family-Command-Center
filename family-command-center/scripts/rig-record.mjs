// Record the full cycles at 60 fps straight from the lab's renderer.
// node .temp/rig-record.mjs
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';

const CDP = 'http://127.0.0.1:9356';
const OUT = '.temp/record';
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const created = await (await fetch(`${CDP}/json/new?${encodeURIComponent('about:blank')}`, { method: 'PUT' })).json();
const ws = new WebSocket(created.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let id = 1;
const pending = new Map();
ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    pending.get(message.id)(message.result);
    pending.delete(message.id);
  }
};
const send = (method, params = {}) => {
  const messageId = id++;
  ws.send(JSON.stringify({ id: messageId, method, params }));
  return new Promise((resolve) => pending.set(messageId, resolve));
};
const evaluate = async (expression) => {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result.value;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await send('Page.enable');
await send('Runtime.enable');
await send('Network.enable');
await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Page.navigate', { url: 'http://127.0.0.1:8144/rig/preview.html?v=' + Date.now() });
await sleep(2600);

const FPS = 60;
const CYCLES = 3;
const CLIPS = [['Gallop', 900], ['Trot', 560]];

for (const [clip, duration] of CLIPS) {
  const frames = Math.round((duration / 1000) * FPS) * CYCLES;
  const started = Date.now();
  for (let index = 0; index < frames; index += 1) {
    const time = ((index / FPS) * 1000) % duration;
    const url = await evaluate(
      `window.__rigLab.renderOffscreen('rudolph', ${JSON.stringify(clip)}, ${time}, 'art', 420)`,
    );
    writeFileSync(`${OUT}/${clip.toLowerCase()}-${String(index).padStart(4, '0')}.png`, Buffer.from(url.split(',')[1], 'base64'));
  }
  console.log(clip, frames, 'frames in', ((Date.now() - started) / 1000).toFixed(1), 's');
}

await fetch(`${CDP}/json/close/${created.id}`).catch(() => {});
ws.close();
process.exit(0);
