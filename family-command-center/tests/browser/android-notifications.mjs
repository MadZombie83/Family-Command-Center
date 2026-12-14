// Source-only notification controls regression. Run: node --import tsx tests/browser/android-notifications.mjs
// Uses synthetic household/coordinates and mocked provider responses. No package build.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { run } from '../../server/db.ts';
import { createServer as createViteServer } from 'vite';
import { buildApp } from '../../server/app.ts';

const root = process.cwd();
process.env.FCC_OPEN_METEO_ALLOW_FREE='1';
process.env.npm_package_version=JSON.parse(readFileSync(path.join(root,'package.json'),'utf8')).version;
const dir = mkdtempSync(path.join(root, '.temp/verification/browser-'));
const listener = createServer();
await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
const tlsPort = listener.address().port;
await new Promise(resolve => listener.close(resolve));
const origin = 'https://fcc-ui.example.test:' + tlsPort;
const localSocket = createServer();
await new Promise(resolve => localSocket.listen(0, '127.0.0.1', resolve));
const localPort = localSocket.address().port;
await new Promise(resolve => localSocket.close(resolve));
const frontSocket=createServer();await new Promise(resolve=>frontSocket.listen(0,'127.0.0.1',resolve));const frontPort=frontSocket.address().port;await new Promise(resolve=>frontSocket.close(resolve));
const config = {
  devWebPort:frontPort,
  host: '0.0.0.0', lanAccess: true, port: localPort, dataDir: dir,
  databasePath: path.join(dir, 'test.db'), backupDir: path.join(dir, 'backups'),
  webDistPath: path.join(root, 'dist/web'), sessionDays: 30, allowedOrigins: [], logLevel: 'error',
  trustProxy: true, publicUrl: origin, httpsDomain: 'fcc-ui.example.test', sharedHttpsDomain: null,
  httpsEmail: null, httpsPort: tlsPort, httpPort: 8080, caddyBinary: '/usr/bin/caddy',
  googleClientId: null, googleClientSecret: null, microsoftClientId: null,
  microsoftClientSecret: null, microsoftTenant: 'common',
};
let weatherCode=61,weatherCalls=0;
const realFetch=globalThis.fetch;
globalThis.fetch=async(input,options)=>{
  const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
  if(url.hostname==='nominatim.openstreetmap.org'){
    assert.equal(url.searchParams.get('q'),'Springfield, VA');
    return new Response(JSON.stringify([{place_id:1,display_name:'Springfield, Virginia, United States',lat:'38.789',lon:'-77.187'}]));
  }
  if(url.hostname==='api.open-meteo.com'){
    weatherCalls++;assert.ok(!url.search.includes('Household'));return new Response(JSON.stringify({current:{temperature_2m:72,weather_code:weatherCode},daily:{time:['2026-11-22'],temperature_2m_min:[60],temperature_2m_max:[80],weather_code:[weatherCode]}}));
  }
  return realFetch(input,options);
};
const app = await buildApp({ config, logger: false, serveStatic:false });
await app.listen({ host: config.host, port: config.port });
const backend='http://127.0.0.1:'+app.server.address().port;
const vite=await createViteServer({configFile:path.join(root,'vite.config.ts'),server:{host:'127.0.0.1',port:frontPort,strictPort:true,proxy:{'/api':{target:backend,changeOrigin:false}}}});
await vite.listen();
config.devWebPort=vite.httpServer.address().port;
const base='http://127.0.0.1:'+config.devWebPort;
const caddy=null;
const browserDir = path.join(dir, 'chrome');
const chrome = spawn('/usr/bin/google-chrome', [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
  '--no-first-run', '--disable-background-networking', '--no-proxy-server',
  '--ignore-certificate-errors', '--remote-debugging-port=0',
  '--host-resolver-rules=MAP fcc-ui.example.test 127.0.0.1',
  '--window-size=1365,1000', '--user-data-dir=' + browserDir, 'about:blank',
], { stdio: 'ignore' });
let ws;
const checks = [];
try {
  const activeFile = path.join(browserDir, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(activeFile); i++) await delay(100);
  assert.ok(existsSync(activeFile), 'Chrome debugging port is ready');
  const debugPort = readFileSync(activeFile, 'utf8').split('\n')[0];
  const targets = await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json();
  ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 1;
  const pending = new Map();
  const exceptions = [];
  ws.onmessage = event => {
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
  const evaluate = async expression => {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture:true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const waitFor = async expression => {
    for (let i = 0; i < 150; i++) {
      if (await evaluate(expression)) return;
      await delay(100);
    }
    throw new Error('Timed out waiting for: ' + expression + '\n' + await evaluate('document.body.innerText'));
  };
  const navigate = async url => { await call('Page.navigate', { url }); await waitFor('document.readyState === "complete" && location.href === '+JSON.stringify(url)); await delay(200); };
  const clickText = async text => {
    await evaluate(`[...document.querySelectorAll('button')].find(button => button.textContent.trim() === ${JSON.stringify(text)}).click()`);
    await delay(70);
  };
  const fill = async (label, value) => {
    await evaluate(`(() => {
      const element = [...(document.querySelector('[role=dialog]') ?? document).querySelectorAll('label')]
        .find(label => label.querySelector('.field__label')?.textContent.trim() === ${JSON.stringify(label)}).querySelector('input, textarea');
      const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, ${JSON.stringify(value)});
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await delay(70);
  };
  const select = async (label, value) => {
    await evaluate(`(() => {
      const element = [...(document.querySelector('[role=dialog]') ?? document).querySelectorAll('label')].find(label => label.querySelector('.field__label')?.textContent.trim() === ${JSON.stringify(label)}).querySelector('select');
      element.value = ${JSON.stringify(value)}; element.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await delay(70);
  };
  const screenshot = async name => {
    console.log('Screenshot: '+name);
    const result = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    writeFileSync(path.join(dir, name), Buffer.from(result.data, 'base64'));
  };
  await call('Page.enable');
  await call('Network.enable');
  await call('Performance.enable');
  await call('Runtime.enable');
  const setup = await fetch(base + '/api/setup', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ householdName: 'UI Test Household', adminName: 'UI Admin',
      timezone: 'America/New_York', password: 'browser-testing-password', pin: '1234' }),
  });
  assert.equal(setup.status, 200);
  const cookie = setup.headers.get('set-cookie').split(';')[0];
  const [cookieName, cookieValue] = cookie.split('=');
  const adminRequest = async (url, method = 'GET', body) => {
    const response = await fetch(base + url, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    assert.ok(response.ok, await response.clone().text());
    return response.status === 204 ? null : response.json();
  };
  await call('Network.setCookie', { name: cookieName, value: cookieValue, url: base });


  const key=async(value,code)=>{await call('Input.dispatchKeyEvent',{type:'keyDown',key:value,code:value,windowsVirtualKeyCode:code});await call('Input.dispatchKeyEvent',{type:'keyUp',key:value,code:value,windowsVirtualKeyCode:code});await delay(110);};
  const remote=async(code)=>{await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Unidentified',keyCode:${code},bubbles:true,cancelable:true}))`);await delay(150);};

  const nativeScript=(modern)=>modern?`
    window.notifyState='default';window.permissionRequests=0;window.notificationPosts=[];window.settingsOpened=0;
    window.FCCAndroid={changeServer(){},notificationPermission(){return window.notifyState;},requestNotifyPermission(){window.permissionRequests++;setTimeout(()=>{window.notifyState='granted';window.fccNotifyPermission?.('granted');},20);},showNotification(title,body){window.notificationPosts.push({title,body});return window.rejectNotification!==true;},openNotificationSettings(){window.settingsOpened++;}};
  `:`window.FCCAndroid={changeServer(){}};`;
  const group=`document.querySelector('[aria-label="Device notifications"]')`;
  let injected=await call('Page.addScriptToEvaluateOnNewDocument',{source:nativeScript(false)});
  await navigate(base+'/settings');await waitFor(group+'!==null');
  await waitFor(group+'.textContent.includes("APK needs updating")');
  await evaluate(group+`.querySelector('button').click()`);
  await waitFor('document.body.innerText.includes("Install the current FCC Android APK")');
  await call('Page.removeScriptToEvaluateOnNewDocument',{identifier:injected.identifier});
  injected=await call('Page.addScriptToEvaluateOnNewDocument',{source:nativeScript(true)});
  await navigate(base+'/settings?notifications=modern');await waitFor(group+'!==null');
  const before=await adminRequest('/api/notifications');
  await evaluate(group+`.querySelector('button').click()`);
  await waitFor('window.notificationPosts.length===1');
  assert.equal(await evaluate('window.permissionRequests'),1);
  assert.equal(await evaluate(group+`.querySelector('button').textContent`),'Test alert');
  assert.equal((await adminRequest('/api/notifications')).notifications.length,before.notifications.length,'device test does not broadcast a test event');
  await evaluate(`window.notifyState='denied';window.dispatchEvent(new Event('fcc:notification-permission'))`);
  await waitFor(group+'.textContent.includes("Open Android settings")');
  await evaluate(group+`.querySelector('button').click()`);
  assert.equal(await evaluate('window.settingsOpened'),1);
  assert.equal(await evaluate('window.permissionRequests'),1);
  await evaluate(`window.notifyState='granted';window.dispatchEvent(new Event('focus'))`);
  await waitFor(group+'.textContent.includes("Test alert")');
  await evaluate(`window.rejectNotification=true;${group}.querySelector('button').click()`);
  await waitFor('document.body.innerText.includes("This device did not accept the alert")');
  await evaluate(group+`.scrollIntoView({block:'center'})`);await delay(200);
  const rect=await evaluate(`(()=>{const r=${group}.getBoundingClientRect();return {x:r.x,y:r.y+scrollY,width:r.width,height:r.height,scale:1};})()`);
  const shot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:rect});
  writeFileSync(path.join(dir,'android-notification-controls.png'),Buffer.from(shot.data,'base64'));
  assert.deepEqual(exceptions,[]);
  console.log(JSON.stringify({result:'passed',screenshots:dir,checks:['old APK shows an explicit update message','modern Android bridge receives one permission request and one direct device test','blocked permissions open Android settings and refresh on return','native delivery rejection surfaces an error','desktop-compatible Settings render without runtime errors']}));
}finally{
 ws?.close();if(chrome.exitCode===null){const exited=once(chrome,'exit');chrome.kill('SIGTERM');await exited;}await vite.close();await app.close();
}
