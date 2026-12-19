import {inflateSync} from 'node:zlib';
import {sanitizeImage} from './image-metadata.js';
import {crc32} from './scene-zip.js';
import {SCENE_IMAGE_MAX} from '../../shared/scene-packs.js';
export interface SceneImage {bytes:Buffer;contentType:'image/png'|'image/jpeg'|'image/webp';width:number;height:number;extension:'png'|'jpg'|'webp'}
export function sceneImage(input:Buffer):SceneImage{
 if(!input.length||input.length>SCENE_IMAGE_MAX)throw new Error('Each scene photo must be no larger than 2 MiB.');
 const dimensions=(width:number,height:number)=>{if(width<640||height<360||width>3840||height>2160||Math.abs(width/height-16/9)>.018)throw new Error('Use a 16:9 landscape between 640×360 and 3840×2160 (recommended 1920×1080).');};
 let image:SceneImage;
 if(input.subarray(0,4).toString()==='RIFF'&&input.toString('ascii',8,12)==='WEBP'){
  if(input.length<20||input.readUInt32LE(4)+8!==input.length)throw new Error('Invalid WebP size.');
  const parts:Buffer[]=[];let offset=12,width=0,height=0,canvasW=0,canvasH=0,frames=0;
  while(offset+8<=input.length){
   const type=input.toString('ascii',offset,offset+4),length=input.readUInt32LE(offset+4),end=offset+8+length+(length&1);
   if(end>input.length)throw new Error('Truncated WebP.');
   const body=input.subarray(offset+8,offset+8+length);
   if(type==='ANIM'||type==='ANMF')throw new Error('Use a still image; animated WebP is not supported.');
   if(type==='VP8X'){if(length!==10||body[0]!&2)throw new Error('Animated or invalid WebP.');canvasW=body.readUIntLE(4,3)+1;canvasH=body.readUIntLE(7,3)+1;}
   if(type==='VP8 '){if(length<10||!body.subarray(3,6).equals(Buffer.from([0x9d,1,0x2a])))throw new Error('Invalid WebP frame.');width=body.readUInt16LE(6)&0x3fff;height=body.readUInt16LE(8)&0x3fff;frames++;}
   if(type==='VP8L'){if(length<5||body[0]!==0x2f||body[4]!&0xe0)throw new Error('Invalid lossless WebP.');const bits=body.readUInt32LE(1);width=(bits&0x3fff)+1;height=((bits>>>14)&0x3fff)+1;frames++;}
   if(['VP8X','VP8 ','VP8L','ALPH'].includes(type)){
    const chunk=Buffer.from(input.subarray(offset,end));if(type==='VP8X')chunk[8]=chunk[8]!&~0x2c;parts.push(chunk);
   }
   offset=end;
  }
  if(offset!==input.length||frames!==1||!width||!height||canvasW&&(canvasW!==width||canvasH!==height))throw new Error('Invalid still WebP dimensions.');
  const header=Buffer.from(input.subarray(0,12));header.writeUInt32LE(parts.reduce((s,b)=>s+b.length,4),4);
  image={bytes:Buffer.concat([header,...parts]),width,height,contentType:'image/webp',extension:'webp'};
 }else{
  if(input.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))){
   let p=8,idat=false,ended=false;const compressed:Buffer[]=[];while(p+12<=input.length){const n=input.readUInt32BE(p),end=p+12+n;if(end>input.length)throw new Error('Truncated PNG.');const type=input.toString('ascii',p+4,p+8);if(crc32(input.subarray(p+4,p+8+n))!==input.readUInt32BE(p+8+n))throw new Error('PNG checksum mismatch.');if(type==='acTL')throw new Error('Animated PNG is not supported.');if(p===8&&(type!=='IHDR'||n!==13))throw new Error('Invalid PNG header.');if(type==='IDAT'){idat=true;compressed.push(input.subarray(p+8,p+8+n));}p=end;if(type==='IEND'){ended=n===0;break;}}
   if(!ended||!idat||p!==input.length)throw new Error('Invalid PNG image.');
   const width=input.readUInt32BE(16),height=input.readUInt32BE(20),depth=input[24]!,color=input[25]!;
   dimensions(width,height);
   const channels:Record<number,number>={0:1,2:3,3:1,4:2,6:4},depths:Record<number,number[]>={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
   if(!depths[color]?.includes(depth)||input[26]!==0||input[27]!==0||input[28]!>1)throw new Error('Unsupported PNG encoding.');
   const passes=input[28]===0?[[0,0,1,1]]:[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]];
   const rows:{bytes:number;count:number}[]=[];let expected=0;
   for(const [x,y,dx,dy]of passes){const w=Math.max(0,Math.ceil((width-x!)/dx!)),h=Math.max(0,Math.ceil((height-y!)/dy!));if(w&&h){const bytes=Math.ceil(w*channels[color]!*depth/8)+1;rows.push({bytes,count:h});expected+=bytes*h;}}
   const pixels=inflateSync(Buffer.concat(compressed),{maxOutputLength:expected+1});if(pixels.length!==expected)throw new Error('PNG pixel data is incomplete.');
   let row=0;for(const pass of rows)for(let y=0;y<pass.count;y++){if(pixels[row]!>4)throw new Error('Invalid PNG row filter.');row+=pass.bytes;}

  }else if(input[0]!==255||input[1]!==216||input.at(-2)!==255||input.at(-1)!==217||input.indexOf(Buffer.from([255,218]),2)<0)throw new Error('Use a JPEG, PNG or still WebP image.');
  const clean=sanitizeImage(input);image={...clean,extension:clean.contentType==='image/png'?'png':'jpg'};
 }
 dimensions(image.width,image.height);
 return image;
}
