import { deflateRawSync,inflateRawSync } from 'node:zlib';
import { SCENE_ZIP_MAX } from '../../shared/scene-packs.js';
/** Restricted ordinary ZIP. No disk extraction, external tools or executable content. */
export function crc32(bytes:Buffer):number{let c=0xffffffff;for(const byte of bytes){c^=byte;for(let bit=0;bit<8;bit++)c=c&1?(c>>>1)^0xedb88320:c>>>1;}return(c^0xffffffff)>>>0;}
function safeName(name:string){if(!/^[A-Za-z0-9_./ -]{1,180}$/.test(name)||name.startsWith('/')||name.split('/').some(x=>x==='..'||x==='.')||name.includes('//'))throw new Error('ZIP paths must be simple local filenames without traversal.');}
export function readSceneZip(bytes:Buffer):Map<string,Buffer>{
 if(bytes.length>SCENE_ZIP_MAX||bytes.length<22)throw new Error('Choose an ordinary scene-pack ZIP no larger than 34 MiB.');
 let end=-1;for(let p=bytes.length-22;p>=Math.max(0,bytes.length-65557);p--)if(bytes.readUInt32LE(p)===0x06054b50&&p+22+bytes.readUInt16LE(p+20)===bytes.length){end=p;break;}
 if(end<0)throw new Error('Invalid ZIP end record.');
 const count=bytes.readUInt16LE(end+10),size=bytes.readUInt32LE(end+12),start=bytes.readUInt32LE(end+16);
 if(bytes.readUInt16LE(end+4)||bytes.readUInt16LE(end+6)||bytes.readUInt16LE(end+8)!==count||count<1||count>80||start+size!==end)throw new Error('Split/ZIP64 archives and more than 80 entries are not supported.');
 const result=new Map<string,Buffer>(),names=new Set<string>(),ranges:{a:number;b:number}[]=[];let p=start,total=0;
 for(let i=0;i<count;i++){
  if(p+46>end||bytes.readUInt32LE(p)!==0x02014b50)throw new Error('Invalid ZIP directory.');
  const flags=bytes.readUInt16LE(p+8),method=bytes.readUInt16LE(p+10),crc=bytes.readUInt32LE(p+16),compressed=bytes.readUInt32LE(p+20),plain=bytes.readUInt32LE(p+24),n=bytes.readUInt16LE(p+28),extra=bytes.readUInt16LE(p+30),comment=bytes.readUInt16LE(p+32),offset=bytes.readUInt32LE(p+42);
  if(p+46+n+extra+comment>end||flags&~0x080e||flags&1||![0,8].includes(method)||bytes.readUInt16LE(p+34)||(bytes.readUInt32LE(p+38)>>>16&0xf000)===0xa000)throw new Error('Encrypted, linked or unsupported ZIP entries are not allowed.');
  const name=bytes.toString('utf8',p+46,p+46+n);safeName(name);
  if(names.has(name.toLowerCase()))throw new Error('Duplicate ZIP filenames are not allowed.');names.add(name.toLowerCase());
  if(plain>2*1024*1024||compressed>SCENE_ZIP_MAX||(total+=plain)>33*1024*1024)throw new Error('ZIP expands beyond the scene-pack limit.');
  if(offset+30>start||bytes.readUInt32LE(offset)!==0x04034b50||bytes.readUInt16LE(offset+6)!==flags||bytes.readUInt16LE(offset+8)!==method)throw new Error('Invalid ZIP file header.');
  const localN=bytes.readUInt16LE(offset+26),localExtra=bytes.readUInt16LE(offset+28),begin=offset+30+localN+localExtra,finish=begin+compressed;
  if(begin>start||finish>start||bytes.toString('utf8',offset+30,offset+30+localN)!==name||ranges.some(r=>offset<r.b&&finish>r.a))throw new Error('Invalid or overlapping ZIP entries.');
  ranges.push({a:offset,b:finish});
  const packed=bytes.subarray(begin,finish),data=method===0?packed:inflateRawSync(packed,{maxOutputLength:Math.max(1,plain+1)});
  if(data.length!==plain||crc32(data)!==crc)throw new Error('ZIP checksum or size does not match.');
  if(!name.endsWith('/'))result.set(name,Buffer.from(data));else if(data.length)throw new Error('ZIP directory contains data.');
  p+=46+n+extra+comment;
 }
 if(Math.min(...ranges.map(r=>r.a))!==0)throw new Error('Self-extracting ZIP prefixes are not supported.');
 if(p!==end)throw new Error('Invalid ZIP directory size.');
 if(!result.has('manifest.json')){
  const manifests=[...result.keys()].filter(n=>/^[^/]+\/manifest\.json$/.test(n));
  if(manifests.length!==1)throw new Error('The ZIP needs manifest.json at its root.');
  const prefix=manifests[0]!.slice(0,-'manifest.json'.length),unwrapped=new Map<string,Buffer>();
  for(const [name,data]of result){if(!name.startsWith(prefix))throw new Error('Use one pack folder in the ZIP.');unwrapped.set(name.slice(prefix.length),data);}return unwrapped;
 }
 return result;
}
export function writeSceneZip(files:Map<string,Buffer>):Buffer{
 const parts:Buffer[]=[],directory:Buffer[]=[];let offset=0;
 for(const [name,data]of files){safeName(name);const filename=Buffer.from(name),packed=deflateRawSync(data),crc=crc32(data),local=Buffer.alloc(30),central=Buffer.alloc(46);
  local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(8,8);local.writeUInt32LE(crc,14);local.writeUInt32LE(packed.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(filename.length,26);
  central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(8,10);central.writeUInt32LE(crc,16);central.writeUInt32LE(packed.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(filename.length,28);central.writeUInt32LE(offset,42);
  parts.push(local,filename,packed);directory.push(central,filename);offset+=local.length+filename.length+packed.length;
 }
 const cd=Buffer.concat(directory),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.size,8);end.writeUInt16LE(files.size,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...parts,cd,end]);
}
