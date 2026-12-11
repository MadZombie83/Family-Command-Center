/*
 * One source of truth for the owner-supplied fireworks sheet, and for the shot
 * timing, canvas drawing and report block shared by checkpoint3.html and
 * checkpoint4.html.
 *
 * The sheet itself is never drawn. It is provenance only; the runtime draws
 * the six individual transparent crops listed in fireworks_user/manifest.json.
 */

const FIREWORK_ROCKETS = ['rocket_red', 'rocket_blue', 'rocket_purple'];
const FIREWORK_BURSTS = ['burst_pink', 'burst_blue', 'burst_gold'];
const FIREWORK_BURST_NAMES = ['pink', 'blue', 'gold'];

const DIR = 'fireworks_user/';

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/* Fetch each crop once, hash those exact bytes, then hand the decoded image to
   the page. This keeps the report's source hashes tied to what is drawn and
   avoids the old Image + re-fetch double transfer. */
async function loadVerified(BASE, path, load) {
  const response = await fetch(BASE + path);
  if (!response.ok) throw new Error(response.status + ' ' + path);
  const bytes = await response.arrayBuffer();
  let sha = 'unavailable';
  try { sha = hex(await crypto.subtle.digest('SHA-256', bytes)); } catch {}
  const url = URL.createObjectURL(new Blob([bytes]));
  try {
    const img = await load(url);
    return { img, path, sha, bytes: bytes.byteLength };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function burstIndex(k) {
  return ((k % 3) + 3) % 3; // red→pink, blue→blue, purple→gold
}

export async function loadFireworks({ BASE, load }) {
  const manifestPath = DIR + 'manifest.json';
  const manifestResponse = await fetch(BASE + manifestPath);
  if (!manifestResponse.ok) throw new Error(manifestResponse.status + ' ' + manifestPath);
  const manifestBytes = await manifestResponse.arrayBuffer();
  let manifestSha = 'unavailable';
  try { manifestSha = hex(await crypto.subtle.digest('SHA-256', manifestBytes)); } catch {}
  const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
  const fileFor = new Map(manifest.sprites.map((s) => [s.name, s.file]));
  const paths = (names) => names.map((name) => {
    const file = fileFor.get(name);
    if (!file) throw new Error('fireworks manifest missing ' + name);
    return DIR + file;
  });
  const rocketPaths = paths(FIREWORK_ROCKETS);
  const burstPaths = paths(FIREWORK_BURSTS);
  const [rocketRecords, burstRecords] = await Promise.all([
    Promise.all(rocketPaths.map((p) => loadVerified(BASE, p, load))),
    Promise.all(burstPaths.map((p) => loadVerified(BASE, p, load))),
  ]);
  const records = [...rocketRecords, ...burstRecords];
  return {
    manifest,
    manifestPath,
    manifestSha,
    rockets: rocketRecords.map((r) => r.img),
    bursts: burstRecords.map((r) => r.img),
    sources: [
      { path: manifestPath, sha: manifestSha, bytes: manifestBytes.byteLength },
      ...records.map(({ path, sha, bytes }) => ({ path, sha, bytes })),
    ],
  };
}

/* Centre a sprite on (cx, cy). width is the rendered width; height follows the
   source aspect. Both pages use this so a scaled burst cannot drift off its
   launch point. */
function drawCentered(ctx, img, cx, cy, width, alpha = 1) {
  const w = Math.max(1, width);
  const h = w * (img.naturalHeight / img.naturalWidth);
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
  ctx.restore();
}

/* ------------------------------ shared engine ---------------------------- */
/*
 * The two previews deliberately ran at different speeds, so the engine is
 * shared but the timings stay page-specific: checkpoint 3 launches every 1.9 s
 * with a longer, dimmer bloom; checkpoint 4 every 1.7 s with a quicker,
 * full-strength bloom. width is a fraction of the 150 px burst; maxAge may
 * outlast the fade so each page keeps the live-shot list it had before.
 */
export const FIREWORK_PRESETS = {
  checkpoint3: {
    slot: 1.9,
    jitter: 0.9,
    maxAge: 3.4,
    bloom: { duration: 0.75, width: [0.4, 1.15], alpha: [0.95, 0.5], label: 'burst' },
    fade: { duration: 1.4, width: [1.15, 1.25], alpha: [0.42, 0], label: 'fade' },
  },
  checkpoint4: {
    slot: 1.7,
    jitter: 0.8,
    maxAge: 3.2,
    bloom: { duration: 0.25, width: [0.55, 1], alpha: [0.95, 0.95], label: 'bloom' },
    fade: { duration: 1, width: [1, 1.15], alpha: [0.55, 0], label: 'fade' },
  },
};

const TAU = Math.PI * 2;
const RISE_SECONDS = 1.25;
const LAUNCH_BASE_PX = 54;
const ROCKET_HEIGHT_PX = 96;
const BURST_WIDTH_PX = 150;
const TRAIL_DOTS = 9;
const TRAIL_STEP = 0.035;
const ASCENT_POWER = 2.2;

const hash01 = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const lerp = (a, b, p) => a + (b - a) * p;
const ascentY = (apex, p, H) => (H - LAUNCH_BASE_PX) + (apex - (H - LAUNCH_BASE_PX)) * (1 - Math.pow(1 - p, ASCENT_POWER));

/* One shot every timing.slot seconds, jittered; each shot is a deterministic
   function of its index so any time can be drawn without stored particles. */
function fireworkShot(k, W, H, timing) {
  return {
    k,
    launch: k * timing.slot + hash01(k * 3.7) * timing.jitter,
    x: W * (0.16 + hash01(k * 5.1) * 0.68),
    apex: H * (0.24 + hash01(k * 7.3) * 0.14),
    rocket: burstIndex(k),
    burst: burstIndex(k),          // red→pink, blue→blue, purple→gold
  };
}

/* Draw one canvas at time t and return the live-shot list, so the caller only
   supplies the canvas, the six sprites and its timing preset. */
export function createFireworks({ canvas, rockets, bursts, timing }) {
  const ctx = canvas.getContext('2d');
  let state = [];

  function drawShot(shot, t, H) {
    const age = t - shot.launch;
    if (age < 0 || age > timing.maxAge) return null;
    if (age < RISE_SECONDS) {
      const p = age / RISE_SECONDS;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 1; i <= TRAIL_DOTS; i++) {
        const tp = Math.max(0, p - i * TRAIL_STEP);
        ctx.fillStyle = 'rgba(255,214,150,' + (0.30 * (1 - i / 10)).toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(shot.x, ascentY(shot.apex, tp, H), 2.4 - i * 0.18, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
      const rocket = rockets[shot.rocket];
      drawCentered(ctx, rocket, shot.x + Math.sin(p * 7 + shot.k) * 2.5, ascentY(shot.apex, p, H),
        rocket.naturalWidth * (ROCKET_HEIGHT_PX / rocket.naturalHeight));
      return { k: shot.k, phase: 'rise', age: +age.toFixed(2), burst: FIREWORK_BURST_NAMES[shot.burst] };
    }
    const bloomEnd = RISE_SECONDS + timing.bloom.duration;
    const phase = age < bloomEnd ? timing.bloom : timing.fade;
    const p = age < bloomEnd
      ? (age - RISE_SECONDS) / timing.bloom.duration
      : (age - bloomEnd) / timing.fade.duration;
    drawCentered(ctx, bursts[shot.burst], shot.x, shot.apex,
      lerp(phase.width[0], phase.width[1], p) * BURST_WIDTH_PX,
      lerp(phase.alpha[0], phase.alpha[1], p));
    return { k: shot.k, phase: phase.label, age: +age.toFixed(2), burst: FIREWORK_BURST_NAMES[shot.burst] };
  }

  function frame(t) {
    const W = canvas.width, H = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const kNow = Math.floor(t / timing.slot);
    const live = [];
    for (let k = kNow - 2; k <= kNow + 1; k++) {
      const entry = drawShot(fireworkShot(k, W, H, timing), t, H);
      if (entry) live.push(entry);
    }
    state = live;
    return live;
  }

  return { frame, get state() { return state; } };
}

/* The report block both pages print: manifest facts plus the page's slot.
   bursts is the name list; burstCount is derived from it, so the two cannot
   drift apart. */
export function fireworksReport({ manifest, rockets, sources }, timing) {
  const bursts = FIREWORK_BURST_NAMES.slice();
  return {
    rockets: rockets.length,
    bursts,
    burstCount: bursts.length,
    crops: manifest.sprites.length,
    sheet: manifest.source,
    sheetPx: manifest.sheet_px,
    sheetSha: manifest.source_sha256,
    slotSeconds: timing.slot,
    sources,
  };
}
