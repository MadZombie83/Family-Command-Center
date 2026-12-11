#!/usr/bin/env node
/**
 * Deterministic FCC OS VM boot validation.
 *
 * This is a test harness, not an installer. It creates an isolated QEMU virtual
 * machine, boots one candidate ISO, waits for the FCC health endpoint, and, for
 * persistent mode, extracts the household database after a clean poweroff.
 *
 * Boot menu selection is state-driven:
 *  - UEFI menus are read from the serial console; the harness waits for the
 *    visible menu before sending the selected entry.
 *  - BIOS menus are read from QEMU's VGA screenshot with tesseract; the harness
 *    waits for the visible menu before sending the selected entry.
 *
 * No host port is fixed. No key is sent on a timer.
 *
 * Every result records the ISO byte size and SHA-256 plus the harness file's
 * own SHA-256, git commit and dirty state, so a result cannot be presented as
 * validation of a different artifact. --expect-iso-sha256 refuses to boot a
 * different ISO before QEMU starts.
 *
 * --expect-startup-refusal is the negative control: boot the persistent entry
 * with no persistence media and require that FCC never answers /api/health even
 * after the appliance finishes booting. A normal run proves the success path
 * only; the fail-closed claim needs this control.
 */
import {spawn,spawnSync} from 'node:child_process';
import {createServer,request} from 'node:http';
import {closeSync,copyFileSync,createReadStream,createWriteStream,existsSync,mkdtempSync,openSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {access,copyFile,mkdir,readFile,realpath,stat,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import net from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';

export const MODES=Object.freeze(['persistent','temporary','recovery']);
export const FIRMWARE=Object.freeze(['bios','uefi']);
const DEFAULT_DATABASE='/var/lib/fcc/family-command-center.db';
const OVMF_CODE=['/usr/share/OVMF/OVMF_CODE_4M.fd','/usr/share/OVMF/OVMF_CODE.fd'];
const OVMF_VARS=['/usr/share/OVMF/OVMF_VARS_4M.fd','/usr/share/OVMF/OVMF_VARS.fd'];
const VALUE_FLAGS=new Set(['firmware','mode','iso','persistence-image','persistence-bus','output','database-path','expect-db-sha256','expect-iso-sha256','refusal-settle-ms','timeout-ms','memory-mib','ovmf-vars']);
const FLAG_FLAGS=new Set(['expect-startup-refusal']);
const SHA256=/^[0-9a-f]{64}$/i;
export const MENU_ENTRIES=Object.freeze({persistent:'Persistent live mode',temporary:'Temporary live mode - local changes are not saved',recovery:'Install FCC OS - not available in this prototype'});
const MENU_DOWNS=Object.freeze({persistent:0,temporary:1,recovery:2});

const usage=`Usage:
  node platform/fcc-os/tests/boot-harness.mjs \\
    --firmware bios|uefi --mode persistent|temporary|recovery \\
    --iso FCC-OS-Live-amd64.iso --output NEW_DIRECTORY \\
    [--persistence-image fcc-persistence.dat] [--persistence-bus usb|virtio] \\
    --expect-db-sha256 64_HEX_CHARACTERS (persistent mode) \\
    [--database-path /var/lib/fcc/family-command-center.db] \\
    [--timeout-ms 300000] [--memory-mib 1536] [--ovmf-vars OVMF_VARS_4M.fd]

Persistent mode requires a writable ext4 persistence image. Boot a COPY when
you need to preserve the original. Temporary mode never attaches persistence
storage. The output directory must not exist. --persistence-bus selects how the
image reaches the guest: usb (a removable stick partition, the default) or
virtio (a non-removable disk, which is what Ventoy's device-mapper backend
looks like).

Evidence identity: every result records the ISO byte size and SHA-256 and the
harness file's SHA-256, git commit and dirty state. Pass --expect-iso-sha256 to
refuse a different ISO before QEMU starts.

--expect-startup-refusal boots the persistent entry with no persistence media
and requires that FCC never answers /api/health. It proves the fail-closed path;
it is not a normal boot and cannot be combined with --expect-db-sha256.
--mode recovery boots the installer entry instead: FCC must not start and the
household database on a cleaned copy of the media must stay byte-identical.

The harness refuses fixed host ports. UEFI menu selection uses the GRUB serial
console. All BIOS validation requires tesseract for the VGA menu, and\n--expect-startup-refusal reads the notice off the startup screen with it.`;

export function menuDownCount(entry){
  if(!Object.hasOwn(MENU_DOWNS,entry))throw new Error(`Unsupported boot entry: ${entry}`);
  return MENU_DOWNS[entry];
}

function nextValue(argv,index,name){
  const value=argv[index+1];
  if(!value||value.startsWith('--'))throw new Error(`--${name} needs a value.`);
  return value;
}

export function parseOptions(argv){
  const options={};
  for(let index=0;index<argv.length;index++){
    const argument=argv[index];
    if(argument==='--help'||argument==='-h')return {help:true};
    if(!argument.startsWith('--'))throw new Error(`Unexpected argument: ${argument}`);
    const name=argument.slice(2);
    if(FLAG_FLAGS.has(name)){options[name]=true;continue;}
    if(!VALUE_FLAGS.has(name))throw new Error(`Unknown option: ${argument}`);
    options[name]=nextValue(argv,index,name);
    index+=1;
  }
  const refusal=options['expect-startup-refusal']===true;
  if(!options.firmware||!FIRMWARE.includes(options.firmware))throw new Error(`Choose --firmware ${FIRMWARE.join('|')}.`);
  if(!options.mode||!MODES.includes(options.mode))throw new Error(`Choose --mode ${MODES.join('|')}.`);
  if(!options.iso||!options.output)throw new Error('Both --iso and --output are required.');
  if(options.mode==='recovery'&&refusal)throw new Error('--expect-startup-refusal is the persistent entry; use --mode recovery for the installer entry.');
  if(options.mode==='recovery'&&options['expect-db-sha256'])throw new Error('Recovery mode has no database to compare; drop --expect-db-sha256.');
  if(refusal&&options.mode!=='persistent')throw new Error('--expect-startup-refusal boots the persistent entry with no persistence media; choose --mode persistent.');
  if(refusal&&options['persistence-image'])throw new Error('--expect-startup-refusal proves the guard refuses without persistence storage; drop --persistence-image.');
  if(refusal&&options['expect-db-sha256'])throw new Error('--expect-startup-refusal has no database to compare; drop --expect-db-sha256.');
  if(options.mode==='persistent'&&!refusal&&!options['persistence-image'])throw new Error('Persistent mode requires --persistence-image.');
  if(options.mode==='persistent'&&!refusal&&!options['expect-db-sha256'])throw new Error('Persistent mode requires --expect-db-sha256 so unchanged means compared, not assumed.');
  if(options.mode==='temporary'&&options['expect-db-sha256'])throw new Error('Temporary mode has no persistent database to compare.');
  const persistenceBus=options['persistence-bus']??'usb';
  if(!['usb','virtio'].includes(persistenceBus))throw new Error('--persistence-bus must be usb or virtio.');
  if(options['persistence-bus']&&options.mode!=='persistent')throw new Error('--persistence-bus only describes how a persistent image is attached; drop it for this mode.');
  if(options['persistence-bus']&&!options['persistence-image'])throw new Error('--persistence-bus needs --persistence-image.');
  if(options['expect-db-sha256']&&!SHA256.test(options['expect-db-sha256']))throw new Error('--expect-db-sha256 must be a 64-character SHA-256.');
  if(options['expect-iso-sha256']&&!SHA256.test(options['expect-iso-sha256']))throw new Error('--expect-iso-sha256 must be a 64-character SHA-256.');
  const timeout=options['timeout-ms']===undefined?300000:Number(options['timeout-ms']);
  if(!Number.isInteger(timeout)||timeout<30000||timeout>1800000)throw new Error('--timeout-ms must be an integer from 30000 to 1800000.');
  const memory=options['memory-mib']===undefined?1536:Number(options['memory-mib']);
  if(!Number.isInteger(memory)||memory<1024||memory>8192)throw new Error('--memory-mib must be an integer from 1024 to 8192.');
  const refusalSettle=options['refusal-settle-ms']===undefined?30000:Number(options['refusal-settle-ms']);
  if(!Number.isInteger(refusalSettle)||refusalSettle<5000||refusalSettle>300000)throw new Error('--refusal-settle-ms must be an integer from 5000 to 300000.');
  const databasePath=options['database-path']??DEFAULT_DATABASE;
  if(!databasePath.startsWith('/')||/\s/.test(databasePath)||databasePath.split('/').includes('..'))throw new Error('--database-path must be an absolute path without whitespace or "..".');
  const output=path.resolve(options.output);
  if(output===path.parse(output).root||['/dev/','/proc/','/sys/'].some(prefix=>output.startsWith(prefix)))throw new Error('Choose a new regular output directory.');
  return {
    firmware:options.firmware,
    mode:options.mode,
    iso:path.resolve(options.iso),
    persistenceImage:options['persistence-image']?path.resolve(options['persistence-image']):null,
    persistenceBus,
    output,
    databasePath,
    expectDbSha256:options['expect-db-sha256']?.toLowerCase()??null,
    expectIsoSha256:options['expect-iso-sha256']?.toLowerCase()??null,
    expectStartupRefusal:refusal,
    refusalSettleMs:refusalSettle,
    timeoutMs:timeout,
    memoryMib:memory,
    ovmfVars:options['ovmf-vars']?path.resolve(options['ovmf-vars']):null,
  };
}

function delay(milliseconds){return new Promise(resolve=>setTimeout(resolve,milliseconds));}

export async function fileSha256(filename){
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(filename))hash.update(chunk);
  return hash.digest('hex');
}

/** Identify the harness file and the commit it came from, so evidence names its artifact. */
export function harnessIdentity(){
  const harnessPath=fileURLToPath(import.meta.url);
  const root=path.resolve(path.dirname(harnessPath),'..','..','..');
  const revision=spawnSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'});
  const commit=revision.status===0?revision.stdout.trim():null;
  let dirty=null;
  if(commit){
    const relative=path.relative(root,harnessPath).split(path.sep).join('/');
    const status=spawnSync('git',['-C',root,'status','--porcelain','--',relative],{encoding:'utf8'});
    dirty=status.status===0?status.stdout.trim()!=='':null;
  }
  return {path:harnessPath,sha256:createHash('sha256').update(readFileSync(harnessPath)).digest('hex'),commit,dirty};
}

async function firstExisting(candidates){
  for(const candidate of candidates){try{await access(candidate);return candidate;}catch{}}
  return null;
}

async function waitForFile(filename,timeoutMs){
  const deadline=Date.now()+timeoutMs;
  while(Date.now()<deadline){
    try{await access(filename);return;}catch{}
    await delay(100);
  }
  throw new Error(`QEMU did not create ${filename}.`);
}

async function openUnixSocket(socketPath,timeoutMs,onData){
  await waitForFile(socketPath,timeoutMs);
  const socket=net.createConnection(socketPath);
  socket.setEncoding('utf8');
  socket.on('data',onData);
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error(`Unix socket ${socketPath} connection timed out.`)),timeoutMs);
    socket.once('connect',()=>{clearTimeout(timer);resolve();});
    socket.once('error',error=>{clearTimeout(timer);reject(error);});
  });
  return socket;
}

