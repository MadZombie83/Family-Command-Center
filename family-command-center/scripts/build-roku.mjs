#!/usr/bin/env node
// Assemble a sideload source ZIP only. Roku signs/encrypts store packages on-device.
import {readFileSync,mkdirSync,existsSync,copyFileSync,cpSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const version=JSON.parse(readFileSync(path.join(root,'package.json'),'utf8')).version;
if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('Roku requires a numeric major.minor.patch version.');
const output=process.argv[2] ? path.resolve(process.argv[2]) : path.join(root,'release',version,`family-command-center-${version}-roku.zip`);
if(existsSync(output))throw Error('Refusing to overwrite an existing Roku package. Choose a new output path.');
const stage=path.join(root,'.temp',`roku-stage-${Date.now()}`);mkdirSync(stage,{recursive:true});
for(const name of ['components','source'])cpSync(path.join(root,'roku',name),path.join(stage,name),{recursive:true});
const [major,minor,patch]=version.split('.');
let manifest=readFileSync(path.join(root,'roku/manifest'),'utf8');
for(const [key,value]of Object.entries({major_version:major,minor_version:minor,build_version:patch}))manifest=manifest.replace(new RegExp(`^${key}=.*$`,'m'),`${key}=${value}`);
writeFileSync(path.join(stage,'manifest'),manifest);
mkdirSync(path.join(stage,'images'),{recursive:true});
copyFileSync(path.join(root,'web/public/icons/icon-512.png'),path.join(stage,'images/icon.png'));
for(const file of ['LICENSE.txt','THIRD_PARTY_NOTICES.md'])copyFileSync(path.join(root,file),path.join(stage,file));
mkdirSync(path.dirname(output),{recursive:true});
const done=spawnSync('zip',['-qr',output,'manifest','source','components','images','LICENSE.txt','THIRD_PARTY_NOTICES.md'],{cwd:stage,stdio:'inherit'});
if(done.status!==0)throw Error('Roku source ZIP could not be assembled.');
console.log(`Roku sideload source: ${output} (version ${version}); not a signed store package.`);
