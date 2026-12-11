// Source-only cross-app integration: node --import tsx tests/integration/reelcipe-sync.mjs
// The phone app lives in its own checkout (reelcipe/ on older machines, Reelcipe/
// on this one). DISHWEAVER_ROOT overrides the search.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {startServer,setupHousehold} from '../../tests/helpers.js';
const here=path.dirname(fileURLToPath(import.meta.url));
const dishRoot=process.env.DISHWEAVER_ROOT??['../../reelcipe','../../Reelcipe','../../../reelcipe','../../../Reelcipe'].map(dir=>path.resolve(here,dir)).find(dir=>existsSync(path.join(dir,'src/lib/fcc-worker.ts')));
if(!dishRoot)throw new Error('Dishweaver source not found; set DISHWEAVER_ROOT');
const load=file=>import(pathToFileURL(path.join(dishRoot,'src/lib',file)).href);
const {createSyncWorker}=await load('fcc-worker.ts');
const {emptySyncState,queueRecipe,useRemote,queueDelete}=await load('fcc-sync.ts');
const {fccDraft}=await load('fcc.ts');
const server=await startServer();
try{
 const {admin}=await setupHousehold(server);
 const pairing=await admin.json(await admin.post('/api/app-links/reelcipe/pair'));
 const payload=JSON.parse(decodeURIComponent(pairing.payload.slice(5)));
 const paired=await fetch(server.base+'/api/reelcipe/pair',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:payload.token})}).then(r=>r.json());
 let state={...emptySyncState(),pairing:{url:server.base,token:paired.token}};
 const id=randomUUID(),local={id,title:'Integration soup',ingredients:['2 onions'],steps:['Cook'],servings:'2',time:'',sourceUrl:'',platform:'Text',creator:'',image:'',sourceText:'',createdAt:1,updatedAt:1};
 const library=new Map([[id,local]]);
 const worker=createSyncWorker({load:()=>structuredClone(state),save:value=>{state=structuredClone(value);},list:async()=>[...library.values()],write:async recipe=>{library.set(recipe.id,{...recipe,createdAt:1,updatedAt:Date.now()});},remove:async id=>{library.delete(id);},request:async(url,token,path,body)=>{const r=await fetch(url+path,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});assert.equal(r.status,200,await r.clone().text());return r.json();}});
 await worker.sync();const recipeId=state.known[id].recipeId;
 let saved=(await admin.json(await admin.get('/api/recipes/'+recipeId))).recipe;
 await admin.put('/api/recipes/'+recipeId,{...saved,servings:'8'});
 const edit={...local,servings:'4'};library.set(id,edit);state=queueRecipe(state,edit,fccDraft(edit).draft);
 await worker.sync();assert.equal(state.conflicts.length,1);assert.equal(library.get(id).servings,'4');
 state=useRemote(state,id);await worker.sync();assert.equal(library.get(id).servings,'8');assert.equal(state.conflicts.length,0);
 saved=(await admin.json(await admin.get('/api/recipes/'+recipeId))).recipe;
 await admin.put('/api/meals',{date:new Date().toISOString().slice(0,10),mealType:'dinner',title:saved.title,recipe:{id:recipeId,version:saved.version},baseServings:2,servings:4});
 await worker.sync();assert.equal(state.plan[0].servings,4);
 library.delete(id);state=queueDelete(state,id);await worker.sync();assert.equal((await admin.get('/api/recipes/'+recipeId)).status,200);assert.equal(library.size,0);
 const second={...local,id:randomUUID(),title:'Delete test soup'};library.set(second.id,second);state=queueRecipe(state,second,fccDraft(second).draft);await worker.sync();
 const secondId=state.known[second.id].recipeId,version=state.known[second.id].version;
 assert.equal((await admin.del('/api/recipes/'+secondId+'?version='+version)).status,204);
 await worker.sync();assert.equal(library.has(second.id),false);
 console.log('PASS: actual FCC pairing + Reelcipe worker: upload, edit conflict, Use theirs restoration, meal-plan servings, planned-recipe protection and FCC deletion propagation');
}finally{await server.close();}
