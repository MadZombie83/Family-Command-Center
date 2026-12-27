// Scene-pack workflow regression. Starts only temporary dev/test servers; no package build.
// Run: npm run test:browser:scene-packs
// Signs in as a household manager, opens Appearance, and checks the protected
// original, ZIP template download, editable copy, per-scene replacement, ZIP
// import, Apply, and the portrait layout.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync,writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { createServer as createNetServer } from 'node:net';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer as createViteServer } from 'vite';
import { buildApp } from '../../server/app.ts';

const root = process.cwd();
process.env.npm_package_version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
mkdirSync(path.join(root, '.temp/verification'), { recursive: true });
const dir = mkdtempSync(path.join(root, '.temp/verification/browser-'));
const freePort = async () => {
  const probe = createNetServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return port;
};
const tlsPort = await freePort();
const localPort = await freePort();
const frontPort = await freePort();
const origin = 'https://fcc-ui.example.test:' + tlsPort;
const config = {
  devWebPort: frontPort,
  host: '0.0.0.0', lanAccess: true, port: localPort, dataDir: dir,
  databasePath: path.join(dir, 'test.db'), backupDir: path.join(dir, 'backups'),
  webDistPath: path.join(root, 'dist/web'), sessionDays: 30, allowedOrigins: [], logLevel: 'error',
  trustProxy: true, publicUrl: origin, httpsDomain: 'fcc-ui.example.test', sharedHttpsDomain: null,
  httpsEmail: null, httpsPort: tlsPort, httpPort: 8080, caddyBinary: '/usr/bin/caddy',
  googleClientId: null, googleClientSecret: null, microsoftClientId: null,
  microsoftClientSecret: null, microsoftTenant: 'common',
};

