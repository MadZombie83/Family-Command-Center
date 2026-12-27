import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {z} from 'zod';
import type {AppConfig} from '../config.js';
import {all,get,run,tx} from '../db.js';
import {ApiError} from '../lib/http.js';
import {sceneImage,type SceneImage} from '../lib/scene-image.js';
import {readSceneZip,writeSceneZip} from '../lib/scene-zip.js';
import {getHouseholdRow,getSettings,updateSettings} from './household.js';
import {BUILTIN_SCENE_PACK,SCENE_CONDITIONS,SCENE_PHASES,SCENE_PACK_LIMIT,SCENE_REQUIREMENTS,SCENE_EDITED_NOTE,scenePackInfoSchema,sceneFamily,type ScenePack,type SceneCondition,type ScenePhase} from '../../shared/scene-packs.js';
interface PackRow{id:string;household_id:string;name:string;attribution:string;license:string;weather_mode:ScenePack['weatherBackgroundMode'];revision:number;documents:string}
interface ImageRow{condition:SceneCondition;phase:ScenePhase;content_type:SceneImage['contentType'];width:number;height:number;bytes:Uint8Array}
const sourceRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
function hasEditNotice(documents:string){try{return !!JSON.parse(documents)['EDITED-PACK.txt'];}catch{return false;}}
const pathSchema=z.string().max(180).regex(/^[A-Za-z0-9_./ -]+$/).refine(s=>!s.startsWith('/')&&!s.split('/').some(p=>p==='..'||p==='.'||p===''));
const fileGroup=z.object({dawn:pathSchema,day:pathSchema,dusk:pathSchema,night:pathSchema});
const manifestSchema=scenePackInfoSchema.extend({files:z.object({clear:fileGroup,cloudy:fileGroup,rain:fileGroup,snow:fileGroup})});
function row(household:string,id:string){return get<PackRow>('SELECT * FROM scene_packs WHERE id=? AND household_id=?',id,household);}
export function packExists(household:string,id:string){return id===BUILTIN_SCENE_PACK||!!row(household,id);}
export function assertPack(household:string,id:string){if(!packExists(household,id))throw ApiError.notFound('Scene pack not found.');}
function url(id:string,condition:SceneCondition,phase:ScenePhase,revision:number){return id===BUILTIN_SCENE_PACK?`/weather/countryside-v1/images/${condition}/${phase}.webp`:`/api/scene-packs/${id}/images/${condition}/${phase}?v=${revision}`;}
export function packInfo(household:string,id:string):ScenePack{
 if(id===BUILTIN_SCENE_PACK)return {id,name:'Countryside — Weather & Time',attribution:'ChatGPT-generated landscapes supplied by the FCC owner. See the included artwork notices.',license:'FCC supplied artwork use notice. See LICENSE.txt in the downloaded pack.',weatherBackgroundMode:'cloudy-under-animation',builtin:true,edited:false,revision:1,scenes:SCENE_CONDITIONS.flatMap(condition=>SCENE_PHASES.map(phase=>({condition,phase,url:url(id,condition,phase,1),width:1280,height:720})))};
 const pack=row(household,id);if(!pack)throw ApiError.notFound('Scene pack not found.');
 const images=all<Omit<ImageRow,'bytes'>>('SELECT condition,phase,width,height,content_type FROM scene_pack_images WHERE pack_id=?',id);
 return {id,name:pack.name,attribution:pack.attribution,license:pack.license,weatherBackgroundMode:pack.weather_mode,builtin:false,edited:hasEditNotice(pack.documents),revision:pack.revision,scenes:images.map(i=>({condition:i.condition,phase:i.phase,width:i.width,height:i.height,url:url(id,i.condition,i.phase,pack.revision)}))};
}
export function listScenePacks(household:string){return [packInfo(household,BUILTIN_SCENE_PACK),...all<{id:string}>('SELECT id FROM scene_packs WHERE household_id=? ORDER BY created_at,id',household).map(p=>packInfo(household,p.id))];}
function builtinRoot(config:AppConfig){
 const roots=[path.join(config.webDistPath,'weather/countryside-v1'),path.join(sourceRoot,'web/public/weather/countryside-v1')];
 const root=roots.find(p=>existsSync(path.join(p,'manifest.json')));if(!root)throw new ApiError(503,'scene_pack_unavailable','The packaged landscape images are missing from this server.');return root;
}
async function builtinLicense(config:AppConfig){for(const root of [path.resolve(config.webDistPath,'../..'),sourceRoot,process.cwd()]){const file=path.join(root,'docs/ARTWORK_USE_NOTICE.md');if(existsSync(file))return readFile(file,'utf8');}throw new ApiError(503,'scene_license_unavailable','The original artwork use notice is missing. Restore the server documentation before copying or downloading the pack.');}
async function builtinDocuments(config:AppConfig):Promise<Record<string,string>>{for(const root of [path.resolve(config.webDistPath,'../..'),sourceRoot,process.cwd()]){const file=path.join(root,'docs/ARTWORK_PROVENANCE.md');if(existsSync(file))return {'ARTWORK_PROVENANCE.md':await readFile(file,'utf8')};}return {};}
async function builtinImages(config:AppConfig){const images:ImageRow[]=[];const root=builtinRoot(config);for(const condition of SCENE_CONDITIONS)for(const phase of SCENE_PHASES){const image=sceneImage(await readFile(path.join(root,'images',condition,phase+'.webp')));images.push({condition,phase,content_type:image.contentType,width:image.width,height:image.height,bytes:image.bytes});}return images;}
async function imagesFor(household:string,id:string,config:AppConfig){assertPack(household,id);return id===BUILTIN_SCENE_PACK?builtinImages(config):all<ImageRow>('SELECT * FROM scene_pack_images WHERE pack_id=?',id);}
function quota(household:string,additional:number,creating:boolean){
 const count=get<{n:number}>('SELECT COUNT(*) AS n FROM scene_packs WHERE household_id=?',household)?.n??0;
 if(creating&&count>=SCENE_PACK_LIMIT)throw ApiError.badRequest('Remove an uploaded pack before adding another (10 maximum).');
 const bytes=get<{n:number}>('SELECT COALESCE(SUM(length(i.bytes)),0) AS n FROM scene_pack_images i JOIN scene_packs p ON p.id=i.pack_id WHERE p.household_id=?',household)?.n??0;
 if(bytes+additional>128*1024*1024)throw ApiError.badRequest('Scene packs exceed 128 MiB. Remove an unused pack first.');
}
function insert(household:string,metadata:z.infer<typeof scenePackInfoSchema>,images:ImageRow[],documents:Record<string,string>={}){
 const id='pack-'+randomUUID();tx(()=>{quota(household,images.reduce((n,i)=>n+i.bytes.length,0),true);run('INSERT INTO scene_packs(id,household_id,name,attribution,license,weather_mode,documents,created_at) VALUES(?,?,?,?,?,?,?,?)',id,household,metadata.name,metadata.attribution,metadata.license,metadata.weatherBackgroundMode,JSON.stringify(documents),new Date().toISOString());
 for(const i of images)run('INSERT INTO scene_pack_images(pack_id,condition,phase,content_type,width,height,bytes) VALUES(?,?,?,?,?,?,?)',id,i.condition,i.phase,i.content_type,i.width,i.height,Buffer.from(i.bytes));});return packInfo(household,id);
}
export async function cloneScenePack(household:string,id:string,name:string,config:AppConfig){const info=packInfo(household,id),images=await imagesFor(household,id,config);const documents=id===BUILTIN_SCENE_PACK?await builtinDocuments(config):JSON.parse(row(household,id)!.documents) as Record<string,string>;return insert(household,{name,attribution:info.attribution,license:info.builtin?await builtinLicense(config):info.license,weatherBackgroundMode:info.weatherBackgroundMode},images,documents);}
export function importScenePack(household:string,archive:Buffer){
 try{
  const files=readSceneZip(archive),manifestFile=files.get('manifest.json');if(!manifestFile||manifestFile.length>80000)throw new Error('A manifest.json no larger than 80 KiB is required.');
  const metadata=manifestSchema.parse(JSON.parse(manifestFile.toString('utf8'))),images:ImageRow[]=[],used=new Set<string>(['manifest.json','README.txt','LICENSE.txt','ATTRIBUTION.txt','REQUIREMENTS.txt','ARTWORK_PROVENANCE.md','EDITED-PACK.txt']);
  for(const condition of SCENE_CONDITIONS)for(const phase of SCENE_PHASES){const name=metadata.files[condition][phase],data=files.get(name);if(!data)throw new Error(`Missing ${condition}/${phase} image: ${name}`);if(!/\.(png|jpe?g|webp)$/i.test(name))throw new Error('Scene files must be JPEG, PNG or WebP.');used.add(name);const image=sceneImage(data);if(images.length&&(images[0]!.width!==image.width||images[0]!.height!==image.height))throw new Error('All 16 scene images must have identical dimensions.');images.push({condition,phase,content_type:image.contentType,width:image.width,height:image.height,bytes:image.bytes});}
  for(const [name,data]of files){if(!used.has(name))throw new Error(`Unexpected file ${name}. Use a downloaded FCC pack as the template.`);if(!/\.(png|jpe?g|webp)$/i.test(name)&&data.length>64000)throw new Error('Pack text files must be no larger than 80 KiB.');}
  const documents:Record<string,string>={};
  for(const name of ['README.txt','LICENSE.txt','ATTRIBUTION.txt','ARTWORK_PROVENANCE.md','EDITED-PACK.txt'])if(files.has(name))documents[name]=files.get(name)!.toString('utf8');
  for(const [file,key]of [['LICENSE.txt','license'],['ATTRIBUTION.txt','attribution']] as const){if(documents[file]){if(metadata[key]&&metadata[key].trim()!==documents[file]!.trim())throw new Error(`Use matching ${key} text in manifest.json and ${file}.`);if(!metadata[key])metadata[key]=documents[file]!;}}
  const info=scenePackInfoSchema.parse(metadata);
  return insert(household,info,images,documents);
 }catch(error){if(error instanceof ApiError)throw error;throw ApiError.badRequest('Pack was not imported: '+(error instanceof z.ZodError?'Check the pack name and all 16 manifest scene paths.':(error as Error).message));}
}
export function patchScenePack(household:string,id:string,metadata:z.infer<typeof scenePackInfoSchema>){
 if(id===BUILTIN_SCENE_PACK)throw ApiError.badRequest('Make a copy before changing the original pack.');assertPack(household,id);
 run('UPDATE scene_packs SET name=?,attribution=?,license=?,weather_mode=?,revision=revision+1 WHERE id=? AND household_id=?',metadata.name,metadata.attribution,metadata.license,metadata.weatherBackgroundMode,id,household);return packInfo(household,id);
}
export function replaceSceneImage(household:string,id:string,condition:SceneCondition,phase:ScenePhase,bytes:Buffer){
 if(id===BUILTIN_SCENE_PACK)throw ApiError.badRequest('Make a copy before replacing an original scene.');assertPack(household,id);
 let image:SceneImage;try{image=sceneImage(bytes);}catch(error){throw ApiError.badRequest((error as Error).message);}
 tx(()=>{const old=get<ImageRow>('SELECT * FROM scene_pack_images WHERE pack_id=? AND condition=? AND phase=?',id,condition,phase);if(!old)throw ApiError.notFound();if(old.width!==image.width||old.height!==image.height)throw ApiError.badRequest(`This pack uses ${old.width}×${old.height} images. Resize the replacement to match.`);quota(household,image.bytes.length-old.bytes.length,false);const pack=row(household,id)!;const documents=JSON.parse(pack.documents) as Record<string,string>;documents['EDITED-PACK.txt']=SCENE_EDITED_NOTE;run('UPDATE scene_pack_images SET content_type=?,bytes=? WHERE pack_id=? AND condition=? AND phase=?',image.contentType,image.bytes,id,condition,phase);run('UPDATE scene_packs SET documents=?,revision=revision+1 WHERE id=?',JSON.stringify(documents),id);});return packInfo(household,id);
}
export function scenePhoto(household:string,id:string,condition:SceneCondition,phase:ScenePhase){assertPack(household,id);const image=get<ImageRow>('SELECT * FROM scene_pack_images WHERE pack_id=? AND condition=? AND phase=?',id,condition,phase);if(!image)throw ApiError.notFound();return image;}
export function removeScenePack(household:string,id:string){
 if(id===BUILTIN_SCENE_PACK)throw ApiError.badRequest('The original pack cannot be removed.');assertPack(household,id);
 return tx(()=>{
  // A removed pack must not leave a household look pointing at missing photos.
  // Keep every other appearance adjustment and select the original pack.
  const appearance=getSettings().displayAppearance,background=appearance?.background;
  const backgroundReset=background?.kind==='weather'&&background.value===id;
  if(backgroundReset&&appearance)updateSettings({displayAppearance:{...appearance,background:{...background,value:BUILTIN_SCENE_PACK}}});
  run('DELETE FROM scene_packs WHERE id=? AND household_id=?',id,household);
  return {backgroundReset};
 });
}
export async function exportScenePack(household:string,id:string,config:AppConfig){
 const info=packInfo(household,id),images=await imagesFor(household,id,config),files=new Map<string,Buffer>(),mapping:Record<string,Record<string,string>>={};
 for(const i of images){const ext=i.content_type==='image/jpeg'?'jpg':i.content_type==='image/png'?'png':'webp',name=`images/${i.condition}/${i.phase}.${ext}`;(mapping[i.condition]??={})[i.phase]=name;files.set(name,Buffer.from(i.bytes));}
 const documents=info.builtin?await builtinDocuments(config):JSON.parse(row(household,id)!.documents) as Record<string,string>;
 for(const [name,text]of Object.entries(documents))files.set(name,Buffer.from(text));
 let license=info.license;
 if(info.builtin)license=await builtinLicense(config);
 files.set('manifest.json',Buffer.from(JSON.stringify({format:'fcc.scene-pack.v1',name:info.name,version:'1.0.0',attribution:info.attribution,license,weatherBackgroundMode:info.weatherBackgroundMode,files:mapping},null,2)+'\n'));
 files.set('LICENSE.txt',Buffer.from(license));if(documents['ATTRIBUTION.txt'])files.set('ATTRIBUTION.txt',Buffer.from(info.attribution));files.set('REQUIREMENTS.txt',Buffer.from(SCENE_REQUIREMENTS));if(!files.has('README.txt'))files.set('README.txt',Buffer.from('Import this ZIP in FCC → Settings → Branding & Appearance → Scene packs. The original pack stays installed. Pack import never activates it automatically.\n'));
 return writeSceneZip(files);
}
/** Active household pack, with a safe built-in fallback for deleted local choices. */
export function sceneImageUrl(condition:string,phase:ScenePhase,effects:boolean,chosenId?:string){
 const household=getHouseholdRow();if(!household)return undefined;
 const saved=getSettings().displayAppearance?.background;
 const id=chosenId??(saved?.kind==='weather'?saved.value:BUILTIN_SCENE_PACK);
 if(id===BUILTIN_SCENE_PACK)return undefined;
 const pack=row(household.id,id);if(!pack)return undefined;
 let family=sceneFamily(condition);
 if(effects&&pack.weather_mode==='cloudy-under-animation'&&['rain','snow'].includes(family))family='cloudy';
 return url(id,family,phase,pack.revision);
}
