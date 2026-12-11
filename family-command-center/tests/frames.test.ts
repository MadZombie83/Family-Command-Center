import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FRAMED_SCENES } from '../shared/framed-scenes.js';

/**
 * The dashboard draws a loop only when the scene list, the manifest's `wired`
 * flag and the folder's `scene` agree. A typo in either place falls back to the
 * still without an error, so check the agreement here.
 */
interface FrameSet { dir: string; count: number; scene: string | null; wired: boolean }
const manifest = JSON.parse(readFileSync(
  new URL('../web/public/effects/cartoon/frames/manifest.json', import.meta.url), 'utf8',
)) as { sets: Record<string, FrameSet> };

test('every framed scene has a complete, wired frame set', () => {
  for (const scene of FRAMED_SCENES) {
    const set = Object.values(manifest.sets).find((entry) => entry.scene === scene);
    assert.ok(set, `${scene}: no frame folder names this scene (check SETTINGS in scripts/frame-manifest.ts)`);
    assert.equal(set.wired, true, `${scene}: the manifest is stale or unwired — run npm run frames`);
    assert.ok(set.count > 0, `${scene}: the frame set is empty`);
  }
  // The other direction too: a dropped scene must not still ship as `wired`.
  for (const set of Object.values(manifest.sets)) {
    if (!set.scene) continue;
    assert.equal(set.wired, (FRAMED_SCENES as readonly string[]).includes(set.scene),
      `${set.dir}: the manifest's wired flag disagrees with FRAMED_SCENES — run npm run frames`);
  }
});
