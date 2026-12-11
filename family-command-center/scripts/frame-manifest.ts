/**
 * Builds the frame-sequence manifest the dashboard and the frame-player page
 * both read.
 *
 * A frame set is one folder of numbered images:
 *
 *   web/public/effects/cartoon/frames/elves/01.webp … 24.webp
 *
 * Drop a folder of frames in and either run `npm run frames` or let the dev
 * server rebuild the manifest as the files land (see the plugin in
 * vite.config.ts). Nothing else has to change for the set to appear in
 * `/rig-preview/frames.html`.
 *
 * The manifest is also the integrity gate. A frame that is empty, truncated or
 * has no readable header is left out and reported, rather than listed and then
 * drawn as a silent blank once per loop; a set whose frames disagree on canvas
 * size is reported too, because those frames will jitter. The warnings travel
 * with the manifest, so the player can show them without anyone reading a log.
 *
 * The timing and the reference still live here rather than in the folders so a
 * set can be dropped in with plain files and still loop at the right speed.
 */
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FRAMED_SCENES } from '../shared/framed-scenes.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const FRAMES_DIR = join(ROOT, 'web/public/effects/cartoon/frames');
export const MANIFEST_PATH = join(FRAMES_DIR, 'manifest.json');

const IMAGE_FILE = /\.(webp|png|gif|avif|jpe?g)$/i;

/** Default playback rate for a set nobody has configured yet. */
const DEFAULT_FPS = 8;

/**
 * Per-set timing, the approved still the frames are checked against, and the
 * dashboard scene the folder draws.
 *
 * `scene` is the link between a folder and a scene key, which are not always the
 * same word: the spider's scene is `spiders`, its folder `spider`. That is how
 * `FRAMED_SCENES` (scene keys) decides which folders a package ships.
 *
 * The fps values are the rates the packed GIF previews were authored at:
 * 24 frames over 2.64 s for most of them, 2.88 s for the Santa team. A set that
 * is not listed falls back to DEFAULT_FPS, no reference still and no scene.
 */
const SETTINGS: Record<string, { fps: number; still?: string; scene: string }> = {
  elves: { fps: 9.09, still: 'christmas/elves_NEW_CARTOON.png', scene: 'elves' },
  pilgrims: { fps: 9.09, still: 'thanksgiving/pilgrims_NEW_CARTOON.png', scene: 'pilgrims' },
  turkey: { fps: 9.09, still: 'thanksgiving/turkey_NEW_CARTOON.png', scene: 'turkey' },
  spider: { fps: 9.09, still: 'halloween/spider_with_web.png', scene: 'spiders' },
  witch: { fps: 9.09, still: 'halloween/witch_on_broom_NEW_CARTOON.png', scene: 'witch' },
  santa: { fps: 8.33, still: 'christmas/santa_nine_reindeer.png', scene: 'santa' },
};

export interface FrameSetEntry {
  /** Folder name under `frames/`. */
  dir: string;
  /** Frame files in playback order, relative to `dir`. */
  files: string[];
  count: number;
  fps: number;
  /** The approved still this loop replaces, for the preview page's onion skin. */
  still: string | null;
  /** The dashboard scene this folder draws, or null for a folder with no scene. */
  scene: string | null;
  /** True when the dashboard draws this loop; only these ship in a package. */
  wired: boolean;
}

export interface FrameManifest {
  note: string;
  sets: Record<string, FrameSetEntry>;
  /** Skipped files and sets whose frames are not one canvas size. */
  warnings: string[];
}

/** Numeric-aware order: 2 before 10, whatever the zero padding. */
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/**
 * Canvas size from the file header. A zero-byte or half-written file has no
 * header, which is exactly the case worth catching before it becomes a blank
 * frame. Formats without a cheap header (jpeg, avif) return 0×0 and are only
 * size-checked.
 */
function imageSize(path: string): { w: number; h: number } | null {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return null;
  }
  try {
    const head = Buffer.alloc(64);
    const read = readSync(fd, head, 0, 64, 0);
    if (read < 16) return null;
    if (head.toString('ascii', 1, 4) === 'PNG') {
      return { w: head.readUInt32BE(16), h: head.readUInt32BE(20) };
    }
    if (head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP') {
      const chunk = head.toString('ascii', 12, 16);
      if (chunk === 'VP8X') return { w: 1 + head.readUIntLE(24, 3), h: 1 + head.readUIntLE(27, 3) };
      if (chunk === 'VP8L') {
        const bits = head.readUInt32LE(21);
        return { w: 1 + (bits & 0x3fff), h: 1 + ((bits >> 14) & 0x3fff) };
      }
      if (chunk === 'VP8 ') return { w: head.readUInt16LE(26) & 0x3fff, h: head.readUInt16LE(28) & 0x3fff };
      return null;
    }
    if (head.toString('ascii', 0, 3) === 'GIF') {
      return { w: head.readUInt16LE(6), h: head.readUInt16LE(8) };
    }
    return { w: 0, h: 0 };
  } finally {
    closeSync(fd);
  }
}

