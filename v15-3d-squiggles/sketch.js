// 3D squiggles v15 (print): wireframe tubes that wander toward and away from you, drawn in
// true perspective, so a tube swells as it comes at you and shrinks as it recedes.
// Each tube is a polygon cross-section swept along a wiggly 3D path: long edges plus rings.
// Painter's algorithm (far to near, paper-coloured fill) hides what is behind; untick
// "Hide hidden lines" for see-through wireframe. Epson TM-T20III, 576 dots wide, 8 dots/mm.

const PAPER = [251, 246, 241];
const INK = [17, 17, 17];
const DOTS_W = 576;
const DOTS_PER_MM = 8;
const CUT_MARGIN_MM = 9;       // blank paper left below the last printed row before the cut
const F = 600;                 // focal length in dots: a point at depth F is drawn at 1:1
const SAMPLE_DOTS = 6;         // spacing of samples along a path (in the strip's length direction)
const INK_BELOW = 170;         // canvas luminance (0-255) below which a dot prints black
const STORE_KEY = 'squiggles-v15';

const SLIDERS = [
  { k: 'count',  label: 'Number of lines',      min: 2,   max: 16,  step: 1,    def: 7,   fmt: v => v },
  { k: 'across', label: 'Lines running across', min: 0,   max: 1,   step: 0.05, def: 0,   fmt: v => `${Math.round(v * 100)}%` },
  { k: 'angle',  label: 'Angle (rotates all lines)', min: -90, max: 90, step: 1, def: 0, fmt: v => `${v}°` },
  { k: 'radius', label: 'Tube thickness',       min: 4,   max: 40,  step: 1,    def: 11,  fmt: v => `${v} dots` },
  { k: 'squig',  label: 'Squiggliness',         min: 0.2, max: 3,   step: 0.05, def: 1.4,   fmt: v => `${v.toFixed(2)}x` },
  { k: 'wiggle', label: 'Sideways wiggle',      min: 0,   max: 1.5, step: 0.05, def: 0.6, fmt: v => `${Math.round(v * 100)}%` },
  { k: 'depth',  label: 'Toward / away amount', min: 0,   max: 1,   step: 0.01, def: 0.7, fmt: v => `${Math.round(v * 100)}%` },
  { k: 'phase',  label: 'Depth wave position',  min: 0,   max: 1,   step: 0.005, def: 0,  fmt: v => `${Math.round(v * 100)}%` },
  { k: 'sides',  label: 'Sides (long lines)',   min: 3,   max: 14,  step: 1,    def: 6,   fmt: v => v },
  { k: 'rings',  label: 'Rings along the tube', min: 0,   max: 12,  step: 1,    def: 4,   fmt: v => v === 0 ? 'none' : v },
  { k: 'weight', label: 'Line weight',          min: 0.6, max: 2.2, step: 0.05, def: 1,   fmt: v => `${v.toFixed(2)}x` },
];
const params = { seed: 1, hide: true, animate: false };
for (const s of SLIDERS) params[s.k] = s.def;

let lengthMM = 160;
let busy = false;
let dirty = true;

const $ = id => document.getElementById(id);

// ---- seeded random numbers, so a seed always means the same squiggles ----
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function setup() {
  pixelDensity(1); // 1 canvas pixel = 1 printer dot
  const c = createCanvas(DOTS_W, lengthMM * DOTS_PER_MM);
  c.parent('paper');
  noLoop();
  frameRate(20);
  loadSaved();
  buildControls();

  $('length').addEventListener('change', e => { lengthMM = +e.target.value; resizeCanvas(DOTS_W, lengthMM * DOTS_PER_MM); changed(); });
  $('shuffle').addEventListener('click', shuffleSeed);
  $('surprise').addEventListener('click', surprise);
  $('reset').addEventListener('click', () => { for (const s of SLIDERS) params[s.k] = s.def; params.hide = true; params.animate = false; syncControls(); applyAnimate(); changed(); });
  $('print').addEventListener('click', printDrawing);
  $('save').addEventListener('click', () => saveCanvas('squiggles', 'png'));
  refreshPrinterStatus();
  setInterval(refreshPrinterStatus, 5000);
  applyAnimate();
  changed();
}

function draw() {
  if (params.animate && !busy) { params.phase = (params.phase + 0.004) % 1; $('s_phase').value = params.phase; $('o_phase').textContent = SLIDERS.find(s => s.k === 'phase').fmt(params.phase); dirty = true; }
  if (!dirty) return;
  dirty = false;
  render();
}

let scheduled = false;
function changed() {
  persist(); dirty = true;
  if (scheduled) return;                 // many slider events -> one render per frame
  scheduled = true;
  requestAnimationFrame(() => { scheduled = false; redraw(); });
}
function applyAnimate() { if (params.animate) loop(); else noLoop(); }