const watchdog = setTimeout(() => {
  console.error('Scene pack browser check exceeded 180 seconds');
  process.exit(1);
}, 180_000);
watchdog.unref();
let app;
let vite;
let chrome;
let ws;
try {
  app = await buildApp({ config, logger: false, serveStatic: false });
  await app.listen({ host: config.host, port: config.port });
  const backend = 'http://127.0.0.1:' + app.server.address().port;
  vite = await createViteServer({
    configFile: path.join(root, 'vite.config.ts'),
    server: { host: '127.0.0.1', port: frontPort, strictPort: true, proxy: { '/api': { target: backend, changeOrigin: false } } },
  });
  await vite.listen();
  const base = 'http://127.0.0.1:' + vite.httpServer.address().port;
  const browserDir = path.join(dir, 'chrome');
  chrome = spawn('/usr/bin/google-chrome', [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
    '--no-first-run', '--disable-background-networking', '--no-proxy-server',
    '--ignore-certificate-errors', '--remote-debugging-port=0',
    '--host-resolver-rules=MAP fcc-ui.example.test 127.0.0.1',
    '--window-size=1365,1000', '--user-data-dir=' + browserDir, 'about:blank',
  ], { stdio: 'ignore' });
  const activeFile = path.join(browserDir, 'DevToolsActivePort');
  for (let index = 0; index < 100 && !existsSync(activeFile); index += 1) await delay(100);
  assert.ok(existsSync(activeFile), 'Chrome debugging port is ready');
  const debugPort = readFileSync(activeFile, 'utf8').split('\n')[0];
  const targets = await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json();
  ws = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 1;
  const pending = new Map();
  const exceptions = [];
  ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.method === 'Runtime.exceptionThrown') exceptions.push(data.params.exceptionDetails.text);
    if (!data.id) return;
    const callbacks = pending.get(data.id);
    if (!callbacks) return;
    pending.delete(data.id);
    if (data.error) callbacks.reject(new Error(JSON.stringify(data.error)));
    else callbacks.resolve(data.result);
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const waitFor = async (expression) => {
    for (let index = 0; index < 150; index += 1) {
      if (await evaluate(expression)) return;
      await delay(100);
    }
    throw new Error('Timed out waiting for: ' + expression + '\n' + await evaluate('document.body.innerText'));
  };
  const navigate = async (url) => {
    await call('Page.navigate', { url });
    await waitFor('document.readyState === "complete" && location.href === ' + JSON.stringify(url));
    await delay(200);
  };

  await call('Page.enable');
  await call('Runtime.enable');
  await call('Network.enable');
  const setup = await fetch(base + '/api/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      householdName: 'Scene Pack Test House',
      adminName: 'Scene Pack Admin',
      timezone: 'America/New_York',
      password: 'browser-testing-password',
      pin: '1234',
    }),
  });
  assert.equal(setup.status, 200, await setup.clone().text());
  const cookie = setup.headers.get('set-cookie').split(';')[0];
  const [cookieName, cookieValue] = cookie.split('=');
  await call('Network.setCookie', { name: cookieName, value: cookieValue, url: base });
  const adminRequest = async (url, method = 'GET', body) => {
    const response = await fetch(base + url, {
      method,
      headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.ok(response.ok, await response.clone().text());
    return response.status === 204 ? null : response.json();
  };

  const tokens=(await import('../../web/src/lib/themes.ts')).THEMES[0].tokens;
  const look={theme:{id:'slate',auto:false,darkId:'slate',lightId:'warm',custom:tokens},background:{kind:'weather',value:'countryside-v1',fit:'contain',position:'bottom right'},tint:37,tintMode:'dark',blur:0,panelOpacity:91,preset:'custom'};
  await adminRequest('/api/settings','PATCH',{settings:{displayAppearance:look}});
  await navigate(base+'/');
  await evaluate('localStorage.setItem("fcc.appearance.v2",'+JSON.stringify(JSON.stringify(look))+')');
  await navigate(base+'/settings');
  await waitFor('document.querySelector(".settings-nav")!==null');
  await evaluate(`[...document.querySelectorAll('.settings-nav button')].find(b=>b.innerText.includes('Branding & Appearance')).click()`);
  await waitFor(`document.querySelectorAll('.scene-pack-tile').length===16`);
  assert.equal(await evaluate(`document.querySelectorAll('input[aria-label^="Replace "]').length`),0,'the original pack is protected');
  await evaluate(`document.querySelector('.scene-packs').scrollIntoView({block:'start'})`);await delay(250);
  writeFileSync(path.join(dir,'scene-packs-original.png'),Buffer.from((await call('Page.captureScreenshot',{format:'png'})).data,'base64'));
  const click=async text=>{await evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b)throw Error('Button not found');b.click();})()`);};
  await click('Use selected pack');
  await call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:dir});
  await click('Download selected pack');
  const zip=path.join(dir,'fcc-scene-pack-countryside-v1.zip');
  for(let i=0;i<100&&!existsSync(zip);i++)await delay(100);
  assert.ok(existsSync(zip),'the original pack downloads from the UI');
  await click('Create editable copy');
  await waitFor(`document.querySelectorAll('input[aria-label^="Replace "]').length===16`);
  await evaluate(`document.querySelector('.scene-packs').scrollIntoView({block:'start'})`);await delay(250);
  writeFileSync(path.join(dir,'scene-packs-editable.png'),Buffer.from((await call('Page.captureScreenshot',{format:'png'})).data,'base64'));
  let pack=(await adminRequest('/api/scene-packs')).packs.find(p=>!p.builtin);
  assert.ok(pack);
  const replacement=path.join(dir,'replacement.webp');
  writeFileSync(replacement,readFileSync(path.join(root,'web/public/weather/countryside-v1/images/cloudy/day.webp')));
  const fileInput=async(selector,file)=>{const document=await call('DOM.getDocument');const node=await call('DOM.querySelector',{nodeId:document.root.nodeId,selector});assert.ok(node.nodeId);await call('DOM.setFileInputFiles',{nodeId:node.nodeId,files:[file]});};
  await call('DOM.enable');
  await fileInput('input[aria-label="Replace clear day scene photo"]',replacement);
  await waitFor(`document.body.innerText.includes('Scene photo replaced')`);
  await waitFor(`[...document.querySelectorAll('.scene-pack-tile img')].some(i=>i.src.includes('/clear/day')&&i.src.includes('v=2')&&i.complete&&i.naturalWidth>0)`);
  await waitFor(`document.body.innerText.includes('This pack includes household replacement photos')`);
  pack=(await adminRequest('/api/scene-packs')).packs.find(p=>p.id===pack.id);
  assert.equal(pack.revision,2);
  await waitFor(`document.documentElement.style.getPropertyValue('--app-bg-image').includes('/api/scene-packs/')`);
  assert.equal(await evaluate(`document.documentElement.style.getPropertyValue('--app-bg-size')`),'contain');
  assert.equal(await evaluate(`document.documentElement.style.getPropertyValue('--panel-alpha')`),'0.91');
  writeFileSync(path.join(dir,'scene-packs-desktop.png'),Buffer.from((await call('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await fileInput('input[aria-label="Upload scene pack ZIP"]',zip);
  await waitFor(`document.body.innerText.includes('Pack uploaded')`);
  const installed=(await adminRequest('/api/scene-packs')).packs;
  assert.equal(installed.length,3);
  const imported=installed.find(p=>!p.builtin&&p.id!==pack.id);
  const selectedValue=()=>evaluate(`document.querySelector('.scene-packs select').value`);
  assert.equal(await selectedValue(),imported.id,'ZIP import selects its new pack for preview');
  const select=async id=>{await evaluate(`(()=>{const s=document.querySelector('.scene-packs select');s.value=${JSON.stringify(id)};s.dispatchEvent(new Event('change',{bubbles:true}));})()`);};
  await select(pack.id);
  await click('Apply to TVs and kiosks');
  await waitFor(`document.body.innerText.includes('Published to TVs and kiosks')`);
  const applied=(await adminRequest('/api/bootstrap')).household.settings.displayAppearance;
  assert.equal(applied.background.value,pack.id);assert.equal(applied.background.fit,'contain');assert.equal(applied.panelOpacity,91);assert.equal(applied.tint,37);
  // Removal stays visible outside Edit pack details and works while the pack is in use.
  await evaluate(`localStorage.setItem('fcc.appearance.v2',${JSON.stringify(JSON.stringify({...look,background:{...look.background,value:pack.id}}))})`);
  await evaluate('window.confirm = () => true');
  assert.equal(await evaluate(`document.querySelector('.scene-packs__remove').disabled`),false,'an uploaded pack can be removed');
  await click('Remove pack');
  await waitFor(`document.body.innerText.includes('Pack removed')`);
  await waitFor(`document.querySelector('.scene-packs select').value==='countryside-v1'`);
  const afterRemoval=(await adminRequest('/api/bootstrap')).household.settings.displayAppearance;
  assert.deepEqual(afterRemoval,{...applied,background:{...applied.background,value:'countryside-v1'}},'removing an in-use pack returns only the background to the original pack');
  const remaining=(await adminRequest('/api/scene-packs')).packs;
  assert.equal(remaining.length,2,'the removed pack is gone and the original pack stays');
  assert.ok(!remaining.some(p=>p.id===pack.id));
  const privateLook=JSON.parse(await evaluate(`localStorage.getItem('fcc.appearance.v2')`));
  assert.equal(privateLook.background.value,'countryside-v1','the private device look also returns to the original pack');
  assert.equal(privateLook.background.fit,'contain');
  assert.equal(privateLook.tint,37);assert.equal(privateLook.panelOpacity,91);
  await waitFor(`document.querySelector('.scene-packs__remove').disabled`);
  await waitFor(`document.body.innerText.includes('The original pack is protected and cannot be removed')`);
  // Remove the remaining unused uploaded pack from the installed pack list.
  // The draft background stays on the original pack and no preview selection changes.
  await evaluate(`document.querySelector('.scene-packs').scrollIntoView({block:'start'})`);
  await waitFor(`!!document.querySelector('button[aria-label=${JSON.stringify('Remove '+imported.name)}]')`);
  writeFileSync(path.join(dir,'scene-packs-installed-list.png'),Buffer.from((await call('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await evaluate(`document.querySelector('button[aria-label=${JSON.stringify('Remove '+imported.name)}]').click()`);
  await waitFor(`!document.querySelector('button[aria-label=${JSON.stringify('Remove '+imported.name)}]')`);
  assert.equal(await selectedValue(),'countryside-v1','removing an unused pack from the list does not make it the draft background');
  const afterListRemoval=(await adminRequest('/api/scene-packs')).packs;
  assert.equal(afterListRemoval.length,1,'the unused pack is gone and only the original pack stays');
  const householdAfterList=(await adminRequest('/api/bootstrap')).household.settings.displayAppearance;
  assert.deepEqual(householdAfterList,afterRemoval,'removing an unused pack leaves the household look unchanged');
  const lookAfterList=JSON.parse(await evaluate(`localStorage.getItem('fcc.appearance.v2')`));
  assert.equal(lookAfterList.background.value,'countryside-v1','the saved device look stays on the original pack');
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await waitFor(`innerWidth===390`);
  await evaluate(`document.querySelector('.scene-packs').scrollIntoView({block:'start'})`);await delay(250);
  assert.ok(await evaluate(`document.querySelector('.scene-pack-grid').getBoundingClientRect().right<=innerWidth+1`),'scene grid fits portrait');
  writeFileSync(path.join(dir,'scene-packs-portrait.png'),Buffer.from((await call('Page.captureScreenshot',{format:'png'})).data,'base64'));
  assert.deepEqual(exceptions,[]);
  console.log(JSON.stringify({result:'passed',screenshots:dir,checks:['original pack is protected','original ZIP downloads through the UI','editable copy exposes 16 scene-photo inputs','individual WebP replacement updates revision and refreshes its thumbnail','ZIP upload previews a new pack','Apply selects the pack for shared TVs without changing fit/tint/panel opacity','Remove pack deletes an in-use pack and returns household and device looks to the original pack','the removed pack is gone and the original pack stays protected','installed pack list removes an unused pack without changing the draft background','portrait scene grid stays inside viewport']}));
}finally{
 ws?.close();if(chrome&&chrome.exitCode===null)chrome.kill('SIGTERM');
 await vite?.close();await app?.close();clearTimeout(watchdog);
}