const NOTE = 'Generated by scripts/frame-manifest.ts — do not edit by hand. Drop a folder of numbered frames in this directory, then run `npm run frames` (the dev server does it for you).';

export function buildFrameManifest(): FrameManifest {
  const sets: Record<string, FrameSetEntry> = {};
  const warnings: string[] = [];
  if (!existsSync(FRAMES_DIR)) return { note: NOTE, sets, warnings };

  for (const entry of readdirSync(FRAMES_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const dir = join(FRAMES_DIR, entry.name);
    const files: string[] = [];
    const shapes = new Map<string, number>();

    for (const name of readdirSync(dir).filter((file) => IMAGE_FILE.test(file) && !file.startsWith('.')).sort(byName)) {
      const path = join(dir, name);
      let bytes = 0;
      try {
        bytes = statSync(path).size;
      } catch {
        warnings.push(`${entry.name}/${name}: disappeared while reading — skipped`);
        continue;
      }
      if (bytes < 32) {
        warnings.push(`${entry.name}/${name}: empty or truncated (${bytes} bytes) — skipped`);
        continue;
      }
      const size = imageSize(path);
      if (!size) {
        warnings.push(`${entry.name}/${name}: no readable image header — skipped`);
        continue;
      }
      if (size.w) {
        const shape = `${size.w}×${size.h}`;
        shapes.set(shape, (shapes.get(shape) ?? 0) + 1);
      }
      files.push(name);
    }

    if (!files.length) continue;
    if (shapes.size > 1) {
      warnings.push(`${entry.name}: frames are not one canvas size (${[...shapes.keys()].join(', ')}) — they will jitter`);
    }
    const settings = SETTINGS[entry.name];
    const scene = settings ? settings.scene : null;
    sets[entry.name] = {
      dir: entry.name,
      files,
      count: files.length,
      fps: settings ? settings.fps : DEFAULT_FPS,
      still: settings && settings.still ? `/effects/cartoon/v3/${settings.still}` : null,
      scene,
      wired: scene !== null && (FRAMED_SCENES as readonly string[]).includes(scene),
    };
  }

  // A scene wired for the dashboard with no folder behind it would fall back to
  // the still without anyone noticing, so say it here where the player and the
  // build both read it.
  for (const scene of FRAMED_SCENES) {
    if (Object.values(sets).some((set) => set.scene === scene)) continue;
    warnings.push(`${scene}: wired for the dashboard but no frame folder draws it — it falls back to the still`);
  }

  return { note: NOTE, sets, warnings };
}

/**
 * Frame folders a packaged app has to carry, derived from the same two lists the
 * dashboard and the manifest use. The build deletes every other folder.
 */
export function wiredFolders(): string[] {
  return Object.entries(SETTINGS)
    .filter(([, settings]) => (FRAMED_SCENES as readonly string[]).includes(settings.scene))
    .map(([dir]) => dir);
}

/**
 * Writes the manifest, and reports whether the bytes changed. The dev-server
 * watcher uses the return value to reload only when there is something new.
 */
export function writeFrameManifest(): boolean {
  const manifest = buildFrameManifest();
  const next = `${JSON.stringify(manifest, null, 2)}\n`;
  if (existsSync(MANIFEST_PATH) && readFileSync(MANIFEST_PATH, 'utf8') === next) return false;
  mkdirSync(FRAMES_DIR, { recursive: true });
  writeFileSync(MANIFEST_PATH, next);
  return true;
}

/* Running the file directly (npm run frames) writes it and says what it found. */
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const changed = writeFrameManifest();
  const manifest = buildFrameManifest();
  const names = Object.keys(manifest.sets);
  console.log(
    changed
      ? `frame manifest: ${names.length} set${names.length === 1 ? '' : 's'} — ${names.map((n) => `${n} ${manifest.sets[n]!.count}f`).join(', ')}`
      : 'frame manifest: already up to date',
  );
  for (const warning of manifest.warnings) console.warn(`  ! ${warning}`);
}