async function getFreePort(){
  return new Promise((resolve,reject)=>{
    const server=createServer();
    server.unref();
    server.on('error',reject);
    server.listen(0,'127.0.0.1',()=>{
      const port=server.address().port;
      server.close(error=>error?reject(error):resolve(port));
    });
  });
}

class QmpClient{
  constructor(socketPath,timeoutMs=15000){
    this.socketPath=socketPath;
    this.timeoutMs=timeoutMs;
    this.pending=new Map();
    this.buffer='';
    this.nextId=0;
    this.greeted=false;
  }
  async connect(){
    this.socket=await openUnixSocket(this.socketPath,this.timeoutMs,data=>this.receive(data));
    this.socket.on('error',error=>this.rejectAll(error));
    this.socket.on('close',()=>this.rejectAll(new Error('QMP socket closed.')));
    const deadline=Date.now()+this.timeoutMs;
    while(!this.greeted&&Date.now()<deadline)await delay(50);
    if(!this.greeted)throw new Error('QMP greeting was not received.');
    await this.command('qmp_capabilities');
  }
  receive(data){
    this.buffer+=data;
    for(;;){
      const newline=this.buffer.indexOf('\n');
      if(newline<0)return;
      const line=this.buffer.slice(0,newline).trim();
      this.buffer=this.buffer.slice(newline+1);
      if(!line)continue;
      let message;
      try{message=JSON.parse(line);}catch{continue;}
      if(!this.greeted&&message.QMP){this.greeted=true;continue;}
      if(message.id===undefined)continue;
      const pending=this.pending.get(message.id);
      if(!pending)continue;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if(message.error)pending.reject(new Error(`${pending.command}: ${message.error.desc||JSON.stringify(message.error)}`));
      else pending.resolve(message.return);
    }
  }
  command(command,argumentsObject){
    if(!this.socket||this.socket.destroyed)return Promise.reject(new Error('QMP is not connected.'));
    const id=++this.nextId;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{
        this.pending.delete(id);
        reject(new Error(`QMP command ${command} timed out.`));
      },this.timeoutMs);
      this.pending.set(id,{resolve,reject,timer,command});
      const request={execute:command,id};
      if(argumentsObject!==undefined)request.arguments=argumentsObject;
      this.socket.write(JSON.stringify(request)+'\n');
    });
  }
  rejectAll(error){
    for(const pending of this.pending.values()){
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
  close(){this.socket?.destroy();}
}

class SerialConsole{
  constructor(socketPath,logPath,timeoutMs=15000){
    this.socketPath=socketPath;
    this.logPath=logPath;
    this.timeoutMs=timeoutMs;
    this.buffer='';
  }
  async connect(){
    this.log=createWriteStream(this.logPath,{flags:'a'});
    this.socket=await openUnixSocket(this.socketPath,this.timeoutMs,chunk=>{
      this.log.write(chunk);
      this.buffer+=chunk;
      if(this.buffer.length>400000)this.buffer=this.buffer.slice(-200000);
    });
    this.socket.on('error',()=>{});
  }
  async waitForText(pattern,timeoutMs=30000){
    const deadline=Date.now()+timeoutMs;
    while(Date.now()<deadline){
      const match=this.buffer.match(pattern);
      if(match)return match;
      await delay(100);
    }
    throw new Error(`Serial console did not show ${pattern}.`);
  }
  matches(pattern){return pattern.test(this.buffer);}
  send(text){this.socket.write(Buffer.from(text,'utf8'));}
  tail(lines=80){
    return this.buffer.split(/\r?\n/).filter(Boolean).slice(-lines).join('\n');
  }
  close(){
    this.socket?.destroy();
    this.log?.end();
  }
}

function companionBytes(filename,suffix){
  const companion=filename+suffix;
  return existsSync(companion)?statSync(companion).size:0;
}

export function assertNoPendingWal(filename){
  if(companionBytes(filename,'-wal')>0)throw new Error(`A non-empty WAL remained next to ${filename}; the database was not cleanly checkpointed, so unchanged cannot be proven.`);
}

export function extractDatabase(imagePath,databasePath,output){
  const copyPath=path.join(output,'persist-check.dat');
  const databaseFile=path.join(output,'persisted.db');
  const fsckLog=path.join(output,'persist-fsck.txt');
  const dumpLog=path.join(output,'persist-dump.txt');
  const fsck=cleanExt4Copy(imagePath,copyPath);
  writeFileSync(fsckLog,`${fsck.stdout}${fsck.stderr}`);
  if(fsck.status!==0&&fsck.status!==1)throw new Error(`e2fsck failed (${fsck.status}). See ${fsckLog}.`);
  const dump=spawnSync('debugfs',['-R',`dump ${databasePath} ./${path.basename(databaseFile)}`,copyPath],{encoding:'utf8',cwd:output,maxBuffer:8*1024*1024});
  writeFileSync(dumpLog,`${dump.stdout}${dump.stderr}`);
  if(!existsSync(databaseFile))throw new Error(`debugfs did not produce ${databaseFile}. See ${dumpLog}.`);
  for(const suffix of ['-wal','-shm']){
    const source=databasePath+suffix;
    const destination=databaseFile+suffix;
    const exists=spawnSync('debugfs',['-R',`stat ${source}`,copyPath],{encoding:'utf8',maxBuffer:4*1024*1024});
    const existsOutput=`${exists.stdout}${exists.stderr}`;
    if(exists.status!==0)throw new Error(`debugfs could not inspect ${source}: ${existsOutput.trim()}`);
    if(/File not found/i.test(existsOutput))continue;
    const dump=spawnSync('debugfs',['-R',`dump ${source} ./${path.basename(destination)}`,copyPath],{encoding:'utf8',cwd:output,maxBuffer:8*1024*1024});
    if(dump.status!==0||!existsSync(destination))throw new Error(`debugfs could not extract ${source}: ${`${dump.stdout}${dump.stderr}`.trim()}`);
  }
  return databaseFile;
}

export async function databaseReport(filename){
  const contents=await readFile(filename);
  const sha256=createHash('sha256').update(contents).digest('hex');
  let integrity;
  let tables;
  let database;
  try{
    database=new DatabaseSync(filename,{readOnly:true});
    integrity=database.prepare('PRAGMA integrity_check').get().integrity_check;
    tables=database.prepare("SELECT count(*) AS count FROM sqlite_master WHERE type='table'").get().count;
  }catch(error){
    integrity=`open failed: ${error.message}`;
  }finally{
    database?.close();
  }
  return {filename,bytes:contents.length,sha256,integrity,tables};
}

export function stripAnsi(text){
  return text.replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g,'').replace(/\u001b\[[0-?]*[ -/]*[@-~]/g,'').replace(/\r/g,'');
}

/** The last entry GRUB marked with * is the one it booted. */
export function selectedMenuEntry(text){
  const entries=Object.values(MENU_ENTRIES).map(entry=>entry.replaceAll(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|');
  const matches=[...stripAnsi(text).matchAll(new RegExp(`\\* *(${entries})`,'g'))];
  return matches.length?matches.at(-1)[1]:null;
}

function readableTail(serial,lines=40){
  return stripAnsi(serial.buffer).split('\n')
    .map(line=>line.replace(/ {3,}/g,' ').trim())
    .filter(line=>/[A-Za-z0-9]/.test(line))
    .slice(-lines).join('\n');
}

/**
 * QEMU user networking accepts the host-side connection even when the guest
 * refuses it, so 'connected' proves nothing. Only a guest RST means not
 * running; a timeout is ambiguous and must fail closed.
 * Returns 'answered', 'silent' or 'refused'.
 */
function probeHttp(port,pathname,host){
  return new Promise(resolve=>{
    let settled=false;
    const finish=value=>{if(!settled){settled=true;resolve(value);}};
    const requestObject=request({hostname:'127.0.0.1',port,path:pathname,method:'GET',headers:{Host:host},timeout:2000},response=>{
      response.resume();
      finish('answered');
    });
    requestObject.on('timeout',()=>{requestObject.destroy();finish('silent');});
    requestObject.on('error',()=>finish('refused'));
    requestObject.end();
  });
}

/** Fail-closed control: FCC must not answer health once the login prompt appears. */
export async function waitForNoStartup(child,serial,port,timeoutMs,settleMs){
  const deadline=Date.now()+timeoutMs;
  let loginAt=null;
  while(Date.now()<deadline){
    if(child.exitCode!==null)throw new Error(`QEMU exited before the appliance reached a login prompt (exit ${child.exitCode}).`);
    if(serial.matches(/login:/)){loginAt=Date.now();break;}
    await delay(1000);
  }
  if(loginAt===null)throw new Error(`The appliance did not reach a login prompt within ${timeoutMs} ms: ${readableTail(serial)}`);
  const settleStart=Date.now();
  const settleDeadline=settleStart+settleMs;
  while(Date.now()<settleDeadline){
    const probe=await probeHttp(port,'/api/health','10.0.2.15:8123');
    if(probe!=='refused')throw new Error(`FCC ${probe==='answered'?'answered HTTP':'accepted a connection without answering'} on :8123 after the login prompt although this boot must not start FCC.`);
    await delay(1000);
  }
  return {healthAbsenceMs:Date.now()-settleStart,serialTail:readableTail(serial)};
}

/**
 * Whether the startup screen is explaining the persistent entry's refusal.
 * The appliance renders the guard's message in the kiosk startup page, so the
 * control reads it back instead of trusting that FCC merely stayed down.
 */
export function refusalNoticeShown(text){
  // OCR wraps at spaces and can break a word at its hyphen, so flatten both
  // before matching. Three phrases, not two, so unrelated text that happens to
  // mention the volume and the menu entry does not satisfy the check.
  const flat=String(text??'').replace(/\s+/g,' ').replace(/-\s+/g,'-');
  return /fcc-persistence volume was found/i.test(flat)&&/has not started/i.test(flat)&&/temporary live mode/i.test(flat);
}

/** Read the framebuffer until the startup page explains the refusal. */
export async function waitForRefusalNotice(qmp,output,timeoutMs){
  const noticePath=path.join(output,'refusal-screen.ppm');
  const started=Date.now();
  let lastText='';
  while(Date.now()-started<timeoutMs){
    try{await qmp.command('screendump',{filename:noticePath});}catch{await delay(1000);continue;}
    const ocr=spawnSync('tesseract',[noticePath,'stdout','--psm','6'],{encoding:'utf8',maxBuffer:1024*1024});
    if(ocr.error)throw new Error('tesseract is required to read the refusal notice from the startup screen.');
    if(ocr.status===0)lastText=ocr.stdout||'';
    if(refusalNoticeShown(lastText))return {atMs:Date.now()-started,evidence:'refusal-screen.ppm',text:lastText.trim().slice(0,800)};
    await delay(4000);
  }
  const readable=lastText.trim();
  throw new Error(`The persistent entry refused, but the startup screen did not explain it within ${timeoutMs} ms. Last readable screen text: ${readable.slice(0,400)||'(nothing)'}`);
}

function requestJson(port,pathname,host){
  return new Promise((resolve,reject)=>{
    const requestObject=request({
      hostname:'127.0.0.1',
      port,
      path:pathname,
      method:'GET',
      headers:{Host:host},
      timeout:2000,
    },response=>{
      let body='';
      response.setEncoding('utf8');
      response.on('data',chunk=>{body+=chunk;});
      response.on('end',()=>{
        if(response.statusCode!==200)return reject(new Error(`${pathname} returned HTTP ${response.statusCode}.`));
        try{resolve(JSON.parse(body));}catch{reject(new Error(`${pathname} response was not JSON.`));}
      });
    });
    requestObject.on('timeout',()=>requestObject.destroy(new Error(`${pathname} request timed out.`)));
    requestObject.on('error',reject);
    requestObject.end();
  });
}

async function waitForHealth(child,port,timeoutMs){
  const deadline=Date.now()+timeoutMs;
  let lastError='health was not reached';
  while(Date.now()<deadline){
    if(child.exitCode!==null)throw new Error(`QEMU exited before FCC became healthy (exit ${child.exitCode}).`);
    try{
      const health=await requestJson(port,'/api/health','10.0.2.15:8123');
      if(health.ok)return health;
      lastError=`health was not ok: ${JSON.stringify(health)}`;
    }catch(error){lastError=error.message;}
    await delay(1000);
  }
  throw new Error(`FCC health did not pass within ${timeoutMs} ms: ${lastError}`);
}

export function readExt4MountCount(filename){
  const result=spawnSync('dumpe2fs',['-h',filename],{encoding:'utf8',maxBuffer:4*1024*1024});
  if(result.status!==0)throw new Error(`dumpe2fs could not read ${filename}: ${result.stderr.trim()}`);
  const match=/Mount count:\s+(\d+)/i.exec(result.stdout);
  if(!match)throw new Error(`The ext4 mount count was not present in ${filename}.`);
  return Number(match[1]);
}

async function sendQmpKey(qmp,qcode){
  await qmp.command('send-key',{keys:[{type:'qcode',data:qcode}],'hold-time':100});
  await delay(75);
}

async function selectBiosMenu(qmp,output,mode){
  const tesseract=spawnSync('tesseract',['--version'],{encoding:'utf8'});
  if(tesseract.error||tesseract.status!==0)throw new Error('tesseract is required for deterministic BIOS menu selection.');
  const screenshot=path.join(output,'bios-menu.ppm');
  const deadline=Date.now()+30000;
  while(Date.now()<deadline){
    try{await qmp.command('screendump',{filename:screenshot});}catch{await delay(500);continue;}
    const ocr=spawnSync('tesseract',[screenshot,'stdout','--psm','6'],{encoding:'utf8'});
    if(ocr.status===0&&/Boot menu/i.test(ocr.stdout)&&/Temporary live/i.test(ocr.stdout)){
      for(let index=0;index<menuDownCount(mode);index++)await sendQmpKey(qmp,'down');
      // Capture the menu as it is when Enter is pressed: the highlight moves
      // after the OCR screenshot, and that frame is the splash-check reference.
      await delay(150);
      await qmp.command('screendump',{filename:path.join(output,'menu.ppm')});
      await sendQmpKey(qmp,'ret');
      return;
    }
    await delay(500);
  }
  throw new Error('The BIOS boot menu was not visible within 30 seconds.');
}

/** Wait until the graphical menu's artwork has painted, so the menu reference
 * is the frame a slow handoff would actually leave on screen. The entry keys
 * have already stopped the countdown, so waiting cannot boot it. */
async function waitForMenuArtwork(qmp,output){
  const paintPath=path.join(output,'menu-paint.ppm');
  const signature=artworkSignature();
  for(let attempt=0;attempt<12;attempt++){
    await qmp.command('screendump',{filename:paintPath});
    try{if(artworkMatch(readPpm(paintPath),signature).match)return true;}catch{}
    await delay(300);
  }
  return false;
}

export function assertMenuReferenceArtwork(themed){
  if(!themed)throw new Error('The UEFI boot menu theme did not paint within 3.6 seconds; the menu reference would not match the menu a slow handoff leaves on screen.');
}

async function selectUefiMenu(serial,mode,captureMenu,prepareMenu){
  await serial.waitForText(/keys to select which entry is highlighted/i,30000);
  for(let index=0;index<menuDownCount(mode);index++){
    serial.send('\x1b[B');
    await delay(75);
  }
  assertMenuReferenceArtwork(await prepareMenu());
  await captureMenu();
  serial.send('\r');
}

function waitForExit(child,timeoutMs){
  if(child.exitCode!==null)return Promise.resolve(true);
  return new Promise(resolve=>{
    const timer=setTimeout(()=>{cleanup();resolve(false);},timeoutMs);
    const onExit=()=>{clearTimeout(timer);cleanup();resolve(true);};
    const cleanup=()=>child.removeListener('exit',onExit);
    child.once('exit',onExit);
  });
}

async function shutDown(qmp,child){
  try{await qmp.command('system_powerdown');}catch{}
  if(await waitForExit(child,30000))return;
  try{await qmp.command('quit');}catch{}
  if(await waitForExit(child,10000))return;
  child.kill('SIGKILL');
  await waitForExit(child,5000);
}

/** Attach a cleaned copy: replay its ext4 journal here, not in the run being tested. */
export async function prepareRecoveryMedia(imagePath,output){
  const copy=path.join(output,'recovery-media.dat');
  const fsck=cleanExt4Copy(imagePath,copy);
  writeFileSync(path.join(output,'recovery-fsck.txt'),`${fsck.stdout}${fsck.stderr}`);
  if(fsck.status!==0&&fsck.status!==1)throw new Error(`e2fsck could not clean the recovery media copy (exit ${fsck.status}). See recovery-fsck.txt.`);
  return copy;
}

function cleanExt4Copy(sourcePath,destinationPath){
  copyFileSync(sourcePath,destinationPath);
  return spawnSync('e2fsck',['-fy',destinationPath],{encoding:'utf8',maxBuffer:8*1024*1024});
}

/** A missing database cannot count as unchanged: absence is null, not success. */
export function unchangedHousehold(before,after){
  if(before===null)return null;
  return before===after;
}

/** Hash the household database inside an image without mounting or modifying it. */
export function databaseInside(imagePath,databasePath){
  const directory=mkdtempSync(path.join(tmpdir(),'fcc-db-read-'));
  try{
    const dump=spawnSync('debugfs',['-R',`dump ${databasePath} ./household.db`,imagePath],{encoding:'utf8',cwd:directory,maxBuffer:8*1024*1024});
    const file=path.join(directory,'household.db');
    if(dump.status!==0||!existsSync(file))return null;
    return createHash('sha256').update(readFileSync(file)).digest('hex');
  }finally{
    rmSync(directory,{recursive:true,force:true});
  }
}

function assertMenuEntry(serial,entry,firmware){
  if(firmware!=='uefi')return null;
  const expected=MENU_ENTRIES[entry];
  const selected=selectedMenuEntry(serial.buffer);
  if(selected!==expected)throw new Error(`The GRUB serial menu did not select ${expected} (last marked entry: ${selected??'none'}).`);
  return selected;
}

/** Read a QEMU P6 PPM screenshot. No image library is needed for evidence. */
/** Luminance mean and spread; a blank kiosk frame is nearly uniform. */
export function frameSpread(frame){
  const {pixels}=frame;
  const step=Math.max(1,Math.floor((pixels.length/3)/20000))*3;
  let sum=0,sumSq=0,count=0;
  for(let i=0;i+2<pixels.length;i+=step){
    const luminance=0.2126*pixels[i]+0.7152*pixels[i+1]+0.0722*pixels[i+2];
    sum+=luminance;sumSq+=luminance*luminance;count++;
  }
  const mean=sum/count;
  return {mean:Math.round(mean*10)/10,spread:Math.round(Math.sqrt(Math.max(0,sumSq/count-mean*mean))*10)/10,samples:count};
}

/** A blank or single-colour screen is not a painted appliance page. */
export function kioskPainted(frame){return frameSpread(frame).spread>=2;}

/**
 * Wait for the kiosk to paint its page and keep the frame as evidence. A
 * healthy server behind a blank appliance screen is a failed boot: the
 * household cannot see or sign in to anything.
 */
async function waitForKiosk(qmp,output,timeoutMs){
  const screenPath=path.join(output,'kiosk.ppm');
  const started=Date.now();
  let stats=null;
  while(Date.now()-started<timeoutMs){
    try{await qmp.command('screendump',{filename:screenPath});}catch{await delay(1000);continue;}
    try{stats=frameSpread(readPpm(screenPath));}catch{stats=null;}
    if(stats&&stats.spread>=2)return {evidence:'kiosk.ppm',atMs:Date.now()-started,...stats};
    await delay(1000);
  }
  throw new Error(`The kiosk did not paint a household page within ${timeoutMs} ms (luminance spread ${stats?.spread??'unreadable'}); a blank appliance screen is a failed boot.`);
}

export function readPpm(filename){
  const data=readFileSync(filename);
  const fields=[];
  let offset=0;
  while(fields.length<4&&offset<data.length){
    const byte=data[offset];
    if(byte===35){while(offset<data.length&&data[offset]!==10)offset++;continue;}
    if(byte<=32){offset++;continue;}
    const start=offset;
    while(offset<data.length&&data[offset]>32)offset++;
    fields.push(data.subarray(start,offset).toString('ascii'));
  }
  const [magic,width,height,max]=fields;
  if(magic!=='P6')throw new Error(`The screenshot is not a binary PPM (${magic??'empty'}).`);
  const w=Number(width),h=Number(height);
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<16||h<16||Number(max)!==255)throw new Error('The PPM header is not a 24-bit image.');
  offset++;
  if(data.length<offset+w*h*3)throw new Error('The PPM pixel data is truncated.');
  return {width:w,height:h,pixels:data.subarray(offset,offset+w*h*3)};
}

/** The 8x8 artwork grid make-splash.py commits alongside the theme image. */
export function artworkSignature(filename=fileURLToPath(new URL('../live/plymouth/signature.json',import.meta.url))){
  const signature=JSON.parse(readFileSync(filename,'utf8'));
  if(signature.version!==1||!Array.isArray(signature.grid)||signature.grid.length!==8||signature.grid.some(row=>!Array.isArray(row)||row.length!==8))throw new Error('The FCC OS artwork signature is not an 8x8 grid.');
  return signature;
}

/** Block averages over the fitted artwork rectangle, as an n x n RGB grid. */
export function artworkGrid(frame,signature,size=8){
  const scale=Math.min(frame.width/signature.width,frame.height/signature.height);
  const width=Math.max(1,Math.round(signature.width*scale));
  const height=Math.max(1,Math.round(signature.height*scale));
  const left=Math.floor((frame.width-width)/2);
  const top=Math.floor((frame.height-height)/2);
  const grid=[];
  for(let row=0;row<size;row++){
    const cells=[];
    for(let column=0;column<size;column++){
      const x0=left+Math.floor(column*width/size),x1=left+Math.floor((column+1)*width/size);
      const y0=top+Math.floor(row*height/size),y1=top+Math.floor((row+1)*height/size);
      const sum=[0,0,0];
      let count=0;
      for(let y=y0;y<y1;y+=2){
        for(let x=x0;x<x1;x+=2){
          const index=(y*frame.width+x)*3;
          sum[0]+=frame.pixels[index];sum[1]+=frame.pixels[index+1];sum[2]+=frame.pixels[index+2];count++;
        }
      }
      cells.push(count?sum.map(value=>value/count):[0,0,0]);
    }
    grid.push(cells);
  }
  return {grid,rect:{left,top,width,height}};
}

/** Mean and worst cell difference between two grids of the same size. */
export function gridDifference(a,b){
  let total=0,worst=0,cells=0;
  for(let row=0;row<a.length;row++){
    for(let column=0;column<a[row].length;column++){
      const left=a[row][column],right=b[row][column];
      const difference=(Math.abs(left[0]-right[0])+Math.abs(left[1]-right[1])+Math.abs(left[2]-right[2]))/3;
      total+=difference;
      worst=Math.max(worst,difference);
      cells++;
    }
  }
  return {mean:total/cells,max:worst};
}

/** Compare the fitted artwork rectangle of a screenshot with the committed grid. */
export function artworkMatch(frame,signature){
  const {grid,rect}=artworkGrid(frame,signature,8);
  const {mean}=gridDifference(grid,signature.grid);
  return {match:mean<=20,meanDifference:Math.round(mean*10)/10,rect};
}

const SPLASH_AFTER_MS=5000;
const SPLASH_INTERVAL_MS=1200;
// A menu frame differs from the clean splash in a few cells where its text and
// selection bar are (measured worst cell 49-99), while the menu compared with
// itself is 0. The worst cell, not the mean, separates them.
const MENU_GRID=16;
const MENU_MAX_DIFFERENCE=20;
// GRUB can print a loading line over the menu after Enter; that changes one
// cell sharply but barely moves the mean. The real splash moves both (measured
// mean 6-23), so a low mean still means the menu is on screen.
const MENU_MEAN_DIFFERENCE=2;

/** Whether a frame is close enough to the captured menu to be that menu. */
export function isMenuLike(frame,menuFrame,signature){
  const {mean,max}=gridDifference(artworkGrid(frame,signature,MENU_GRID).grid,artworkGrid(menuFrame,signature,MENU_GRID).grid);
  return {menuLike:max<MENU_MAX_DIFFERENCE||mean<MENU_MEAN_DIFFERENCE,mean,max};
}

/** Sample the VGA device while the OS boots and keep the best artwork frame. */
function startSplashCapture(qmp,output,menuFrame){
  const signature=artworkSignature();
  const menuReferenceMatchedArtwork=artworkMatch(menuFrame,signature).match;
  const framePath=path.join(output,'splash-latest.ppm');
  const evidencePath=path.join(output,'splash.ppm');
  const started=Date.now();
  const state={sampled:0,artwork:0,menuLike:0,firstArtworkMs:null,lastArtworkMs:null,previousArtworkMs:null,maxGapMs:0,best:null,stopped:false};
  const loop=(async()=>{
    while(!state.stopped){
      await delay(SPLASH_INTERVAL_MS);
      if(state.stopped)break;
      let frame;
      try{await qmp.command('screendump',{filename:framePath});frame=readPpm(framePath);}catch{continue;}
      state.sampled++;
      const elapsed=Date.now()-started;
      const match=artworkMatch(frame,signature);
      if(!match.match)continue;
      // Reject a frame that is essentially the boot menu itself: a slow kernel
      // handoff can leave GRUB's screen up past the timer.
      const verdict=isMenuLike(frame,menuFrame,signature);
      if(verdict.menuLike){state.menuLike++;continue;}
      if(elapsed<SPLASH_AFTER_MS)continue;
      state.artwork++;
      const gap=state.previousArtworkMs===null?0:elapsed-state.previousArtworkMs;
      state.maxGapMs=Math.max(state.maxGapMs,gap);
      state.previousArtworkMs=elapsed;
      state.firstArtworkMs??=elapsed;
      state.lastArtworkMs=elapsed;
      if(!state.best||match.meanDifference<state.best.meanDifference){
        state.best={...match,width:frame.width,height:frame.height,atMs:elapsed,menuDifference:Math.round(verdict.max*10)/10,menuMeanDifference:Math.round(verdict.mean*10)/10};
        try{copyFileSync(framePath,evidencePath);}catch{}
      }
    }
  })();
  return {
    async finish(){
      state.stopped=true;
      await loop;
      try{rmSync(framePath,{force:true});}catch{}
      return {
        sampledFrames:state.sampled,
        artworkFrames:state.artwork,
        menuReferenceMatchedArtwork,
        menuLikeFrames:state.menuLike,
        firstArtworkMs:state.firstArtworkMs,
        lastArtworkMs:state.lastArtworkMs,
        maxGapMs:state.maxGapMs,
        evidence:state.best?'splash.ppm':null,
        best:state.best?{meanDifference:state.best.meanDifference,menuDifference:state.best.menuDifference,menuMeanDifference:state.best.menuMeanDifference,atMs:state.best.atMs,width:state.best.width,height:state.best.height,rect:state.best.rect}:null,
      };
    },
  };
}

function release(qmp,serial){
  qmp?.close();
  serial?.close();
  active.child=null;active.qmp=null;active.serial=null;
}

// Ventoy's persistence data file appears to the guest as a device-mapper
// block device: non-removable and without a partition table. virtio-blk-pci
// reproduces that shape; usb-storage mirrors a stick partition instead.
export function persistenceDeviceArgs(bus,image){
  const drive=['-drive',`file=${image},format=raw,if=none,id=persist`];
  if(bus==='virtio')return [...drive,'-device','virtio-blk-pci,drive=persist'];
  return [...drive,'-device','usb-storage,drive=persist,removable=on'];
}

function qemuCommand({options,healthPort,serialSocket,qmpSocket,varsPath,ovmfCode,persistenceImage}){
  const args=[
    '-machine','q35,accel=tcg','-cpu','max','-smp','2','-m',String(options.memoryMib),
    '-display','none','-monitor','none','-no-reboot',
    '-serial',`unix:${serialSocket},server=on,wait=off`,
    '-qmp',`unix:${qmpSocket},server=on,wait=off`,
    '-netdev',`user,id=net,hostfwd=tcp:127.0.0.1:${healthPort}-:8123`,
    '-device','virtio-net-pci,netdev=net',
  ];
  // usb mirrors a stick partition; virtio is a non-removable disk, which is
  // what Ventoy's device-mapper block device looks like to the guest.
  const attachPersistence=(extraUsb)=>{
    if(!persistenceImage)return;
    if(extraUsb&&options.persistenceBus!=='virtio')args.push('-device','qemu-xhci,id=xhci');
    args.push(...persistenceDeviceArgs(options.persistenceBus,persistenceImage));
  };
  if(options.firmware==='bios'){
    args.push('-device','qemu-xhci,id=xhci',
      '-drive',`file=${options.iso},format=raw,if=none,readonly=on,id=live`,
      '-device','usb-storage,drive=live,removable=on,bootindex=1');
    attachPersistence(false);
  }else{
    args.push('-drive','if=pflash,format=raw,readonly=on,file='+ovmfCode,
      '-drive','if=pflash,format=raw,file='+varsPath,
      '-cdrom',options.iso,'-boot','order=d,menu=off');
    attachPersistence(true);
  }
  return args;
}

const active={child:null,qmp:null,serial:null};
let interrupted=false;

async function interrupt(signal){
  if(interrupted)return;
  interrupted=true;
  const {child,qmp,serial}=active;
  try{await qmp?.command('quit');}catch{}
  if(child)child.kill('SIGTERM');
  if(child)await waitForExit(child,5000);
  release(qmp,serial);
  process.exit(signal==='SIGINT'?130:143);
}

process.once('SIGINT',()=>void interrupt('SIGINT'));
process.once('SIGTERM',()=>void interrupt('SIGTERM'));

export async function boot(options){
  const harness=harnessIdentity();
  let iso=null;
  const isoInfo=await stat(options.iso);
  if(!isoInfo.isFile())throw new Error('--iso must be a regular file.');
  iso={path:options.iso,bytes:isoInfo.size,sha256:await fileSha256(options.iso)};
  if(options.expectIsoSha256&&iso.sha256!==options.expectIsoSha256)throw new Error(`The ISO does not match --expect-iso-sha256: expected ${options.expectIsoSha256}, got ${iso.sha256}.`);
  let mediaSha256Before=null;
  let householdSha256Before=null;
  let mountCountBefore=null;
  let persistenceSha256Before=null;
  let persistenceBytesBefore=null;
  let media=options.persistenceImage;
  if(options.mode==='persistent'&&!options.expectStartupRefusal){
    const imageInfo=await stat(options.persistenceImage);
    if(!imageInfo.isFile())throw new Error('--persistence-image must be a regular file.');
    if(await realpath(options.iso)===await realpath(options.persistenceImage))throw new Error('--iso and --persistence-image must be different files.');
    mountCountBefore=readExt4MountCount(options.persistenceImage);
    persistenceSha256Before=await fileSha256(options.persistenceImage);
    persistenceBytesBefore=imageInfo.size;
  }
  try{await stat(options.output);throw new Error('The output directory already exists; choose a new one.');}catch(error){if(error.code!=='ENOENT')throw error;}
  await mkdir(options.output,{recursive:false});
  if(options.mode==='recovery'&&media){
    try{
      media=await prepareRecoveryMedia(options.persistenceImage,options.output);
      mediaSha256Before=await fileSha256(media);
      householdSha256Before=databaseInside(media,options.databasePath);
    }catch(error){
      await writeFile(path.join(options.output,'failure.json'),JSON.stringify({ok:false,error:error.message,firmware:options.firmware,mode:options.mode,iso,harness},null,2)+'\n').catch(()=>{});
      throw error;
    }
  }
  const healthPort=await getFreePort();
  const serialSocket=path.join(options.output,'serial.sock');
  const qmpSocket=path.join(options.output,'qmp.sock');
  const qemuOutPath=path.join(options.output,'qemu.out');
  let varsPath=null;
  let ovmfCode=null;
  if(options.firmware==='uefi'){
    ovmfCode=await firstExisting(OVMF_CODE);
    if(!ovmfCode)throw new Error('OVMF_CODE_4M.fd was not found.');
    const varsSource=options.ovmfVars??await firstExisting(OVMF_VARS);
    if(!varsSource)throw new Error('OVMF_VARS_4M.fd was not found; pass --ovmf-vars.');
    varsPath=path.join(options.output,'vars.fd');
    await copyFile(varsSource,varsPath);
  }
  const qemuOut=openSync(qemuOutPath,'a');
  const child=spawn('qemu-system-x86_64',qemuCommand({options,healthPort,serialSocket,qmpSocket,varsPath,ovmfCode,persistenceImage:media}),{stdio:['ignore',qemuOut,qemuOut]});
  closeSync(qemuOut);
  let splash=null;
  const serial=new SerialConsole(serialSocket,path.join(options.output,'serial.log'));
  const qmp=new QmpClient(qmpSocket);
  active.child=child;
  active.qmp=qmp;
  active.serial=serial;
  try{
    await serial.connect();
    await qmp.connect();
    const menuPath=path.join(options.output,'menu.ppm');
    if(options.firmware==='bios')await selectBiosMenu(qmp,options.output,options.mode);
    else await selectUefiMenu(serial,options.mode,()=>qmp.command('screendump',{filename:menuPath}),()=>waitForMenuArtwork(qmp,options.output));
    let menuFrame;
    try{menuFrame=readPpm(menuPath);}
    catch(error){throw new Error(`The boot menu screenshot needed to tell the splash from the menu was not captured: ${error.message}`);}
    // Judge the frame actually used as the reference, not just the paint poll:
    // a theme that painted and then reverted must not leave the check unguarded.
    if(options.firmware==='uefi'&&!artworkMatch(menuFrame,artworkSignature()).match)
      throw new Error('The UEFI boot menu reference was captured before its theme artwork painted; it cannot stand in for the themed menu a slow handoff leaves on screen.');
    splash=startSplashCapture(qmp,options.output,menuFrame);
    if(options.mode==='recovery'||options.expectStartupRefusal){
      const expectation=options.mode==='recovery'?'installer-recovery':'startup-refusal';
      const absence=await waitForNoStartup(child,serial,healthPort,options.timeoutMs,options.refusalSettleMs);
      // Stop the 1.2 s splash sampler before reading the notice: the kiosk has
      // already replaced the artwork, and its first paint is slow enough under
      // TCG that competing screendumps are not worth the risk.
      const splashEvidence=await splash.finish();
      // The refusal is only explained once the kiosk paints, which lands after
      // the health-absence window. Read the notice off the framebuffer so the
      // control fails when the appliance leaves a bare screen instead.
      const refusalScreen=options.expectStartupRefusal?await waitForRefusalNotice(qmp,options.output,options.timeoutMs):null;
      // The installer page is the only screen in this branch that must paint;
      // the refusal control reads its own notice above.
      const kiosk=options.expectStartupRefusal?null:await waitForKiosk(qmp,options.output,Math.min(options.timeoutMs,120000));
      const selected=assertMenuEntry(serial,options.mode==='recovery'?'recovery':'persistent',options.firmware);
      let householdUnchanged=null;
      let mediaBytesChanged=null;
      if(options.mode==='recovery'&&media){
        mediaBytesChanged=(await fileSha256(media))!==mediaSha256Before;
        householdUnchanged=unchangedHousehold(householdSha256Before,databaseInside(media,options.databasePath));
        if(householdUnchanged===false)throw new Error('The recovery boot changed the household database on the attached media.');
      }
      await shutDown(qmp,child);
      release(qmp,serial);
      const result={
        ok:true,
        firmware:options.firmware,
        mode:options.mode,
        expectation,
        iso,
        harness,
        health:null,
        fccStarted:false,
        loginPrompt:true,
        bootEntry:selected,
        splash:splashEvidence,
        refusalScreen,
        kiosk,
        refusalSettleMs:options.refusalSettleMs,
        healthAbsenceMs:absence.healthAbsenceMs,
        householdUnchanged,
        mediaBytesChanged,
        serialTail:absence.serialTail,
        modeEvidence:expectation==='installer-recovery'?(householdUnchanged===null?'the installer entry booted and FCC never started':'the installer entry booted, FCC never started and the attached household database was unchanged'):'the persistent entry booted with no persistence storage, FCC never started and the startup screen named Temporary live mode',
      };
      await writeFile(path.join(options.output,'result.json'),JSON.stringify(result,null,2)+'\n');
      return result;
    }
    const health=await waitForHealth(child,healthPort,options.timeoutMs);
    const splashEvidence=await splash.finish();
    // The menu artwork does not count: a match is accepted only five seconds
    // after GRUB hands over and only when it differs from the captured menu, so
    // a stale menu frame cannot stand in for plymouth.
    if(splashEvidence.artworkFrames<2)throw new Error(`The FCC OS Plymouth splash was not visible while the OS booted (${splashEvidence.sampledFrames} screenshots, ${splashEvidence.artworkFrames} matched the artwork).`);
    if(splashEvidence.maxGapMs>SPLASH_INTERVAL_MS*3)throw new Error(`The FCC OS Plymouth artwork disappeared for ${splashEvidence.maxGapMs} ms between matched frames; it must stay on screen while the OS boots.`);
    assertMenuEntry(serial,options.mode,options.firmware);
    // A healthy server behind a blank kiosk still leaves the household unable
    // to see the appliance, so the painted page is part of the boot passing.
    const kiosk=await waitForKiosk(qmp,options.output,Math.min(options.timeoutMs,120000));
    const result={ok:true,firmware:options.firmware,mode:options.mode,iso,harness,health,splash:splashEvidence,kiosk};
    await shutDown(qmp,child);
    release(qmp,serial);
    if(options.mode==='persistent'){
      const mountCountAfter=readExt4MountCount(options.persistenceImage);
      if(mountCountAfter<=mountCountBefore)throw new Error(`The persistence image was not mounted by the guest (mount count ${mountCountBefore} -> ${mountCountAfter}).`);
      const databaseFile=extractDatabase(options.persistenceImage,options.databasePath,options.output);
      assertNoPendingWal(databaseFile);
      const database=await databaseReport(databaseFile);
      if(database.integrity!=='ok')throw new Error(`SQLite integrity check failed: ${database.integrity}.`);
      if(database.sha256!==options.expectDbSha256)throw new Error(`Database changed: expected ${options.expectDbSha256}, got ${database.sha256}.`);
      result.persistence={bus:options.persistenceBus,imageSha256:persistenceSha256Before,imageBytes:persistenceBytesBefore,mountCountBefore,mountCountAfter};
      result.database={...database,unchanged:true,walBytes:companionBytes(databaseFile,'-wal'),shmBytes:companionBytes(databaseFile,'-shm')};
      result.modeEvidence='the guest mounted the persistence image, health passed, and the extracted database matched the expected SHA-256 with no pending WAL';
    }else{
      result.modeEvidence='health passed with no persistence media attached';
    }
    await writeFile(path.join(options.output,'result.json'),JSON.stringify(result,null,2)+'\n');
    return result;
  }catch(error){
    try{await splash?.finish();}catch{}
    try{await qmp.command('quit');}catch{}
    child.kill('SIGKILL');
    await waitForExit(child,5000);
    release(qmp,serial);
    const persistence=options.mode==='persistent'&&!options.expectStartupRefusal?{bus:options.persistenceBus,imageSha256:persistenceSha256Before,imageBytes:persistenceBytesBefore}:undefined;
    const failure={ok:false,error:error.message,firmware:options.firmware,mode:options.mode,iso,harness,persistence,serial:serial.tail()};
    await writeFile(path.join(options.output,'failure.json'),JSON.stringify(failure,null,2)+'\n').catch(()=>{});
    throw error;
  }
}

async function main(){
  let options;
  try{options=parseOptions(process.argv.slice(2));}catch(error){console.error(`${error.message}\n\n${usage}`);process.exitCode=2;return;}
  if(options.help){console.log(usage);return;}
  try{
    const result=await boot(options);
    console.log(JSON.stringify(result,null,2));
  }catch(error){
    console.error(`Boot validation failed: ${error.message}`);
    process.exitCode=1;
  }
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
