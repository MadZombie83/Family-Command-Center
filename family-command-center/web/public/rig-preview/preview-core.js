/*
 * Shared plumbing for the v4 rigging preview pages.
 *
 * Holds the parts that were duplicated verbatim between index.html
 * (checkpoint 1) and checkpoint2.html: asset loading, SHA256 readouts, the
 * single clock + loop, the single report element writer, and the error
 * reporting that prints a failure on the page instead of a blank canvas.
 *
 * Page-specific rig loading, drawing and report wording stay in each page.
 */

export const BASE = './';

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export const load = (src) => new Promise((res, rej) => {
  const img = new Image();
  img.onload = () => res(img);
  img.onerror = () => rej(new Error('missing ' + src));
  img.src = src;
});

export const loadJson = (src) => fetch(src).then((r) => {
  if (!r.ok) throw new Error(r.status + ' ' + src);
  return r.json();
});

export async function sha256(src) {
  try { const r = await fetch(src); return hex(await crypto.subtle.digest('SHA-256', await r.arrayBuffer())); }
  catch { return 'unavailable'; }
}

export function setHash(id, src) {
  sha256(BASE + src).then((h) => { document.getElementById(id).textContent = 'sha256 ' + h; });
}

export function addMap(container, src, caption) {
  const fig = document.createElement('figure');
  fig.innerHTML = '<img src="' + BASE + src + '" alt="' + caption + '"><figcaption>' + caption + '</figcaption>';
  document.getElementById(container).appendChild(fig);
}


/* --------------------------- source-exact mesh warp ---------------------- */
export const clamp01 = (v) => Math.max(0, Math.min(1, v));

export function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function cropOf(img, x0, y0, w, h) {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w); c.height = Math.ceil(h);
  c.getContext('2d').drawImage(img, x0, y0, w, h, 0, 0, w, h);
  return c;
}

function affineFromTriangles(p0, p1, p2, q0, q1, q2) {
  const [x0, y0] = p0, [x1, y1] = p1, [x2, y2] = p2;
  const [u0, v0] = q0, [u1, v1] = q1, [u2, v2] = q2;
  const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  if (Math.abs(det) < 1e-9) return null;
  const a = ((u1 - u0) * (y2 - y0) - (u2 - u0) * (y1 - y0)) / det;
  const c = ((u2 - u0) * (x1 - x0) - (u1 - u0) * (x2 - x0)) / det;
  const b = ((v1 - v0) * (y2 - y0) - (v2 - v0) * (y1 - y0)) / det;
  const d = ((v2 - v0) * (x1 - x0) - (v1 - v0) * (x2 - x0)) / det;
  return [a, b, c, d, u0 - a * x0 - c * y0, v0 - b * x0 - d * y0];
}

/* Clip overlap between neighbouring cells. A fixed 0.5 px miter offset keeps
   every cell edge covered by both triangles: scaling a clip about its centroid
   instead leaves ~8% alpha gaps on long cells, which shows up as a faint grid
   of seams over the flat fills. The clamp stops sharp vertices growing spikes;
   the overlap only double-composites antialiased silhouette pixels. */
const CLIP_GROW_PX = 0.5;

function expandedClip(d0, d1, d2) {
  const P = [d0, d1, d2];
  const cx = (d0[0] + d1[0] + d2[0]) / 3, cy = (d0[1] + d1[1] + d2[1]) / 3;
  const outward = [];
  for (let i = 0; i < 3; i++) {
    const a = P[i], b = P[(i + 1) % 3];
    let nx = b[1] - a[1], ny = -(b[0] - a[0]);
    const len = Math.hypot(nx, ny) || 1;
    nx /= len; ny /= len;
    if (nx * ((a[0] + b[0]) / 2 - cx) + ny * ((a[1] + b[1]) / 2 - cy) < 0) { nx = -nx; ny = -ny; }
    outward.push([nx, ny]);
  }
  return P.map((p, i) => {
    const n1 = outward[(i + 2) % 3], n2 = outward[i];
    const bx = n1[0] + n2[0], by = n1[1] + n2[1];
    const bl = Math.hypot(bx, by);
    if (bl < 1e-6) return [p[0], p[1]];
    const dx = bx / bl, dy = by / bl;
    const miter = Math.min(3, 1 / Math.max(0.4, dx * n2[0] + dy * n2[1]));
    return [p[0] + dx * CLIP_GROW_PX * miter, p[1] + dy * CLIP_GROW_PX * miter];
  });
}