// ---- controls ----

function buildControls() {
  const box = $('sliders');
  box.innerHTML = '';
  for (const s of SLIDERS) {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `<label for="s_${s.k}">${s.label}</label><output id="o_${s.k}"></output>
      <input type="range" id="s_${s.k}" min="${s.min}" max="${s.max}" step="${s.step}">`;
    box.appendChild(row);
    row.querySelector('input').addEventListener('input', e => { params[s.k] = +e.target.value; syncControls(); changed(); });
  }
  $('hide').addEventListener('change', e => { params.hide = e.target.checked; changed(); });
  $('animate').addEventListener('change', e => { params.animate = e.target.checked; applyAnimate(); persist(); });
  $('seed').addEventListener('change', e => { params.seed = max(1, floor(+e.target.value || 1)); syncControls(); changed(); });
  syncControls();
}

function syncControls() {
  for (const s of SLIDERS) { $('s_' + s.k).value = params[s.k]; $('o_' + s.k).textContent = s.fmt(params[s.k]); }
  $('hide').checked = params.hide;
  $('animate').checked = params.animate;
  $('seed').value = params.seed;
}

function shuffleSeed() { params.seed = floor(random(1, 100000)); syncControls(); changed(); }

function surprise() {
  for (const s of SLIDERS) {
    if (s.k === 'phase' || s.k === 'weight') continue;
    const v = random(s.min, s.max);
    params[s.k] = s.step >= 1 ? round(v) : round(v / s.step) * s.step;
  }
  params.seed = floor(random(1, 100000));
  syncControls();
  changed();
}

function persist() { try { localStorage.setItem(STORE_KEY, JSON.stringify({ params: { ...params, animate: false }, lengthMM })); } catch (e) { /* private mode: fine */ } }
function loadSaved() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (!s) return;
    for (const k of Object.keys(params)) if (s.params && s.params[k] !== undefined) params[k] = s.params[k];
    if ([80, 160, 240].includes(s.lengthMM)) { lengthMM = s.lengthMM; $('length').value = lengthMM; resizeCanvas(DOTS_W, lengthMM * DOTS_PER_MM); }
  } catch (e) { /* ignore a bad saved value */ }
}

// ---- the 3D tubes ----

// 3D vector helpers (arrays of 3)
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// Which lines to draw. Lines sit in lanes spaced like "count" lines per strip width (or
// length, for the across ones). Because the whole picture can be rolled by an angle, lanes
// are laid out beyond the strip's edges too, so the rotated corners are still filled.
// Each lane has a fixed identity (its offset from the centre), so changing the angle or the
// count nudges the picture instead of re-rolling it.
function lineSpecs(p, W, H) {
  const th = p.angle * Math.PI / 180, c = Math.abs(Math.cos(th)), s = Math.abs(Math.sin(th));
  const nAcross = Math.round(p.count * p.across), nDown = p.count - nAcross;
  const specs = [];
  const add = (across, n) => {
    if (n < 1) return;
    const cross = across ? H : W;                              // strip size perpendicular to these lines
    const sp = cross / n;
    const need = across ? H * c + W * s : W * c + H * s;       // perpendicular room the rotated strip needs
    const K = Math.ceil(need / (2 * sp)) + 1;
    for (let idx = -K; idx < K; idx++) specs.push({ across, idx, sp });
  };
  add(false, nDown);
  add(true, nAcross);
  return specs;
}

// One wiggly 3D path per line. "Down" lines run along the strip's length (y), "across" lines
// along its width (x); either way the path wanders sideways and in depth z. Seed-fixed
// random values only get reinterpreted by the sliders. Finally everything is rolled by the
// angle around the centre of the strip, like turning the camera.
function makePath(spec, p, W, H) {
  const rnd = mulberry32(p.seed * 7919 + (spec.idx + 500) * 104729 + (spec.across ? 1299709 : 0));
  const r = () => rnd();
  const cx = W / 2, cy = H / 2, L = Math.max(W, H);
  const span = spec.across ? W : H;              // length of the strip along this line's direction
  const lane = (spec.idx + 0.5 + (r() - 0.5) * 0.6) * spec.sp;
  const ph = [r() * TAU, r() * TAU, r() * TAU, r() * TAU];
  const f1 = (1.1 + r() * 1.3) * p.squig, f2 = (2.8 + r() * 2.4) * p.squig, fz = (1.2 + r() * 1.6) * p.squig;
  const ampSide = p.wiggle * (spec.across ? Math.min(spec.sp, W * 0.35) : spec.sp) * (0.7 + 0.9 * r());
  const zNear = F * (1 - 0.72 * p.depth), zFar = F * (1 + 0.9 * p.depth);
  const a0 = -1.5 * L, a1 = 1.5 * L;             // run well past both ends so no tube end is visible
  const N = Math.ceil((a1 - a0) / SAMPLE_DOTS);
  const th = p.angle * Math.PI / 180, ct = Math.cos(th), st = Math.sin(th);
  const pts = [];
  for (let k = 0; k <= N; k++) {
    const along = a0 + (k / N) * (a1 - a0);
    const t = (along - a0) / span;               // cycles are counted per strip length, as before
    const side = lane + ampSide * (0.7 * Math.sin(TAU * f1 * t + ph[0]) + 0.3 * Math.sin(TAU * f2 * t + ph[1]));
    const near = 0.5 + 0.5 * Math.sin(TAU * (fz * t + p.phase) + ph[2]);   // 0 far .. 1 near
    const xr = spec.across ? along : side, yr = spec.across ? side : along;
    pts.push([cx + xr * ct - yr * st, cy + xr * st + yr * ct, zFar + (zNear - zFar) * near]);
  }
  return pts;
}

