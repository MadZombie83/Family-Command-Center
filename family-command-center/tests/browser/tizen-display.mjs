// Source-only browser regression. Run: node --import tsx tests/browser/tizen-display.mjs
// Uses synthetic household/coordinates and mocked provider responses. No package build.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { run } from '../../server/db.ts';
import { IDLE_WINDOW_MS } from '../../web/src/lib/idle.ts';
import { createServer as createViteServer } from 'vite';
import { buildApp } from '../../server/app.ts';

const root = process.cwd();
process.env.FCC_OPEN_METEO_ALLOW_FREE='1';
// Use an explicitly configured mock service; never opt the public service in.
process.env.FCC_GEOCODING_URL='https://geocoder.example.test/search';
process.env.npm_package_version=JSON.parse(readFileSync(path.join(root,'package.json'),'utf8')).version;
mkdirSync(path.join(root, '.temp/verification'), { recursive: true });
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
let nwsFeatures=[{properties:{id:'urn:oid:browser-flood',areaDesc:'Boulder County',event:'Flood Warning',headline:'Flood Warning issued for Boulder County',description:'Heavy rain is producing flooding.',instruction:'Move to higher ground now.',severity:'Severe',certainty:'Likely',urgency:'Immediate',category:'Met',senderName:'NWS Denver/Boulder CO',effective:new Date(Date.now()-60000).toISOString(),expires:new Date(Date.now()+7200000).toISOString(),status:'Actual',messageType:'Alert'}}];
const realFetch=globalThis.fetch;
globalThis.fetch=async(input,options)=>{
  const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
  if(url.hostname==='geocoder.example.test'){
    assert.equal(url.searchParams.get('q'),'Springfield, VA');
    return new Response(JSON.stringify([{place_id:1,display_name:'Springfield, Virginia, United States',lat:'38.789',lon:'-77.187'}]));
  }
  if(url.hostname==='api.open-meteo.com'){
    weatherCalls++;assert.ok(!url.search.includes('Household'));return new Response(JSON.stringify({current:{temperature_2m:72,weather_code:weatherCode,wind_speed_10m:5,precipitation:0,is_day:1},hourly:{time:[Math.floor(Date.now()/1000)],temperature_2m:[72],weather_code:[weatherCode]}}));
  }
  if(url.hostname==='api.weather.gov'){
    if(url.pathname.startsWith('/points/'))return new Response(JSON.stringify({properties:{forecastZone:'https://api.weather.gov/zones/forecast/COZ039',timeZone:'America/Denver',relativeLocation:{properties:{state:'CO'}}}}),{headers:{'content-type':'application/geo+json'}});
    if(url.pathname==='/alerts/active')return new Response(JSON.stringify({features:nwsFeatures}),{headers:{'content-type':'application/geo+json'}});
    return new Response('{}',{status:404});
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
  const requests = [];
  const openAlertGets = new Set();
  const alertGets = () => requests.filter(request => {
    try { return new URL(request.url).pathname === '/api/alerts' && request.method === 'GET'; } catch { return false; }
  }).length;
  // Wait until no alert read is open and the request count has stopped moving.
  const settledAlertGets = async () => {
    let count = alertGets();
    for (let i = 0; i < 20; i++) {
      await delay(250);
      const next = alertGets();
      if (next === count && openAlertGets.size === 0) break;
      count = next;
    }
    return count;
  };
  ws.onmessage = event => {
    const data = JSON.parse(event.data);
    if (data.method === 'Runtime.exceptionThrown') exceptions.push(data.params.exceptionDetails.text);
    if (data.method === 'Network.requestWillBeSent') {
      const request = data.params.request;
      requests.push({ url: request.url, method: request.method });
      try { if (new URL(request.url).pathname === '/api/alerts' && request.method === 'GET') openAlertGets.add(data.params.requestId); } catch { /* data URL */ }
    }
    if (data.method === 'Network.loadingFinished' || data.method === 'Network.loadingFailed') openAlertGets.delete(data.params.requestId);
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
  const focusedControl=()=>evaluate(`(()=>{const active=document.activeElement;return active?active.getAttribute('aria-label')||active.textContent?.trim()||active.tagName:'';})()`);
  const pinCount=async()=>{
    const label=await evaluate(`document.querySelector('.tv-viewer-pin__display')?.getAttribute('aria-label')??''`);
    if(label==='No PIN entered yet')return 0;
    const match=/^(\d+) characters entered$/.exec(label);
    return match?Number(match[1]):-1;
  };
  const numericKey=async(digit)=>{
    // A real number-key event, not a text field or a scripted PIN digit.
    await key(digit,48+Number(digit));
    await delay(120);
  };
  const remoteNumber=async(digit)=>{
    // Some TV shells report a number key as Unidentified plus a keyCode.
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Unidentified',keyCode:${48+Number(digit)},which:${48+Number(digit)},bubbles:true,cancelable:true}))`);
    await delay(120);
  };
  const press=async(value,code)=>{await key(value,code);return focusedControl();};
  const parent=(await adminRequest('/api/bootstrap')).me;
  const children=[];
  for(let i=0;i<12;i++)children.push((await adminRequest('/api/profiles','POST',{displayName:'Viewer '+(i+1),role:'child',avatar:i===0?'🦦':'🐢',color:'#62b08a',pin:'5678'})).profile);
  const child=children[0],sibling=children[1];
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  for(let i=0;i<14;i++)await adminRequest('/api/chores','POST',{title:'My task '+(i+1),points:5,requireApproval:true,memberIds:[child.id],subtasks:['First step','Second step'],recurrence:{freq:'ONCE',interval:1,date:today,dueTime:'18:00'}});
  await adminRequest('/api/chores','POST',{title:'Sibling private chore',points:5,memberIds:[sibling.id],recurrence:{freq:'ONCE',interval:1,date:today,dueTime:'18:00'}});
  await adminRequest('/api/events','POST',{title:'My school event',date:today,startTime:'18:00',endTime:'19:00',participantIds:[child.id]});
  await adminRequest('/api/events','POST',{title:'Sibling private appointment',date:today,startTime:'18:00',endTime:'19:00',participantIds:[sibling.id]});
  const reward=(await adminRequest('/api/rewards','POST',{title:'Movie night',description:'Choose a family movie',cost:20})).reward;
  await adminRequest('/api/rewards/goals/'+child.id,'PUT',{rewardId:reward.id});
  const capability=async(path,body,cookieValue)=>{
    const response=await fetch(base+path,{method:'POST',headers:{origin:base,'content-type':'application/json',...(cookieValue?{cookie:cookieValue}:{})},body:JSON.stringify(body)});
    assert.ok(response.ok,await response.clone().text());return response;
  };
  const start=await (await capability('/api/device-connect/start',{})).json();
  await capability('/api/device-connect/approve',{token:new URL(start.approvalUrl).hash.slice(1)},cookie);
  const redeemed=await capability('/api/device-connect/redeem',{token:start.token});
  const tvCookie=redeemed.headers.get('set-cookie').split(';')[0];const[tvName,tvValue]=tvCookie.split('=');
  await call('Network.setCookie',{name:tvName,value:tvValue,url:base});
  await call('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
  await navigate(base+'/?tv=1&shell=tizen');
  await waitFor(`document.querySelector('[data-tv-screen=profiles]')!==null && document.querySelectorAll('.tv-viewer').length===14`);
  assert.equal(await evaluate(`document.body.innerText.includes('Exit TV')`),false);
  await screenshot('tizen-profile-picker.png');
  await evaluate(`document.querySelector('.tv-viewer').focus()`);
  await key('ArrowDown',40);await key('ArrowDown',40);await key('ArrowDown',40);
  const offscreen=await evaluate(`(()=>{const r=document.activeElement.getBoundingClientRect();return {top:r.top,bottom:r.bottom,scroll:scrollY,focused:document.activeElement.classList.contains('tv-focused')};})()`);
  assert.ok(offscreen.scroll>0 && offscreen.bottom<=720 && offscreen.focused,JSON.stringify(offscreen));
  checks.push('remote arrows reach off-screen profile rows and scroll the focus ring into view');
  await evaluate(`document.querySelector('[data-focus-key="viewer-${child.id}"]').focus()`);await key('Enter',13);
  await waitFor('document.querySelector("[role=dialog]")!==null');
  await evaluate(`for(const digit of ['5','6','7','8'])document.querySelector('button[aria-label="'+digit+'"]').click()`);
  await clickText('Continue');
  // A signed-in profile gets the Kiosk Studio display, not a fixed screen: the
  // same pages, My day Home and exit control as the household kiosk. My day
  // leads with the next chore and counts all fourteen in its progress text.
  await waitFor(`document.querySelector('.kiosk-root')!==null && document.body.innerText.includes('My task 1') && document.body.innerText.includes('0 of 14 chores done')`);
  assert.equal(await evaluate(`[...document.querySelectorAll('.kiosk-list__name')].filter(node=>node.textContent.startsWith('My task ')).length`),1,'the My day page leads with the next chore');
  assert.equal(await evaluate(`document.querySelector('.kiosk-panel--my-day .kiosk-panel__head p')?.textContent`),'0 of 14 chores done','all fourteen chores are counted even though My day leads with the next one');
  const text=await evaluate('document.body.innerText');assert.ok(text.includes('My day'));assert.ok(text.includes('Movie night'));assert.ok(text.includes('My school event'));assert.ok(!text.includes('Sibling private'));assert.equal(await evaluate(`document.querySelector('.sidebar')`),null);
  await screenshot('tizen-child-my-day.png');
  assert.ok(await evaluate(`document.querySelector('.kiosk-exit')!==null`),'the signed-in kiosk offers Exit kiosk');
  assert.ok(await evaluate(`document.activeElement.closest('.kiosk-root')!==null || document.activeElement===document.body`));
  checks.push('a signed-in child gets the Kiosk Studio pages with their own day');
  await remote(406);await waitFor(`document.querySelector('[data-tv-screen=profiles]')!==null`);
  await evaluate(`document.querySelector('[data-focus-key="viewer-${parent.id}"]').click()`);
  await waitFor('document.querySelector("[role=dialog]")!==null');
  await waitFor(`document.activeElement?.getAttribute('aria-label')==='1'`);
  assert.equal(await pinCount(),0,'the PIN starts empty');
  // Remote number keys, including a synthetic keyCode-only event, enter the
  // PIN without moving keypad focus or printing the digits.
  await numericKey('9');await remoteNumber('8');
  assert.equal(await pinCount(),2,'remote number keys enter the profile PIN');
  assert.equal(await focusedControl(),'1','number keys do not move the keypad focus');
  assert.equal(await evaluate(`document.querySelectorAll('.tv-viewer-pin__dot').length`),2,'remote digits are shown only as dots');
  assert.equal(await evaluate(`document.querySelector('.tv-viewer-pin__display')?.textContent.includes('98')`),false,'the PIN sequence is never printed');
  await key('Backspace',8);
  assert.equal(await pinCount(),1,'remote Backspace removes the last PIN digit');
  assert.equal(await focusedControl(),'1','Backspace does not move the keypad focus');
  // The arrow-key keypad still works. Clear the leftover digit with arrows
  // and OK, then enter 1-2-3-4 with the keypad.
  assert.equal(await press('ArrowDown',40),'4');
  assert.equal(await press('ArrowDown',40),'7');
  assert.equal(await press('ArrowDown',40),'Clear');
  await press('Enter',13);
  assert.equal(await pinCount(),0,'Clear removes the remaining digit');
  assert.equal(await press('ArrowUp',38),'7');
  assert.equal(await press('ArrowUp',38),'4');
  assert.equal(await press('ArrowUp',38),'1');
  await press('Enter',13);
  assert.equal(await pinCount(),1,'OK enters the focused 1');
  assert.equal(await press('ArrowRight',39),'2');
  await press('Enter',13);
  assert.equal(await pinCount(),2,'OK enters the focused 2');
  assert.equal(await press('ArrowRight',39),'3');
  await press('Enter',13);
  assert.equal(await pinCount(),3,'OK enters the focused 3');
  assert.equal(await press('ArrowDown',40),'6');
  assert.equal(await press('ArrowLeft',37),'5');
  assert.equal(await press('ArrowLeft',37),'4');
  await press('Enter',13);
  assert.equal(await pinCount(),4,'OK enters the focused 4');
  // Both inputs write the same secret: add a remote digit, remove it, and keep
  // the correct 4-digit PIN for Continue.
  await numericKey('5');
  assert.equal(await pinCount(),5,'remote number keys still append after keypad entry');
  assert.equal(await focusedControl(),'4','number keys still leave keypad focus alone');
  await key('Backspace',8);
  assert.equal(await pinCount(),4,'Backspace returns to the correct PIN length');
  assert.equal(await evaluate(`document.querySelectorAll('.tv-viewer-pin__dot').length`),4,'the entered PIN is shown only as dots');
  assert.equal(await evaluate(`document.querySelector('.tv-viewer-pin__display')?.textContent.includes('1234')`),false,'the PIN sequence is never printed');
  assert.equal(await press('ArrowDown',40),'7');
  assert.equal(await press('ArrowDown',40),'Clear');
  assert.match(await press('ArrowDown',40),/Use the TV keyboard for a password/);
  assert.equal(await press('ArrowDown',40),'Continue');
  await press('Enter',13);
  await waitFor(`document.querySelector('.kiosk-root')!==null && document.body.innerText.includes('My day')`);
  checks.push('the profile PIN accepts remote number keys and Backspace or the arrow-key keypad, keeps focus, and shows digits only as dots');
  await remote(406);await waitFor(`document.querySelector('[data-tv-screen=profiles]')!==null`);
  await waitFor(`document.querySelector('[data-focus-key="viewer-household"]:not([disabled])')!==null`);
  await evaluate(`document.querySelector('[data-focus-key="viewer-household"]').click()`);
  await waitFor(`document.querySelector('.kiosk-root')!==null`);
  assert.equal(await evaluate(`document.querySelector('[role=dialog]')!==null`),false,'the family overview opens without a PIN');
  assert.ok(await evaluate(`document.body.innerText.includes('Family overview')`),'the family overview page is open');
  await waitFor(`document.querySelectorAll('.kiosk-slot').length>=2`);
  const familyFill=await evaluate(`[...document.querySelectorAll('.kiosk-slot')].map(slot=>{const panel=slot.querySelector('.kiosk-panel');const a=slot.getBoundingClientRect(),b=panel?.getBoundingClientRect();return {slot:a.height,panel:b?.height??0};})`);
  assert.ok(familyFill.length>=2&&familyFill.every(item=>Math.abs(item.slot-item.panel)<2),'every family panel fills its grid slot: '+JSON.stringify(familyFill));
  assert.equal(await evaluate(`document.querySelectorAll('.kiosk-chore--action').length`),0,'the family overview has no chore actions');
  await evaluate(`[...document.querySelectorAll('button')].find(button => button.textContent.includes('Switch profile')).click()`);
  await waitFor(`document.querySelector('[data-tv-screen=profiles]')!==null`);
  // A remote Back from the family view must also leave Kiosk mode, so a reload
  // cannot trap the next person back on the family overview.
  await waitFor(`document.querySelector('[data-focus-key="viewer-household"]:not([disabled])')!==null`);
  await evaluate(`document.querySelector('[data-focus-key="viewer-household"]').click()`);
  await waitFor(`document.querySelector('.kiosk-root')!==null`);
  await remote(406);
  await waitFor(`document.querySelector('[data-tv-screen=profiles]')!==null`);
  checks.push('child tiles open personal chores/rewards/dates; adult tiles require a PIN; the family overview opens without a PIN and Switch profile/Back returns to the picker');
  await call('Page.reload');await delay(250);await waitFor(`document.querySelector('[data-tv-screen=profiles]')!==null`);
  await remote(10009);assert.equal(await evaluate(`document.documentElement.dataset.mode`),'tv');assert.ok(await evaluate(`document.querySelector('[data-tv-screen=profiles]')!==null`));

  const fields=['bg','bg2','bg3','panel','panel2','panel3','line','lineSoft','text','text2','muted','muted2','accent','accentBright','accentDeep','accent2','onAccent','focus','green','amber','purple','pink','teal','red'];
  const appearance={theme:{id:'slate',auto:false,darkId:'slate',lightId:'warm',custom:{...Object.fromEntries(fields.map(k=>[k,'#202832'])),mode:'dark',bgImage:'none'}},background:{kind:'weather',value:'countryside-v1',fit:'contain',position:'center'},tint:37,tintMode:'dark',blur:0,panelOpacity:91,preset:'custom'};
  assert.equal(weatherCalls,0);
  // Weather ambience is off for the canvas block so the painted-pixel check
  // measures the seasonal showings rather than the rain already on the canvas.
  await adminRequest('/api/settings','PATCH',{settings:{weather:{enabled:true,provider:'open-meteo',latitude:38.9,longitude:-77.04,units:'fahrenheit',effects:false},displayAppearance:appearance,displayEffects:{enabled:true,seasonal:false,celebrations:false,disableLowPower:true,lowPower:false,frequencySeconds:5,durationSeconds:5,speed:1,size:64,effects:['hearts','snowflakes'],customStart:today,customEnd:today}}});
  // The reload may still be opening the event stream when the PATCH lands;
  // ask for a settings resync so this check never depends on connect timing.
  await evaluate(`window.dispatchEvent(new CustomEvent('fcc:change',{detail:{scopes:['settings']}}))`);
  // Rain keeps the cloudy photograph: the moving particles are the only
  // precipitation, so a still rain image would read as a second, frozen layer.
  await waitFor(`document.documentElement.style.getPropertyValue('--app-bg-image').includes('/cloudy/')`);
  assert.equal(weatherCalls,1);assert.equal(await evaluate(`document.documentElement.style.getPropertyValue('--panel-alpha')`),'0.91');assert.ok(await evaluate(`document.documentElement.style.getPropertyValue('--app-bg-size')==='contain'`));
  // The seasonal layer is one canvas now. `data-scenes` is published by the
  // renderer itself, so these checks see the real showing list instead of DOM
  // nodes that no longer exist.
  await waitFor(`document.querySelector('.display-effects__canvas')!==null`);
  await evaluate(`window.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))`);
  await waitFor(`document.querySelector('.display-effects').dataset.idle==='false'`);
  assert.equal(await evaluate(`document.querySelector('.display-effects').dataset.paused`),'false');
  assert.equal(await evaluate(`document.querySelector('.display-effects__canvas').dataset.scenes`),'0');
  const paintedPixels=()=>evaluate(`(()=>{const canvas=document.querySelector('.display-effects__canvas');const data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let lit=0;for(let i=3;i<data.length;i+=4)if(data[i])lit++;return lit;})()`);
  await delay(200);
  const paintedBefore=await paintedPixels();
  // A preview is explicit and ignores the idle gate; seven distinct effects
  // still stop at the renderer's four-showing cap.
  await evaluate(`for(const effect of ['hearts','confetti','balloons','leaves','bats','snowflakes','fireworks'])window.dispatchEvent(new CustomEvent('fcc:effects-preview',{detail:effect}))`);
  await waitFor(`Number(document.querySelector('.display-effects__canvas').dataset.scenes)>0`);
  assert.equal(await evaluate(`Number(document.querySelector('.display-effects__canvas').dataset.scenes)`),4);
  // `add` records a showing at once; the next animation frame paints it.
  await evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
  const paintedAfter=await paintedPixels();
  assert.ok(paintedAfter>paintedBefore,'the seasonal showings add painted pixels: '+paintedBefore+' -> '+paintedAfter);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.display-effects')).pointerEvents`),'none');
  await screenshot('tizen-weather-and-effects.png');
  const beforeMetrics=Object.fromEntries((await call('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
  await delay(1500);
  const afterMetrics=Object.fromEntries((await call('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
  const performanceResult={sampleSeconds:1.5,maxShowings:4,mainThreadTaskSeconds:afterMetrics.TaskDuration-beforeMetrics.TaskDuration,jsHeapMB:Math.round(afterMetrics.JSHeapUsedSize/1048576),domNodes:afterMetrics.Nodes,environment:'Chrome source/dev preview; not a physical TV benchmark'};
  console.log('Performance reference: '+JSON.stringify(performanceResult));
  // Previews live six seconds; let them clear before testing the idle gate.
  await waitFor(`document.querySelector('.display-effects__canvas').dataset.scenes==='0'`);
  // Decoration waits for the exact shared window with no deliberate input.
  // Reset activity, then move the page clock to just under the boundary and
  // past it rather than sleeping for a minute.
  assert.equal(IDLE_WINDOW_MS,60_000,'the shared idle window is one minute');
  await evaluate(`window.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))`);
  await waitFor(`document.querySelector('.display-effects').dataset.idle==='false'`);
  await evaluate(`window.__fccRealNow=Date.now;Date.now=()=>window.__fccRealNow()+${IDLE_WINDOW_MS-5000}`);
  await delay(1200);
  assert.equal(await evaluate(`document.querySelector('.display-effects').dataset.idle`),'false');
  assert.equal(await evaluate(`document.querySelector('.display-effects__canvas').dataset.scenes`),'0');
  await evaluate(`Date.now=()=>window.__fccRealNow()+${IDLE_WINDOW_MS+1000}`);
  await waitFor(`document.querySelector('.display-effects').dataset.idle==='true'`);
  await waitFor(`Number(document.querySelector('.display-effects__canvas').dataset.scenes)>0`);
  const idleScenes=await evaluate(`Number(document.querySelector('.display-effects__canvas').dataset.scenes)`);
  assert.ok(idleScenes>=1&&idleScenes<=4,JSON.stringify({idleScenes}));
  // Deliberate input ends idle immediately; a showing already on screen runs out.
  await evaluate(`window.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))`);
  await waitFor(`document.querySelector('.display-effects').dataset.idle==='false'`);
  await evaluate(`Date.now=window.__fccRealNow;delete window.__fccRealNow`);
  checks.push('decoration waits for the 60-second idle window, previews stop at four showings, and a tap ends idle');
  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await waitFor(`document.querySelector('.display-effects').dataset.paused==='true'`);
  await waitFor(`document.querySelector('.display-effects__canvas').dataset.scenes==='0'`);
  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  await waitFor(`document.querySelector('.display-effects').dataset.paused==='false'`);
  await adminRequest('/api/settings','PATCH',{settings:{displayEffects:{enabled:true,seasonal:false,celebrations:false,disableLowPower:true,lowPower:true,frequencySeconds:5,durationSeconds:5,speed:1,size:64,effects:['hearts'],customStart:today,customEnd:today}}});
  await waitFor(`document.querySelector('.display-effects').dataset.paused==='true'`);
  weatherCode=0;run('UPDATE display_weather_cache SET refresh_at=0');
  await evaluate(`window.dispatchEvent(new CustomEvent('fcc:change',{detail:{scopes:['settings']}}))`);
  // Clear weather changes the photograph (rain and snow both use the cloudy
  // one); fit and panel opacity must survive the change.
  await waitFor(`document.documentElement.style.getPropertyValue('--app-bg-image').includes('/clear/')`);
  assert.equal(await evaluate(`document.documentElement.style.getPropertyValue('--panel-alpha')`),'0.91');
  checks.push('weather is opt-in and locally preloaded, changes condition without resetting fit/opacity, effects stay bounded/noninteractive, and reduced-motion/low-power pause them');
  // Leave the TV shell so the page banner and the Alerts route are reachable;
  // the hazard sky is already mounted on this same screen. A manager unlocks
  // this test TV screen from another device (the Node admin client) first, as
  // the kiosk-lock design requires, so the same browser profile can act as an
  // ordinary computer.
  const screens=await adminRequest('/api/frame/devices');
  for(const screen of screens.screens) await adminRequest('/api/frame/device','PUT',{key:screen.key,kioskLocked:false});
  await call('Network.setCookie',{name:cookieName,value:cookieValue,url:base});
  await evaluate(`sessionStorage.removeItem('fcc.tvShell');localStorage.setItem('fcc.mode','web')`);
  // One alert snapshot feeds the banner, the hazard sky and the Alerts page.
  const watched=await adminRequest('/api/alerts/locations','POST',{label:'Boulder, CO',latitude:40.015,longitude:-105.27});
  await adminRequest('/api/alerts/refresh','POST');
  await navigate(base+'/alerts?tv=0');
  // This browser was the TV, so its saved screen key belongs to the locked TV
  // row and its TV page can write the shell key back before it unloads. Drop
  // both on the web address and reload so it becomes an ordinary browser.
  await evaluate(`sessionStorage.removeItem('fcc.tvShell');localStorage.removeItem('fcc.frame.device');localStorage.removeItem('fcc.frame.name')`);
  await call('Page.reload');
  await delay(300);
  await waitFor(`document.readyState === 'complete' && location.href === ${JSON.stringify(base+'/alerts?tv=0')} && document.documentElement.dataset.mode === 'web'`);
  await waitFor(`document.querySelector('.alert-banner')!==null && document.body.innerText.includes('Flood Warning')`);
  await waitFor(`document.querySelector('.display-effects').dataset.emergency==='flood'`);
  await waitFor(`document.querySelectorAll('.alert-card').length===1`);
  assert.ok(await evaluate(`document.querySelector('.alert-card').innerText.includes('Move to higher ground now.')`));
  // Check now applies the snapshot the POST returned, rather than joining an
  // older GET that a broadcast may have started.
  const alertPosts=()=>requests.filter(request=>{try{return new URL(request.url).pathname==='/api/alerts/refresh'&&request.method==='POST';}catch{return false;}}).length;
  const beforeCheckGets=alertGets();
  const beforeCheckPosts=alertPosts();
  await clickText('Check now');
  await delay(800);
  assert.equal(alertPosts(),beforeCheckPosts+1,'Check now asks the server once');
  assert.equal(alertGets(),beforeCheckGets,'Check now does not add another read');
  checks.push('Check now applies the POST snapshot without a second read');
  // One broadcast must produce one GET for all three readers, not one each.
  const beforeBroadcast=await settledAlertGets();
  await evaluate(`window.dispatchEvent(new CustomEvent('fcc:change',{detail:{scopes:['alerts']}}))`);
  for(let i=0;i<80&&(alertGets()===beforeBroadcast||openAlertGets.size>0);i++)await delay(100);
  assert.equal(alertGets(),beforeBroadcast+1,'one alert broadcast makes one request');
  await delay(500);
  assert.equal(alertGets(),beforeBroadcast+1,'the banner, sky and page do not poll separately');
  checks.push('the banner, the flood sky and the Alerts page all show the one official alert snapshot from one request');
  await screenshot('alerts-shared-feed.png');
  // End the synthetic warning the official way: a successful fetch that no
  // longer lists it, then remove the place.
  nwsFeatures=[];
  await adminRequest('/api/alerts/refresh','POST');
  await adminRequest('/api/alerts/locations/'+watched.location.id,'DELETE');
  await navigate(base+'/settings?tv=0');await waitFor('document.querySelector(".settings-nav")!==null');
  await evaluate(`[...document.querySelectorAll('.settings-nav button')].find(b=>b.innerText.includes('Branding & Appearance')).click()`);
  await waitFor('document.body.innerText.includes("Save decorative effects")');
  await fill('City or ZIP/postal code','Springfield, VA');await clickText('Search location');
  await waitFor('document.body.innerText.includes("Springfield, Virginia, United States")');
  await clickText('Springfield, Virginia, United States');
  assert.equal(await evaluate(`document.querySelector('input[min="-90"]').value`),'38.789');
  await clickText('Save weather settings');
  await waitFor('document.body.innerText.includes("Weather settings saved")');
  const savedWeather=await adminRequest('/api/bootstrap');
  assert.equal(savedWeather.household.settings.weather.latitude,38.789);
  checks.push('city/ZIP search shows matching places, fills coordinates and saves the chosen weather location');
  await screenshot('display-weather-settings.png');
  await evaluate(`navigator.serviceWorker.register('/sw.js')`);
  const sw=await evaluate(`navigator.serviceWorker.ready.then(()=>caches.open('fcc-v5')).then(cache=>Promise.all(['clear','cloudy'].flatMap(c=>['dawn','day','dusk','night'].map(p=>cache.match('/weather/countryside-v1/images/'+c+'/'+p+'.webp').then(r=>!!r&&r.headers.get('content-type').includes('image/')))))).then(a=>a.every(Boolean))`);
  assert.equal(sw,true);checks.push('the 8 rain-free landscape images are cached locally and settings are available from the administrator screen');
  assert.deepEqual(exceptions,[]);
  console.log(JSON.stringify({result:'passed',screenshots:dir,checks,performance:performanceResult}));
} finally {
  ws?.close();
  if(chrome.exitCode===null){const exited=once(chrome,'exit');chrome.kill('SIGTERM');await exited;}
  await vite.close();await app.close();
}
