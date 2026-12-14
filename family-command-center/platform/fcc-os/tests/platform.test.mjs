import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,stat,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {prepare} from '../prepare.mjs';
import {licenseFixture} from './license-fixture.mjs';
import {createPersistence} from '../create-persistence.mjs';
import {makeShell,serverOrigin} from '../bin/shell.mjs';
import {request,createServer} from 'node:http';

test('staging refuses host/root/existing paths, preserves library data and excludes household secrets',async()=>{
 const work=await mkdtemp(path.join(tmpdir(),'fcc-os-test-')),payload=path.join(work,'payload');
 for(const name of ['dist/server','dist/web','node_modules/library/data','data','config'])await mkdir(path.join(payload,name),{recursive:true});
 for(const [name,value] of Object.entries({'node':'runtime','dist/server/index.js':'server','dist/web/index.html':'FCC','package.json':'{"version":"test"}','data/secret':'secret','config/fcc.config.json':'secret','node_modules/library/data/schema.json':'{}'}))await writeFile(path.join(payload,name),value);
 await assert.rejects(prepare('/',payload));
 const bundle=await licenseFixture(path.join(work,'licenses'),payload);
 const root=path.join(work,'image');const staged=await prepare(root,payload,{licenseBundle:bundle});assert.equal(staged.role,'standalone');
 assert.equal(await readFile(path.join(root,'opt/fcc/node_modules/library/data/schema.json'),'utf8'),'{}');
 await assert.rejects(stat(path.join(root,'opt/fcc/data')));await assert.rejects(stat(path.join(root,'opt/fcc/config/fcc.config.json')));
 await assert.rejects(prepare(root,payload));
 const link=path.join(work,'alias');await symlink(root,link);await assert.rejects(prepare(link,payload));
 const unit=await readFile(path.join(root,'etc/systemd/system/fcc-os-server.service'),'utf8');assert.match(unit,/User=fcc-server/);assert.match(unit,/ConditionPathExists=.*server-ready/);assert.match(unit,/FCC_LAN_ACCESS=1/);
 const browser=await readFile(path.join(root,'usr/lib/fcc-os/bin/browser-session.sh'),'utf8');assert.doesNotMatch(browser,/--no-sandbox|ignore-certificate-errors/);
});

test('persistence utility only creates a new ext4 file and never replaces existing data',async()=>{
 const work=await mkdtemp(path.join(tmpdir(),'fcc-persist-test-')),image=path.join(work,'fcc.dat');
 await assert.rejects(createPersistence('/dev/null',512));await assert.rejects(createPersistence(image,1));
 await createPersistence(image,512);assert.equal((await stat(image)).size,512*1024*1024);
 const output=execFileSync('debugfs',['-R','cat /persistence.conf',image],{encoding:'utf8',stdio:['ignore','pipe','ignore']});
 assert.match(output,/\/var\/lib\/fcc\n/);assert.match(output,/NetworkManager/);assert.doesNotMatch(output,/\/ union/);
 const before=await stat(image);await assert.rejects(createPersistence(image,512));assert.equal((await stat(image)).mtimeMs,before.mtimeMs);
});

test('local startup UI refuses cross-origin or unsafe setup and stays in recovery without storage',async t=>{
 for(const value of ['ftp://example.test','http://u:p@example.test','http://example.test/path','https://example.test/#secret'])assert.throws(()=>serverOrigin(value));
 assert.equal(serverOrigin(' http://192.168.1.20:8123/ '),'http://192.168.1.20:8123');
 const app=makeShell();await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>app.close(resolve)));
 const port=app.address().port;
 const call=(url,method='GET',headers={},body='')=>new Promise((resolve,reject)=>{
  const req=request({hostname:'127.0.0.1',port,path:url,method,headers:{host:'127.0.0.1:8125',...headers}},res=>{let text='';res.on('data',data=>text+=data);res.on('end',()=>resolve({status:res.statusCode,text}));});req.on('error',reject);req.end(body);
 });
 const recovery=await call('/api/status');assert.equal(recovery.status,200);assert.equal(JSON.parse(recovery.text).ok,false);
 assert.equal((await call('/api/connect','POST',{origin:'https://elsewhere.test','content-type':'application/json'},'{"url":"http://example.test"}')).status,403);
 assert.equal((await call('/api/status','GET',{host:'evil.example'})).status,421);
 assert.equal((await call('/api/connect','POST',{origin:'http://127.0.0.1:8125','content-type':'application/json'},'{"url":"http://example.test"}')).status,409);
});

test('display setup stores only its remote origin, reuses it after restart, and creates no household database',async t=>{
 const directory=await mkdtemp(path.join(tmpdir(),'fcc-display-')),statusFile=path.join(directory,'status.json');
 await writeFile(statusFile,JSON.stringify({ok:true,mode:'temporary',role:'display',message:'Local changes disappear; remote household changes persist.'}));
 const remote=createServer((req,res)=>{res.setHeader('Content-Type','application/json');res.end('{"ok":true}');});
 await new Promise(resolve=>remote.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>remote.close(resolve)));
 const server=makeShell({preferencesPath:directory,statusFile});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const call=(method,url,body)=>new Promise((resolve,reject)=>{const req=request({hostname:'127.0.0.1',port:server.address().port,path:url,method,headers:{host:'127.0.0.1:8125',origin:'http://127.0.0.1:8125','content-type':'application/json'}},res=>{let text='';res.on('data',data=>text+=data);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(text)}));});req.on('error',reject);req.end(body?JSON.stringify(body):undefined);});
 const url=`http://127.0.0.1:${remote.address().port}`;
 assert.equal((await call('POST','/api/connect',{url})).status,200);
 assert.deepEqual(JSON.parse(await readFile(path.join(directory,'server.json'),'utf8')),{url});
 const state=await call('GET','/api/status');assert.equal(state.body.ready,true);assert.equal(state.body.url,url+'/?tv=1');
 await assert.rejects(stat(path.join(directory,'family-command-center.db')));
 assert.equal((await stat(path.join(directory,'server.json'))).mode&0o777,0o600);
});
