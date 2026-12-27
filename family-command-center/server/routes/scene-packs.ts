import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import type {AppConfig} from '../config.js';
import {requireAuth,requirePermission} from '../auth/guards.js';
import {ApiError} from '../lib/http.js';
import {commit} from '../http/helpers.js';
import {SCENE_CONDITIONS,SCENE_PHASES,SCENE_IMAGE_MAX,SCENE_ZIP_MAX,scenePackId,scenePackInfoSchema} from '../../shared/scene-packs.js';
import {listScenePacks,cloneScenePack,importScenePack,patchScenePack,replaceSceneImage,scenePhoto,removeScenePack,exportScenePack} from '../services/scene-packs.js';
function manager(request:FastifyRequest){const ctx=requireAuth(request);requirePermission(ctx,'manage_household');if(ctx.device==='tv')throw ApiError.forbidden('Manage scene packs from a signed-in phone or computer.');return ctx;}
function data(body:unknown,limit:number){const value=z.object({data:z.string().max(Math.ceil(limit/3)*4)}).parse(body).data;if(!value||value.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(value))throw ApiError.badRequest('The uploaded file was not valid base64.');const buffer=Buffer.from(value,'base64');if(buffer.length>limit||buffer.toString('base64')!==value)throw ApiError.badRequest('The uploaded file exceeds its limit or is invalid.');return buffer;}
const idParams=z.object({id:scenePackId});
export default async function scenePackRoutes(app:FastifyInstance,config:AppConfig){
 app.get('/api/scene-packs',async request=>({packs:listScenePacks(requireAuth(request).household.id)}));
 app.post('/api/scene-packs/import',{bodyLimit:Math.ceil(SCENE_ZIP_MAX/3)*4+2048,onRequest:async request=>{manager(request);}},async request=>{const ctx=manager(request),pack=importScenePack(ctx.household.id,data(request.body,SCENE_ZIP_MAX));commit(['settings'],ctx.profile.id);return pack;});
 app.post('/api/scene-packs/:id/copy',async request=>{const ctx=manager(request),{id}=idParams.parse(request.params),{name}=scenePackInfoSchema.pick({name:true}).parse(request.body),pack=await cloneScenePack(ctx.household.id,id,name,config);commit(['settings'],ctx.profile.id);return pack;});
 app.patch('/api/scene-packs/:id',async request=>{const ctx=manager(request),{id}=idParams.parse(request.params),pack=patchScenePack(ctx.household.id,id,scenePackInfoSchema.parse(request.body));commit(['settings'],ctx.profile.id);return pack;});
 app.put('/api/scene-packs/:id/images/:condition/:phase',{bodyLimit:Math.ceil(SCENE_IMAGE_MAX/3)*4+2048,onRequest:async request=>{manager(request);}},async request=>{const ctx=manager(request),{id,condition,phase}=idParams.extend({condition:z.enum(SCENE_CONDITIONS),phase:z.enum(SCENE_PHASES)}).parse(request.params),pack=replaceSceneImage(ctx.household.id,id,condition,phase,data(request.body,SCENE_IMAGE_MAX));commit(['settings'],ctx.profile.id);return pack;});
 app.get('/api/scene-packs/:id/images/:condition/:phase',async(request,reply)=>{const ctx=requireAuth(request),{id,condition,phase}=idParams.extend({condition:z.enum(SCENE_CONDITIONS),phase:z.enum(SCENE_PHASES)}).parse(request.params),photo=scenePhoto(ctx.household.id,id,condition,phase);return reply.type(photo.content_type).header('Cache-Control','private, no-store').send(Buffer.from(photo.bytes));});
 app.get('/api/scene-packs/:id/download',async(request,reply)=>{const ctx=manager(request),{id}=idParams.parse(request.params),archive=await exportScenePack(ctx.household.id,id,config);return reply.type('application/zip').header('Content-Disposition',`attachment; filename="fcc-scene-pack-${id}.zip"`).send(archive);});
 app.delete('/api/scene-packs/:id',async request=>{const ctx=manager(request),{id}=idParams.parse(request.params),result=removeScenePack(ctx.household.id,id);commit(['settings'],ctx.profile.id);return {ok:true,...result};});
}
