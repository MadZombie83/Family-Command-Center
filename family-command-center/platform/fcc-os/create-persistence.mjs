#!/usr/bin/env node
/** Create a new ext4 persistence IMAGE FILE; never formats a disk or overwrites. */
import {open,mkdtemp,mkdir,writeFile,rm,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
export async function createPersistence(filename,sizeMiB=4096){
  filename=path.resolve(filename);
  if(['/dev/','/proc/','/sys/'].some(prefix=>filename.startsWith(prefix))||!Number.isInteger(sizeMiB)||sizeMiB<512||sizeMiB>131072)throw new Error('Choose a new regular image file, 512–131072 MiB. Block devices are forbidden.');
  const seed=await mkdtemp(path.join(tmpdir(),'fcc-persistence-'));
  let created=false;
  try{
    const file=await open(filename,'wx',0o600);created=true;
    try{await file.truncate(sizeMiB*1024*1024);}finally{await file.close();}
    if(!(await lstat(filename)).isFile())throw new Error('The target is not a regular file.');
    await writeFile(path.join(seed,'persistence.conf'),await (await import('node:fs/promises')).readFile(path.join(here,'live/persistence.conf')));
    await mkdir(path.join(seed,'fcc-os'),{recursive:true});
    await writeFile(path.join(seed,'fcc-os/format.json'),JSON.stringify({dataFormat:1,createdBy:'FCC OS',encrypted:false}));
    await new Promise((resolve,reject)=>{const child=spawn('mkfs.ext4',['-q','-F','-L','fcc-persistence','-d',seed,filename],{stdio:'inherit'});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error('Could not create the ext4 image.')));});
    return {filename,sizeMiB,label:'fcc-persistence',encrypted:false};
  }catch(error){if(created)await rm(filename,{force:true});throw error;}
  finally{await rm(seed,{recursive:true,force:true});}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(!process.argv[2])throw new Error('Usage: node create-persistence.mjs NEW_IMAGE_FILE [SIZE_MIB]. Existing files and disks are never overwritten. Encrypted creation/expansion is not yet implemented.');
  console.log(JSON.stringify(await createPersistence(process.argv[2],Number(process.argv[3]??4096))));
}