function drawTriangle(ctx, img, s0, s1, s2, d0, d1, d2) {
  const m = affineFromTriangles(s0, s1, s2, d0, d1, d2);
  if (!m) return;
  const [e0, e1, e2] = expandedClip(d0, d1, d2);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(e0[0], e0[1]); ctx.lineTo(e1[0], e1[1]); ctx.lineTo(e2[0], e2[1]); ctx.closePath();
  ctx.clip();
  ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

/* crop holds pixels from scene point (ox, oy); disp maps a scene point to a
   destination offset. Displacements must fall to zero at the crop border so
   the warped patch joins the untouched source without a seam. */
export function drawMesh(ctx, crop, ox, oy, cols, rows, disp, showMesh) {
  const cellW = crop.width / cols, cellH = crop.height / rows;
  const P = [];
  for (let gy = 0; gy <= rows; gy++) {
    P[gy] = [];
    for (let gx = 0; gx <= cols; gx++) {
      const lx = gx * cellW, ly = gy * cellH;
      const d = disp(ox + lx, oy + ly);
      P[gy][gx] = [ox + lx + d[0], oy + ly + d[1]];
    }
  }
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const s00 = [gx * cellW, gy * cellH];
      const s10 = [(gx + 1) * cellW, gy * cellH];
      const s01 = [gx * cellW, (gy + 1) * cellH];
      const s11 = [(gx + 1) * cellW, (gy + 1) * cellH];
      drawTriangle(ctx, crop, s00, s10, s01, P[gy][gx], P[gy][gx + 1], P[gy + 1][gx]);
      drawTriangle(ctx, crop, s10, s11, s01, P[gy][gx + 1], P[gy + 1][gx + 1], P[gy + 1][gx]);
    }
  }
  if (showMesh) {
    ctx.save();
    ctx.strokeStyle = 'rgba(88,166,255,0.55)';
    ctx.lineWidth = 0.7;
    for (let gy = 0; gy <= rows; gy++) {
      ctx.beginPath();
      for (let gx = 0; gx <= cols; gx++) {
        const p = P[gy][gx];
        if (gx === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
      }
      ctx.stroke();
    }
    for (let gx = 0; gx <= cols; gx++) {
      ctx.beginPath();
      for (let gy = 0; gy <= rows; gy++) {
        const p = P[gy][gx];
        if (gy === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}

/*
 * One clock, one loop. requestAnimationFrame drives it; a watchdog timer
 * steps the same clock only when rAF has gone quiet, because an occluded tab
 * receives no rAF callbacks at all.
 */
export function createLoop({ stage, clockEl, sceneWord }) {
  const drawFns = [];
  let startedAt = performance.now();
  let lastRaf = 0;
  let clockT = 0;

  function currentTime(now) {
    return stage.paused ? stage.freezeT : ((now - startedAt) / 1000) * stage.speed;
  }

  function drawAt(t) {
    clockT = t;
    for (const fn of drawFns) fn(t);
    clockEl.textContent = 't = ' + t.toFixed(2) + ' s · ' + drawFns.length + ' ' + sceneWord;
  }

  function tick(now) {
    drawAt(currentTime(now));
  }

  function rafLoop(now) {
    lastRaf = performance.now();
    tick(now);
    requestAnimationFrame(rafLoop);
  }

  function start() {
    requestAnimationFrame(rafLoop);
    setInterval(() => { if (performance.now() - lastRaf > 120) tick(performance.now()); }, 40);
  }

  function setPaused(checked) {
    if (checked) { stage.freezeT = clockT; stage.paused = true; }
    else { startedAt = performance.now() - (stage.freezeT * 1000) / stage.speed; stage.paused = false; }
  }

  function setSpeed(speed) {
    const t = clockT;
    stage.speed = speed;
    startedAt = performance.now() - (t * 1000) / speed;
  }

  return {
    add: (fn) => drawFns.push(fn),
    drawAt,
    tick,
    start,
    setPaused,
    setSpeed,
    get t() { return clockT; },
  };
}

/* One report writer: buildLines() returns the lines, this joins and prints. */
export function createReport(el, buildLines) {
  return {
    render() { el.textContent = buildLines().join('\n'); },
  };
}

export function installErrorReport(el) {
  window.addEventListener('error', (e) => { el.textContent = 'ERROR: ' + (e.message || e.error) + '\n' + (e.filename || ''); });
  window.addEventListener('unhandledrejection', (e) => { el.textContent = 'REJECTED: ' + (e.reason && e.reason.stack ? e.reason.stack : e.reason); });
}