// sweep a polygon of `m` sides along the path. Frames are computed along the whole path (so
// the cross-section never twists differently depending on what is on screen), but vertices
// are only built for rings near the canvas. Returns screen vertices, depths, which rings
// were built (`seen`) and the depth of each ring's centre (`cz`, used to drop far-side faces).
function sweep(pts, m, radius, cx, cy, W, H) {
  const n = pts.length, pad = 30;
  const sx = new Float32Array(n * m), sy = new Float32Array(n * m), sz = new Float32Array(n * m);
  const seen = new Uint8Array(n), cz = new Float32Array(n);
  const cs = new Float32Array(m), sn = new Float32Array(m);
  for (let j = 0; j < m; j++) { cs[j] = Math.cos((TAU * j) / m) * radius; sn[j] = Math.sin((TAU * j) / m) * radius; }
  let T = norm3(sub3(pts[1], pts[0]));
  let ref = Math.abs(T[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  let N = norm3(cross3(T, cross3(ref, T)));
  for (let k = 0; k < n; k++) {
    const a = pts[Math.max(0, k - 1)], b = pts[Math.min(n - 1, k + 1)];
    const Tn = norm3(sub3(b, a));
    // parallel transport: keep the cross-section from twisting
    const d = dot3(N, Tn);
    N = norm3([N[0] - Tn[0] * d, N[1] - Tn[1] * d, N[2] - Tn[2] * d]);
    const P = pts[k];
    cz[k] = P[2];
    const sc0 = F / Math.max(P[2], 40), rs = radius * sc0 * 1.5 + pad;
    const px = cx + (P[0] - cx) * sc0, py = cy + (P[1] - cy) * sc0;
    if (px < -rs || px > W + rs || py < -rs || py > H + rs) continue;      // nowhere near the canvas
    seen[k] = 1;
    const B = cross3(Tn, N);
    for (let j = 0; j < m; j++) {
      const x = P[0] + N[0] * cs[j] + B[0] * sn[j], y = P[1] + N[1] * cs[j] + B[1] * sn[j], z = P[2] + N[2] * cs[j] + B[2] * sn[j];
      const sc = F / Math.max(z, 40);
      sx[k * m + j] = cx + (x - cx) * sc;
      sy[k * m + j] = cy + (y - cy) * sc;
      sz[k * m + j] = z;
    }
  }
  return { sx, sy, sz, seen, cz, n, m };
}

// depth of quad (k, j) of a tube, and whether it faces away (is on the far half of the tube)
function quadZ(t, k, j) {
  const m = t.m, j2 = (j + 1) % m;
  return (t.sz[k * m + j] + t.sz[k * m + j2] + t.sz[(k + 1) * m + j2] + t.sz[(k + 1) * m + j]) / 4;
}
const facesAway = (t, k, j) => quadZ(t, k, j) > (t.cz[k] + t.cz[k + 1]) / 2;

function render() {
  const p = params, W = width, H = height, cx = W / 2, cy = H / 2, ctx = drawingContext;
  const m = p.sides;
  const every = p.rings === 0 ? 0 : Math.max(1, Math.round(64 / p.rings));
  const css = a => `rgb(${a[0]},${a[1]},${a[2]})`;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = css(PAPER);
  ctx.fillRect(0, 0, W, H);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = css(INK);

  // gather the quads that can matter
  const tubes = [];
  for (const spec of lineSpecs(p, W, H)) tubes.push(sweep(makePath(spec, p, W, H), m, p.radius, cx, cy, W, H));
  const quads = []; // [tube index, k, j]
  const keys = [];
  tubes.forEach((t, ti) => {
    for (let k = 0; k < t.n - 1; k++) {
      if (!t.seen[k] || !t.seen[k + 1]) continue;
      const ringZ = (t.cz[k] + t.cz[k + 1]) / 2;
      for (let j = 0; j < m; j++) {
        const j2 = (j + 1) % m, a = k * m + j, b = k * m + j2, c = (k + 1) * m + j2, d = (k + 1) * m + j;
        const z = (t.sz[a] + t.sz[b] + t.sz[c] + t.sz[d]) / 4;
        // with hidden lines removed, faces on the far half of a tube are covered by the near
        // half, so don't draw them at all (their silhouette edge is drawn by the kept neighbour)
        if (p.hide && z > ringZ) continue;
        quads.push([ti, k, j]);
        keys.push(z);
      }
    }
  });
  const order = quads.map((_, i) => i);
  if (p.hide) order.sort((a, b) => keys[b] - keys[a]);   // far first, so nearer quads paint over them

  const drawnRadius = z => p.radius * F / Math.max(z, 40);
  const lineW = z => p.weight * Math.min(5, Math.max(1.6, 0.3 * drawnRadius(z)));   // thin far, heavy near
  for (const qi of order) {
    const [ti, k, j] = quads[qi], t = tubes[ti];
    const j2 = (j + 1) % m, a = k * m + j, b = k * m + j2, c = (k + 1) * m + j2, d = (k + 1) * m + j;
    if (p.hide) {
      ctx.beginPath();
      ctx.moveTo(t.sx[a], t.sy[a]); ctx.lineTo(t.sx[b], t.sy[b]); ctx.lineTo(t.sx[c], t.sy[c]); ctx.lineTo(t.sx[d], t.sy[d]);
      ctx.closePath();
      ctx.fillStyle = css(PAPER);
      ctx.fill();
    }
    ctx.lineWidth = lineW(keys[qi]);
    ctx.beginPath();
    const lod = drawnRadius(keys[qi]) < 7 ? 2 : 1;               // small tubes: skip every other long edge
    if (j % lod === 0) { ctx.moveTo(t.sx[a], t.sy[a]); ctx.lineTo(t.sx[d], t.sy[d]); }   // long edge
    // the right-hand edge belongs to the next face; if that face was skipped as far-side, this edge
    // is the tube's silhouette, so it must be drawn here
    if (p.hide && j2 % lod === 0 && facesAway(t, k, j2)) { ctx.moveTo(t.sx[b], t.sy[b]); ctx.lineTo(t.sx[c], t.sy[c]); }
    if (every && k % every === 0) { ctx.moveTo(t.sx[a], t.sy[a]); ctx.lineTo(t.sx[b], t.sy[b]); } // ring edge
    ctx.stroke();
  }
  showInk();
}

function showInk() {
  const d = drawingContext.getImageData(0, 0, width, height).data;
  let on = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] < INK_BELOW) on++;
  $('ink').textContent = `Ink coverage ${Math.round(100 * on / (d.length / 4))}%`;
}

