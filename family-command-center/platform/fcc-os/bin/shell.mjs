#!/usr/bin/env node
/** Loopback-only startup UI; no privileged commands or household credentials. */
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir,open,rename} from 'node:fs/promises';
const address='127.0.0.1',port=Number(process.env.FCC_OS_SHELL_PORT??8125);
const origin=`http://${address}:${port}`;
const preferences=process.env.FCC_OS_KIOSK_DATA??'/var/lib/fcc-os/kiosk';
export function serverOrigin(value){
  const url=new URL(value.trim());
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw new Error('Enter an HTTP or HTTPS server address without a password or invitation token.');
  return url.origin;
}
const page=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FCC OS</title><link rel="stylesheet" href="/style.css"><main><h1>FCC OS</h1><p>Your household. Your hardware. Your data.</p><h2 id="title">Checking household storage…</h2><p id="status" role="status"></p><form id="connect" hidden><label>Household server address<input id="address" type="url" placeholder="http://fcc.local:8123" required></label><button>Connect to household</button></form><button id="open" hidden>Open Family Command Center</button><button id="retry">Check again</button><p class="small">Prototype: network configuration and authenticated appliance maintenance are still in development. No internal disks are formatted or repaired automatically.</p></main><script src="/shell.js"></script></html>`;
const script=`let state;const status=document.getElementById('status'),title=document.getElementById('title'),open=document.getElementById('open');async function refresh(){try{state=await fetch('/api/status',{cache:'no-store'}).then(r=>r.json());title.textContent=state.ok?(state.role==='display'?'Connect this display':'Your household appliance'):'Storage needs attention';status.textContent=state.message;document.getElementById('connect').hidden=!state.ok||state.role!=='display';open.hidden=!state.ok||!state.ready;open.textContent=state.mode==='temporary'?'Continue — local changes will not be saved':'Open Family Command Center';if(state.ok&&state.ready&&state.mode!=='temporary')location.replace(state.url);}catch{status.textContent='The startup screen could not contact its local service. Please try again.';}}open.onclick=()=>{if(state?.ok&&state.ready)location.replace(state.url);};document.getElementById('retry').onclick=refresh;document.getElementById('connect').onsubmit=async e=>{e.preventDefault();try{const r=await fetch('/api/connect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:document.getElementById('address').value})});const result=await r.json();if(!r.ok)throw new Error(result.message);status.textContent='Connected. Approve this display using your signed-in phone.';location.assign(result.url);}catch(error){status.textContent=error.message;}};refresh();setInterval(refresh,5000);`;
async function storage(file){try{return JSON.parse(await readFile(file,'utf8'));}catch{return {ok:false,mode:'recovery',role:'standalone',message:'Storage could not be checked. FCC has not been started.'};}}
export function makeShell({preferencesPath=preferences,statusFile=process.env.FCC_OS_STATUS??'/run/fcc-os/status.json'}={}){return createServer(async(request,response)=>{
  response.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  response.setHeader('Cache-Control','no-store');
  const json=(status,value)=>{response.writeHead(status,{'Content-Type':'application/json'});response.end(JSON.stringify(value));};
  if(request.headers.host!==`127.0.0.1:${port}`)return json(421,{message:'Use the appliance screen.'});
  if(request.method==='GET'&&request.url==='/'){response.setHeader('Content-Type','text/html');return response.end(page);}
  if(request.method==='GET'&&request.url==='/shell.js'){response.setHeader('Content-Type','text/javascript');return response.end(script);}
  if(request.method==='GET'&&request.url==='/style.css'){response.setHeader('Content-Type','text/css');return response.end('body{margin:0;background:#13202c;color:#eef7f5;font:22px system-ui;min-height:100vh;display:grid;place-items:center}main{max-width:760px;padding:40px}h1{color:#53c7bc}button,input{font:inherit;padding:18px;border-radius:12px;margin:10px 0;display:block}button{background:#53c7bc;border:0;cursor:pointer}input{width:90%}.small{font-size:16px;color:#b5c9cf}[hidden]{display:none!important}');}
  if(request.method==='GET'&&request.url==='/api/status'){
    const state=await storage(statusFile);let ready=false,url='http://127.0.0.1:8123/';
    if(state.ok&&state.role!=='display'){try{const result=await fetch(url+'api/health',{signal:AbortSignal.timeout(2000)});ready=result.ok&&(await result.json()).ok===true;}catch{}}
    if(state.ok&&state.role==='display'){
      try{const saved=JSON.parse(await readFile(preferencesPath+'/server.json','utf8'));const remote=serverOrigin(saved.url);const result=await fetch(remote+'/api/health',{redirect:'error',signal:AbortSignal.timeout(2000)});ready=result.ok&&(await result.json()).ok===true;url=remote+'/?tv=1';}catch{}
    }
    if(state.ok&&state.role!=='display'&&!ready)state.message+=' Waiting for the household server; this screen will reconnect automatically.';
    return json(200,{...state,ready,url});
  }
  if(request.method==='POST'&&request.url==='/api/connect'){
    if(request.headers.origin!==origin||!request.headers['content-type']?.startsWith('application/json'))return json(403,{message:'Use the appliance screen.'});
    const state=await storage(statusFile);if(!state.ok||state.role!=='display')return json(409,{message:'This appliance is not an available display-only device.'});
    try{
      let text='';for await(const chunk of request){text+=chunk;if(text.length>2048)throw new Error('Server address is too long.');}
      const url=serverOrigin(JSON.parse(text).url);
      const health=await fetch(url+'/api/health',{redirect:'error',signal:AbortSignal.timeout(4000)});
      if(!health.ok||(await health.json()).ok!==true)throw new Error('That address did not answer as an FCC server.');
      await mkdir(preferencesPath,{recursive:true});
      const temporary=preferencesPath+'/server.json.tmp';
      await writeFile(temporary,JSON.stringify({url}),{mode:0o600});
      const file=await open(temporary,'r+');try{await file.sync();}finally{await file.close();}
      await rename(temporary,preferencesPath+'/server.json');
      return json(200,{url:url+'/?tv=1'});
    }catch(error){return json(400,{message:error.message});}
  }
  return json(404,{message:'Not found'});
});}
if(process.argv[1]?.endsWith('/shell.mjs'))makeShell().listen(port,address);
