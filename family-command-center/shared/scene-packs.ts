import { z } from 'zod';
export const SCENE_CONDITIONS=['clear','cloudy','rain','snow'] as const;
export const SCENE_PHASES=['dawn','day','dusk','night'] as const;
export type SceneCondition=typeof SCENE_CONDITIONS[number];
export type ScenePhase=typeof SCENE_PHASES[number];
export const BUILTIN_SCENE_PACK='countryside-v1';
export const SCENE_IMAGE_MAX=2*1024*1024;
export const SCENE_ZIP_MAX=34*1024*1024;
export const SCENE_PACK_LIMIT=10;
export const scenePackId=z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/);
export const scenePackInfoSchema=z.object({
 name:z.string().trim().min(1).max(80),
 attribution:z.string().trim().max(2000).default(''),
 license:z.string().max(16000).default(''),
 weatherBackgroundMode:z.enum(['condition','cloudy-under-animation']).default('condition'),
});
export interface ScenePack {
 id:string;name:string;attribution:string;license:string;weatherBackgroundMode:'condition'|'cloudy-under-animation';
 builtin:boolean;edited:boolean;revision:number;scenes:{condition:SceneCondition;phase:ScenePhase;url:string;width:number;height:number}[];
}
export function sceneFamily(condition:string):SceneCondition {
 if(['drizzle','rain','thunder','hail'].includes(condition))return 'rain';
 if(['snow','sleet'].includes(condition))return 'snow';
 return condition==='clear'?'clear':'cloudy';
}
export const SCENE_EDITED_MARKER='Edited household pack';
export const SCENE_EDITED_NOTE=`${SCENE_EDITED_MARKER}: replacement photos are supplied by the household and require its own permission. The FCC artwork notice applies only to unmodified original scenes.`;
export const SCENE_REQUIREMENTS=`FCC scene packs — still landscape images

16 scenes: clear, cloudy, rain, snow × dawn, day, dusk, night.
JPEG, PNG or still WebP only; no SVG, GIF, animation, HTML or scripts.
Each image: 16:9 (within 1%), at least 640×360 and at most 3840×2160;
2 MiB maximum. Recommended: 1920×1080, upright, sRGB, no EXIF rotation.
All 16 images in a pack must have the same dimensions. Images are not cropped.
Keep a consistent viewpoint/horizon. Leave room for interface panels and avoid
text, logos or important subjects at edges. Do not bake festive effects into
photos. For animated weather, use clean landscapes without painted falling rain
or snow; FCC supplies weather and seasonal overlays independently.

ZIP: manifest.json at its root (or inside one containing folder), with a files
object mapping each condition and day phase to a local JPG/PNG/WebP filename.
Download an existing pack as a complete working template. Ordinary stored or
Deflate ZIP only: no encryption, ZIP64, symlinks or external image URLs.
34 MiB archive maximum; 10 uploaded packs, 128 MiB total image storage.
Remove any uploaded pack from Appearance. If it is in use, the household
background returns to the original countryside pack and keeps its fit,
position, tint, blur and panel settings.
A pack is validated completely before it is saved; invalid imports change nothing.

weatherBackgroundMode: "condition" uses all 16 mapped photos. The optional
"cloudy-under-animation" uses cloudy photos for rain/snow when weather animation
is enabled, avoiding a doubled layer of painted and animated precipitation.
The original countryside pack uses this mode. Copies can choose either mode.

Include attribution and license text in the manifest or LICENSE.txt. Only upload
images you have permission to use. Uploaded JPEG/PNG/WebP metadata is removed;
keep your originals separately. Packs are private household data, stored in FCC's
SQLite database and included in database backups. Downloads are sanitized copies.
A copy keeps the source pack's rain/snow mode. Replacing a photo marks the pack
as edited and adds a separate edited-pack notice to downloads; review its
attribution and permission text before sharing.

These packs replace still landscape photos only. They do not install executable
animations, character rigs or change opacity, blur, tint, fit or panel settings.
`;