// ---- printing ----

function setStatus(text, kind = '') {
  const s = $('status');
  s.textContent = text;
  s.dataset.kind = kind;
}

async function refreshPrinterStatus() {
  const chip = $('printer');
  try {
    const st = await (await fetch('/api/printer')).json();
    chip.textContent = st.found ? (st.writable ? 'Printer ready' : 'Printer: no permission') : 'Printer not found';
    chip.title = st.message;
    chip.dataset.kind = st.found && st.writable ? 'ok' : 'warn';
  } catch (e) {
    chip.textContent = 'Print server offline';
    chip.title = 'Run server.py (see README)';
    chip.dataset.kind = 'warn';
  }
}

// the drawing is always complete, so printing needn't wait
function finishNow() { if (dirty) { dirty = false; render(); } }

// canvas -> 1 bit per dot: 8 dots per byte, leftmost dot in the high bit
function packRaster() {
  const w = width, h = height, bpr = w / 8;
  const px = drawingContext.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(bpr * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (px[(y * w + x) * 4] < INK_BELOW) out[y * bpr + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return out;
}

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function printDrawing() {
  if (busy) return;
  busy = true;
  $('print').disabled = true;
  try {
    setStatus('Finishing drawing…');
    await new Promise(r => setTimeout(r, 30)); // let the status paint
    finishNow();
    setStatus('Sending to printer…');
    const res = await fetch('/api/print', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ width, height, data: toBase64(packRaster()), cutMarginMm: CUT_MARGIN_MM }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    setStatus('Printed.', 'ok');
    setTimeout(() => { if ($('status').dataset.kind === 'ok') setStatus(''); }, 3000);
  } catch (e) {
    setStatus(`Not printed: ${e.message}`, 'error');
  } finally {
    busy = false;
    $('print').disabled = false;
    refreshPrinterStatus();
  }
}

function keyPressed() {
  if (key === 'r' && !busy && document.activeElement.tagName !== 'INPUT') shuffleSeed();
}
