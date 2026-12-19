import {useEffect,useState} from 'react';
import {BUILTIN_SCENE_PACK,SCENE_CONDITIONS,SCENE_PHASES,SCENE_IMAGE_MAX,SCENE_ZIP_MAX,SCENE_REQUIREMENTS,type ScenePack,type SceneCondition,type ScenePhase} from '../../../shared/scene-packs.js';
import {useApp,useResource} from '../lib/store.js';
import {Field} from './ui.js';
import '../styles/scene-packs.css';
async function fileData(file:File,limit:number){if(file.size>limit)throw new Error(`File is too large. Maximum ${limit===SCENE_IMAGE_MAX?'2':'34'} MiB.`);return new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]??'');reader.onerror=()=>reject(new Error('Could not read this file.'));reader.readAsDataURL(file);});}
function downloadBlob(blob:Blob,name:string){const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=name;document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),5000);}
export function ScenePackManager({selectedId,onSelect,canManage}:{selectedId:string;onSelect:(id:string)=>void;canManage:boolean}){
 const {mutate,notify}=useApp();const library=useResource<{packs:ScenePack[]}>('/api/scene-packs',[],{scopes:['settings']});
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[copyName,setCopyName]=useState('My landscape pack');
 const [edited,setEdited]=useState<ScenePack|null>(null);
 const packs=library.data?.packs??[],selected=packs.find(p=>p.id===selectedId)??packs[0];
 useEffect(()=>{setEdited(selected??null);},[selected?.id,selected?.revision]);
 async function act(work:()=>Promise<void>){setBusy(true);setError('');try{await work();}catch(failure){setError((failure as Error).message);}finally{setBusy(false);}}
 async function importFile(file:File){await act(async()=>{const pack=await mutate<ScenePack>('POST','/api/scene-packs/import',{data:await fileData(file,SCENE_ZIP_MAX)});await library.refresh();onSelect(pack.id);notify('Pack uploaded. Preview it, then apply your appearance to publish it.','success');});}
 async function replace(file:File,condition:SceneCondition,phase:ScenePhase){if(!selected)return;await act(async()=>{await mutate('PUT',`/api/scene-packs/${selected.id}/images/${condition}/${phase}`,{data:await fileData(file,SCENE_IMAGE_MAX)});await library.refresh();notify('Scene photo replaced. Review attribution and permission notes before sharing.','success');});}
 async function download(){if(!selected)return;await act(async()=>{const response=await fetch(`/api/scene-packs/${selected.id}/download`,{credentials:'same-origin'});if(!response.ok){const body=await response.json();throw new Error(body.message??'Could not download this pack.');}downloadBlob(await response.blob(),`fcc-scene-pack-${selected.id}.zip`);});}
 return <section className="scene-packs stack gap-12" aria-label="Scene packs">
  <h4>Weather & time scene packs</h4>
  <p className="muted">Choose the landscape set behind your interface. Selection previews on this screen; use the Appearance apply button to save or share it. Your fit, position, tint, blur and panel transparency stay as they are.</p>
  <Field label="Landscape pack"><select className="select" value={selectedId} disabled={busy||library.loading} onChange={e=>onSelect(e.target.value)}>
   {!packs.length?<option value={BUILTIN_SCENE_PACK}>Countryside — Weather & Time</option>:null}
   {packs.map(p=><option key={p.id} value={p.id}>{p.name}{p.builtin?' (original)':''}</option>)}
  </select></Field>
  <div className="row gap-8" style={{flexWrap:'wrap'}}>
   <button className="btn btn--primary" type="button" disabled={busy||!selected} onClick={()=>selected&&onSelect(selected.id)}>Use selected pack</button>
   <button className="btn" type="button" disabled={busy||!selected||!canManage} onClick={()=>void download()}>Download selected pack</button>
   <label className={`btn scene-packs__file ${busy||!canManage?'is-disabled':''}`}>
    Upload pack ZIP<input className="visually-hidden" type="file" accept=".zip,application/zip" aria-label="Upload scene pack ZIP" disabled={busy||!canManage} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void importFile(file);}} />
   </label>
  </div>
  <details><summary>Image, scene and ZIP requirements</summary>
   <p>Use 16 coordinated landscape photos: clear, cloudy, rain and snow, each at dawn, day, dusk and night. JPEG, PNG or still WebP; 16:9; 640×360 through 3840×2160; up to 2 MiB each. All photos in one pack must have the same dimensions. 1920×1080 is recommended.</p>
   <p>Export images upright. Keep the same viewpoint and horizon. Avoid embedded text and festive effects; weather and seasonal animation remain separate. Only use images you have permission to use. Uploads have embedded metadata removed.</p>
   <p>Download the original or any installed pack as a ready-to-edit ZIP template. Keep manifest.json and its 16 mapped image paths. Ordinary ZIP, up to 34 MiB, with no passwords, scripts, external URLs or ZIP64. Up to 10 uploaded packs and 128 MiB total image storage. Invalid imports leave installed packs unchanged.</p>
   <button className="btn btn--sm" type="button" onClick={()=>downloadBlob(new Blob([SCENE_REQUIREMENTS],{type:'text/plain'}),'FCC-scene-pack-requirements.txt')}>Download requirements</button>
   <p>These packs contain still landscape photos. Character animations, weather effects and holiday scheduling keep their existing controls.</p>
  </details>
  {canManage?<div className="scene-packs__copy row gap-8">
   <Field label="New pack name"><input className="input" value={copyName} maxLength={80} disabled={busy} onChange={e=>setCopyName(e.target.value)}/></Field>
   <button className="btn" type="button" disabled={busy||!selected||!copyName.trim()} onClick={()=>void act(async()=>{const pack=await mutate<ScenePack>('POST',`/api/scene-packs/${selected!.id}/copy`,{name:copyName.trim()});await library.refresh();onSelect(pack.id);notify('Copy created. Replace individual scene photos below.','success');})}>Create editable copy</button>
  </div>:null}
  {selected?<>
   <p className="muted">{selected.builtin?'The original pack is protected. Create an editable copy to add your own scene photos.':'Replacing photos or saving pack details updates this pack on every screen already using it. Download a copy first if you want to keep the previous version.'}</p>
   {selected.edited?<p className="muted">This pack includes household replacement photos. Review its attribution and permission notes before sharing.</p>:null}
   {!selected.builtin&&canManage&&edited?<details><summary>Edit pack details</summary><div className="stack gap-12">
    <Field label="Pack name"><input className="input" value={edited.name} maxLength={80} disabled={busy} onChange={e=>setEdited({...edited,name:e.target.value})}/></Field>
    <Field label="Attribution"><textarea className="input" value={edited.attribution} maxLength={2000} disabled={busy} onChange={e=>setEdited({...edited,attribution:e.target.value})}/></Field>
    <Field label="License / permission notes"><textarea className="input" value={edited.license} maxLength={16000} disabled={busy} onChange={e=>setEdited({...edited,license:e.target.value})}/></Field>
    <Field label="Rain and snow background behavior"><select className="select" value={edited.weatherBackgroundMode} disabled={busy} onChange={e=>setEdited({...edited,weatherBackgroundMode:e.target.value as ScenePack['weatherBackgroundMode']})}>
     <option value="condition">Use each condition’s photo (all 16 scenes)</option><option value="cloudy-under-animation">Use cloudy photos under animated rain/snow</option>
    </select></Field>
    <p className="muted">Use cloudy photos under animation if rain or snow is already painted into your scene photos and you want to avoid double precipitation.</p>
    <div className="row gap-8"><button className="btn" type="button" disabled={busy||!edited.name.trim()} onClick={()=>void act(async()=>{await mutate('PATCH',`/api/scene-packs/${selected.id}`,{name:edited.name,attribution:edited.attribution,license:edited.license,weatherBackgroundMode:edited.weatherBackgroundMode});await library.refresh();notify('Pack details saved','success');})}>Save pack details</button>
    <button className="btn" type="button" disabled={busy} onClick={()=>{if(window.confirm(`Remove “${selected.name}”? Download it first if you want a backup. The original pack is kept.`))void act(async()=>{await mutate('DELETE',`/api/scene-packs/${selected.id}`);await library.refresh();onSelect(BUILTIN_SCENE_PACK);notify('Pack removed','success');});}}>Remove pack</button></div>
   </div></details>:null}
   <div className="scene-pack-grid">{SCENE_CONDITIONS.flatMap(condition=>SCENE_PHASES.map(phase=>{const scene=selected.scenes.find(s=>s.condition===condition&&s.phase===phase);return <div className="scene-pack-tile" key={condition+'/'+phase}>
    {scene?<img src={scene.url} alt={`${selected.name}: ${condition}, ${phase}`} loading="lazy"/>:null}
    <strong>{condition} · {phase}</strong><small>{scene?.width}×{scene?.height}</small>
    {!selected.builtin&&canManage?<label className={`btn btn--sm ${busy?'is-disabled':''}`}>Replace photo<input className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" aria-label={`Replace ${condition} ${phase} scene photo`} disabled={busy} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void replace(file,condition,phase);}}/></label>:null}
   </div>;}))}</div>
   {selected.attribution?<p className="muted">Attribution: {selected.attribution}</p>:null}
  </>:null}
  {busy?<p role="status">Working with scene pack…</p>:null}
  {error||library.error?<p role="alert" className="auth-error">{error||library.error?.message}</p>:null}
 </section>;
}
