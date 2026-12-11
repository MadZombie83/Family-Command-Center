/**
 * Scenes whose dashboard drawing is their frame sequence rather than their still.
 *
 * One at a time: a set is added here once its loop has been watched next to the
 * still. The list is the single source of truth for three things, so they cannot
 * drift apart:
 *
 * - `character-scenes.ts` draws the loop for these keys and the still for the rest
 * - `scripts/frame-manifest.ts` marks the matching frame set `wired`
 * - `vite.config.ts` ships only those folders, so a packaged app carries no art
 *   it never draws
 *
 * These are dashboard *scene* keys, not frame folder names. They are not always
 * the same: the spider's scene is `spiders` while its frames live in
 * `frames/spider/`. `SETTINGS` in `scripts/frame-manifest.ts` is where each
 * folder says which scene it draws, and that is the link the build uses.
 *
 * The spider's anchored web, the witch's glide and Santa's fly-by all live in
 * the frame path, beside their frames. A framed scene never reaches its own
 * `switch` case, so any scene with travel of its own has to move that motion
 * into the frame path before it can be listed here.
 */
export const FRAMED_SCENES = ['elves', 'pilgrims', 'turkey', 'spiders', 'witch', 'santa'] as const;
