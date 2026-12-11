/**
 * Drop-in frame sequences for the character scenes.
 *
 * The v4 art package shipped the animation for six of the scenes as 24-frame
 * loops in its `previews/*.gif` test renders — real, distinct frames framed
 * exactly like the approved art, transparent, not four held poses. They are unpacked to
 * `web/public/effects/cartoon/frames/<set>/NN.webp` and described by
 * `frames/manifest.json`, which `scripts/frame-manifest.ts` regenerates from
 * the folders.
 *
 * So a scene's movement can come from the drawing itself rather than from
 * squashing the whole picture: `drawSceneFrame` swaps in frame N, and the
 * caller keeps the placement, fade and scale it already had. A frame that has
 * not decoded is skipped for the nearest one that has, so one bad file cannot
 * punch a hole in the loop; before any frame is ready the call returns false and
 * the caller draws the still, so a half-loaded loop never shows a blank card.
 *
 * Nothing here decides *which* scenes use frames — `shared/framed-scenes.ts`
 * owns that list, one scene at a time. The manifest marks those sets `wired`,
 * and only those are indexed here, so a scene cannot load a loop the build
 * stops shipping.
 */
import manifest from '../../public/effects/cartoon/frames/manifest.json';
import { drawImageArt, type ArtOptions } from './cartoon-art.js';

export interface FrameSet {
  dir: string;
  files: string[];
  count: number;
  fps: number;
  still: string | null;
  /** The dashboard scene this folder draws; the key `frameSet` is asked for. */
  scene: string | null;
  wired: boolean;
}

const FRAME_BASE = '/effects/cartoon/frames';

const SETS = (manifest as unknown as { sets: Record<string, FrameSet> }).sets;

// The manifest leaves out frames it cannot read and says why. Say it once in the
// console rather than shortening a loop in silence.
const WARNINGS = (manifest as unknown as { warnings?: string[] }).warnings ?? [];
if (WARNINGS.length && typeof console !== 'undefined') {
  console.warn(`frame sets: ${WARNINGS.length} problem(s) in the manifest\n${WARNINGS.map((w) => `  ! ${w}`).join('\n')}`);
}

const images = new Map<string, HTMLImageElement>();

// Indexed by scene, not by folder: the spider's scene is `spiders` while its
// frames live in `spider/`. The entry carries the folder (`dir`) for its URLs.
// Only wired sets are indexed — an unwired folder has no code path that draws it.
const BY_SCENE = new Map<string, FrameSet>();
for (const set of Object.values(SETS)) if (set.scene && set.wired) BY_SCENE.set(set.scene, set);

/** The set for a scene key, or null when that scene still has only one drawing. */
export function frameSet(key: string): FrameSet | null {
  return BY_SCENE.get(key) ?? null;
}

/** Frame number for a playback clock, wrapped into the loop. */
export function frameIndexAt(key: string, seconds: number): number {
  const set = frameSet(key);
  if (!set || set.count === 0) return 0;
  const index = Math.floor(seconds * set.fps) % set.count;
  return index < 0 ? index + set.count : index;
}

function imageAt(key: string, index: number): HTMLImageElement | null {
  const set = frameSet(key);
  if (!set || set.count === 0 || typeof Image === 'undefined') return null;
  const i = ((index % set.count) + set.count) % set.count;
  const token = `${key}/${i}`;
  let img = images.get(token);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    img.src = `${FRAME_BASE}/${set.dir}/${set.files[i]}`;
    images.set(token, img);
  }
  return img;
}

/**
 * Draws one frame of a set in the same place, at the same height and with the
 * same options the still would use. The frame's own pixel size is used, so a
 * set re-exported at another resolution still lands at the requested height.
 */
export function drawSceneFrame(
  ctx: CanvasRenderingContext2D, key: string, index: number, options: ArtOptions = {},
): boolean {
  const set = frameSet(key);
  if (!set) return false;
  // A frame that failed to decode must not punch a one-frame hole in the loop:
  // draw the nearest frame that did load instead.
  for (let step = 0; step < set.count; step += 1) {
    const img = imageAt(key, index + step);
    if (img && img.complete && img.naturalWidth > 0) {
      return drawImageArt(ctx, img, { src: img.src, w: img.naturalWidth, h: img.naturalHeight }, options);
    }
  }
  return false;
}

/** Starts loading every frame of a set, once. */
export function prefetchFrames(key: string): void {
  const set = frameSet(key);
  if (!set) return;
  for (let i = 0; i < set.count; i += 1) void imageAt(key, i);
}
