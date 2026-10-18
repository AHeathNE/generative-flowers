// 3D tubes, evenly spread v19 (print; v18 plus wall steering): wireframe tubes in true perspective that wander toward and
// away from you, but never leave a border. Tubes are grown as worms inside the perspective
// frustum that projects exactly into the framed area, steering away from the frustum walls and
// from each other, so they end in rounded tips inside the frame. Painter's algorithm (far to near,
// paper-coloured fill) hides what is behind. Epson TM-T20III, 576 dots wide, 8 dots/mm.

const PAPER = [251, 246, 241];
const INK = [17, 17, 17];
const DOTS_W = 576;
const DOTS_PER_MM = 8;
const CUT_MARGIN_MM = 9;       // blank paper left below the last printed row before the cut
const F = 600;                 // focal length in dots: a point at depth F is drawn at 1:1
const INK_BELOW = 170;         // canvas luminance (0-255) below which a dot prints black
const STORE_KEY = 'tubes-even-v19';
const FRAME_GAP = 6;           // clear dots between the frame and the nearest tube edge

const SLIDERS = [
  { k: 'count',  label: 'Tube density (tubes per 160 mm)', min: 3, max: 140, step: 1,    def: 60,  fmt: v => `${v} (${tubeCount(v, lengthMM * DOTS_PER_MM)} on this strip)` },
  { k: 'radius', label: 'Tube thickness',             min: 4,   max: 30,   step: 1,    def: 11,  fmt: v => `${v} (at middle depth)` },
  { k: 'length', label: 'Tube length (longest)',      min: 80,  max: 1400, step: 20,   def: 600, fmt: v => v },
  { k: 'gap',    label: 'Space between tubes',        min: 0,   max: 40,   step: 1,    def: 4,   fmt: v => v },
  { k: 'wall',   label: 'Keep tubes off the walls',   min: 0,   max: 1,    step: 0.05, def: 0,   fmt: v => v === 0 ? 'off' : `${Math.round(v * 100)}%` },
  { k: 'squig',  label: 'Squiggliness',               min: 0.2, max: 3,    step: 0.05, def: 1.3, fmt: v => `${v.toFixed(2)}x` },
  { k: 'depth',  label: 'Toward / away amount',       min: 0.1, max: 1,    step: 0.01, def: 0.7, fmt: v => `${Math.round(v * 100)}%` },
  { k: 'sides',  label: 'Sides (long lines)',         min: 3,   max: 14,   step: 1,    def: 6,   fmt: v => v },
  { k: 'rings',  label: 'Rings along the tube',       min: 0,   max: 12,   step: 1,    def: 4,   fmt: v => v === 0 ? 'none' : v },
  { k: 'weight', label: 'Line weight',                min: 0.6, max: 2.2,  step: 0.05, def: 1,   fmt: v => `${v.toFixed(2)}x` },
  { k: 'margin', label: 'Border margin',              min: 0,   max: 80,   step: 1,    def: 24,  fmt: v => v === 0 ? 'none' : `${v} dots (${(v / 8).toFixed(1)} mm)` },
];
const params = { seed: 1, hide: true, border: true };
for (const s of SLIDERS) params[s.k] = s.def;

let lengthMM = 160;
let busy = false;
let dirty = true;
let scheduled = false;

const $ = id => document.getElementById(id);

// ---- seeded random numbers, so a seed always means the same picture ----
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The slider is a density: tubes per 160 mm (1280 dots) of strip. The real count scales with length,
// so the same setting looks equally full on an 80, 160 or 240 mm strip.
function tubeCount(density, h) { return Math.max(1, Math.round((density * h) / (160 * DOTS_PER_MM))); }

function setup() {
  pixelDensity(1); // 1 canvas pixel = 1 printer dot
  const c = createCanvas(DOTS_W, lengthMM * DOTS_PER_MM);
  c.parent('paper');
  noLoop();
  loadSaved();
  buildControls();

  $('length').addEventListener('change', e => { lengthMM = +e.target.value; resizeCanvas(DOTS_W, lengthMM * DOTS_PER_MM); syncControls(); changed(); });
  $('shuffle').addEventListener('click', shuffleSeed);
  $('surprise').addEventListener('click', surprise);
  $('reset').addEventListener('click', () => { for (const s of SLIDERS) params[s.k] = s.def; params.hide = true; params.border = true; syncControls(); changed(); });
  $('print').addEventListener('click', printDrawing);
  $('save').addEventListener('click', () => saveCanvas('tubes-even', 'png'));
  refreshPrinterStatus();
  setInterval(refreshPrinterStatus, 5000);
  changed();
}

function draw() {
  if (!dirty) return;
  dirty = false;
  render();
}

function changed() {
  persist(); dirty = true;
  if (scheduled) return;                 // many slider events -> one render per frame
  scheduled = true;
  requestAnimationFrame(() => { scheduled = false; redraw(); });
}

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
  $('border').addEventListener('change', e => { params.border = e.target.checked; changed(); });
  $('seed').addEventListener('change', e => { params.seed = max(1, floor(+e.target.value || 1)); syncControls(); changed(); });
  syncControls();
}

function syncControls() {
  for (const s of SLIDERS) { $('s_' + s.k).value = params[s.k]; $('o_' + s.k).textContent = s.fmt(params[s.k]); }
  $('hide').checked = params.hide;
  $('border').checked = params.border;
  $('seed').value = params.seed;
}

function shuffleSeed() { params.seed = floor(random(1, 100000)); syncControls(); changed(); }

function surprise() {
  for (const s of SLIDERS) {
    if (s.k === 'margin' || s.k === 'weight') continue;
    const v = random(s.min, s.max);
    params[s.k] = s.step >= 1 ? round(v) : round(v / s.step) * s.step;
  }
  params.seed = floor(random(1, 100000));
  syncControls();
  changed();
}

function persist() { try { localStorage.setItem(STORE_KEY, JSON.stringify({ params, lengthMM })); } catch (e) { /* private mode: fine */ } }
function loadSaved() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (!s) return;
    for (const k of Object.keys(params)) if (s.params && s.params[k] !== undefined) params[k] = s.params[k];
    if ([80, 160, 240].includes(s.lengthMM)) { lengthMM = s.lengthMM; $('length').value = lengthMM; resizeCanvas(DOTS_W, lengthMM * DOTS_PER_MM); }
  } catch (e) { /* ignore a bad saved value */ }
}

// ---- growing the tubes in 3D ----

// The camera sits at the origin looking along +z. A point (x, y, z) lands on screen at
// (cx + (x - cx) * F / z, cy + (y - cy) * F / z). The frame's inner edge, seen at depth z, is a
// rectangle of half-size ((W / 2 - lead) * z / F, (H / 2 - lead) * z / F): the frustum. A tube whose
// centre stays inside that rectangle (less its own radius) is drawn entirely inside the frame at
// every depth, so tubes cannot break the border.
function growTubes(p, W, H) {
  noiseSeed(p.seed);
  noiseDetail(2, 0.5);
  const rnd = mulberry32(p.seed * 131 + 17);
  const cx = W / 2, cy = H / 2;
  const R = p.radius, dtest = 2 * R + p.gap;                      // centrelines must stay this far apart
  const h = Math.min(8, Math.max(3, R * 0.5));                    // spacing of samples along a tube
  const zNear = F * (1 - 0.55 * p.depth), zFar = F * (1 + p.depth);
  const lead = p.margin + FRAME_GAP + 1 + 2.5 * p.weight;        // room for the widest (near) line, which is 5 dots x weight
  // The tube's nearest edge is R closer to the camera than its centre, so it projects larger. Measure
  // the walls at that nearer depth (z - R) so even the biggest-looking part of the tube stays inside.
  const halfW = z => ((W / 2 - lead) * (z - R)) / F - R * 1.05;
  const halfH = z => ((H / 2 - lead) * (z - R)) / F - R * 1.05;
  const valid = (x, y, z) => z >= zNear && z <= zFar && Math.abs(x - cx) <= halfW(z) && Math.abs(y - cy) <= halfH(z);

  // spatial hash of every sample on every tube, to find neighbours quickly
  const cell = dtest, grid = new Map(), pts = [], dead = new Set();
  const key = (ix, iy, iz) => (ix + 512) + 1024 * ((iy + 512) + 1024 * (iz + 512));
  const add = (x, y, z, line, t) => {
    const k = key(Math.floor(x / cell), Math.floor(y / cell), Math.floor(z / cell));
    let l = grid.get(k); if (!l) grid.set(k, l = []);
    l.push(pts.length); pts.push([x, y, z, line, t]);
  };
  const skip = Math.ceil(dtest / h) + 2;                          // ignore a tube's own most recent samples
  const tooClose = (x, y, z, line, t) => {
    const ix = Math.floor(x / cell), iy = Math.floor(y / cell), iz = Math.floor(z / cell), d2 = dtest * dtest;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const l = grid.get(key(ix + a, iy + b, iz + c));
      if (!l) continue;
      for (const i of l) {
        const q = pts[i];
        if (dead.has(q[3])) continue;
        if (q[3] === line && Math.abs(q[4] - t) < skip) continue;
        const dx = q[0] - x, dy = q[1] - y, dz = q[2] - z;
        if (dx * dx + dy * dy + dz * dz < d2) return true;
      }
    }
    return false;
  };

  const unit = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const randDir = () => { const th = rnd() * TAU, c = 2 * rnd() - 1, s = Math.sqrt(1 - c * c); return [s * Math.cos(th), s * Math.sin(th), c]; };
  // Soft walls. Within `pd` of a wall (the frame's sides, top and bottom as seen at this depth, or the
  // near/far depth limits) a tube is pushed gently back toward the middle, harder the closer it gets. The
  // old behaviour only noticed a wall once it was hit and then nudged the tube at random, which let tubes
  // slide along the wall and pile up there.
  const pd = Math.max(5 * R, 36);
  const soft = m => { const t = Math.max(0, 1 - m / pd); return t * t; };
  const push = (x, y, z) => [
    -Math.sign(x - cx) * soft(halfW(z) - Math.abs(x - cx)),
    -Math.sign(y - cy) * soft(halfH(z) - Math.abs(y - cy)),
    soft(z - zNear) - soft(zFar - z),
  ];
  const sf = 0.004 * p.squig, bend = 0.18 * p.squig;
  // p5's noise() averages about 0.38, not 0.5, so steering by (noise - 0.5) added a constant push toward
  // -x, -y and -z: every tube drifted left, up and toward the camera. Measure this seed's real average
  // for each of the three channels on a lattice over the scene, and steer by the difference from it.
  const nz = (x, y, z, c) => noise(x * sf + (c === 1 ? 37 : 0), y * sf + (c === 2 ? 91 : 0), z * sf);
  const mu = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    let sum = 0, cnt = 0;
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) for (let k = 0; k < 8; k++, cnt++)
      sum += nz(((i + 0.5) / 8) * W, ((j + 0.5) / 8) * H, zNear + ((k + 0.5) / 8) * (zFar - zNear), c);
    mu[c] = sum / cnt;
  }                // noise scale and how hard a tube may turn per step

  // grow one end of a tube; stops at a wall, another tube, or when it has used its length
  const grow = (x, y, z, d, line, sign, budget) => {
    const out = [];
    for (let n = 1, len = 0; len < budget; n++) {
      const v = [nz(x, y, z, 0) - mu[0], nz(x, y, z, 1) - mu[1], nz(x, y, z, 2) - mu[2]];
      let next = null;
      const w = push(x, y, z), wk = p.wall * 1.1;                      // inward push, scaled by the slider
      for (let tries = 0; tries < 14 && !next; tries++) {
        // first try the smooth noise-driven turn (plus the soft-wall push), then increasingly strong random
        // nudges (still leaning inward) to steer around trouble
        const k = tries === 0 ? 3.2 * bend : 0.25 * tries;
        const nd = tries === 0 ? unit([d[0] + k * v[0] + wk * w[0], d[1] + k * v[1] + wk * w[1], d[2] + k * v[2] + wk * w[2]])
                               : unit([d[0] + k * (rnd() - 0.5) * 2 + 0.5 * wk * w[0], d[1] + k * (rnd() - 0.5) * 2 + 0.5 * wk * w[1], d[2] + k * (rnd() - 0.5) * 2 + 0.5 * wk * w[2]]);
        const nx = x + nd[0] * h, ny = y + nd[1] * h, nz = z + nd[2] * h;
        if (valid(nx, ny, nz) && !tooClose(nx, ny, nz, line, sign * n)) next = [nx, ny, nz, nd];
      }
      if (!next) break;
      [x, y, z] = next; d = next[3];
      add(x, y, z, line, sign * n);
      out.push([x, y, z]);
      len += h;
    }
    return out;
  };

  // Start points follow a Halton sequence (with a random shift per seed) instead of independent random
  // numbers: successive points fill the screen and the depth range evenly, so there are no accidental
  // clumps or blank patches the way pure random placement leaves.
  const halton = (i, b) => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / b)) { f /= b; r += f * (i % b); } return r; };
  const shift = [rnd(), rnd(), rnd()];
  const hv = (i, b, c) => (halton(i, b) + shift[c]) % 1;
  const tubes = [];
  const target = tubeCount(p.count, H);
  const maxTries = target * 40, minLen = Math.max(5 * R, 40);
  for (let attempt = 0; attempt < maxTries && tubes.length < target; attempt++) {
    const z = zNear + hv(attempt + 1, 5, 2) * (zFar - zNear);       // start points spread evenly over the screen and depth
    const sx = lead + hv(attempt + 1, 2, 0) * (W - 2 * lead), sy = lead + hv(attempt + 1, 3, 1) * (H - 2 * lead);
    const x = cx + ((sx - cx) * z) / F, y = cy + ((sy - cy) * z) / F;
    if (!valid(x, y, z) || tooClose(x, y, z, -1, 0)) continue;
    if (p.wall > 0 && soft(halfW(z) - Math.abs(x - cx)) + soft(halfH(z) - Math.abs(y - cy)) > 0.8 * (1 - p.wall) + 0.2 && rnd() < p.wall) continue;   // thin out starts right at a wall
    const id = attempt;
    add(x, y, z, id, 0);
    const d = randDir(), budget = p.length * (0.45 + 0.55 * rnd());
    const fwd = grow(x, y, z, d, id, 1, budget / 2);
    const bwd = grow(x, y, z, [-d[0], -d[1], -d[2]], id, -1, budget / 2);
    const path = bwd.reverse().concat([[x, y, z]], fwd);
    if (path.length * h < minLen) { dead.add(id); continue; }       // too short to read as a tube
    tubes.push(path);
  }
  return tubes;
}

// ---- drawing the tubes ----

const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// Sweep an m-sided polygon along the path. The radius falls off like a hemisphere over the last
// `radius` of each end, so tubes close in smooth rounded tips. Returns screen vertices and depths.
function sweep(path, m, radius, cx, cy) {
  const n = path.length;
  const sx = new Float32Array(n * m), sy = new Float32Array(n * m), sz = new Float32Array(n * m);
  const cz = new Float32Array(n), rr = new Float32Array(n);
  const cs = new Float32Array(m), sn = new Float32Array(m);
  for (let j = 0; j < m; j++) { cs[j] = Math.cos((TAU * j) / m); sn[j] = Math.sin((TAU * j) / m); }
  const arc = new Float32Array(n);
  for (let k = 1; k < n; k++) arc[k] = arc[k - 1] + Math.hypot(path[k][0] - path[k - 1][0], path[k][1] - path[k - 1][1], path[k][2] - path[k - 1][2]);
  let T = norm3(sub3(path[1], path[0]));
  let N = norm3(cross3(T, cross3(Math.abs(T[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], T)));
  for (let k = 0; k < n; k++) {
    const a = path[Math.max(0, k - 1)], b = path[Math.min(n - 1, k + 1)];
    const Tn = norm3(sub3(b, a));
    const d = dot3(N, Tn);
    N = norm3([N[0] - Tn[0] * d, N[1] - Tn[1] * d, N[2] - Tn[2] * d]);           // parallel transport
    const B = cross3(Tn, N), P = path[k];
    const de = Math.min(arc[k], arc[n - 1] - arc[k]), u = 1 - Math.min(de, radius) / radius;
    const r = radius * Math.sqrt(Math.max(0, 1 - u * u));                          // rounded end
    rr[k] = r; cz[k] = P[2];
    for (let j = 0; j < m; j++) {
      const x = P[0] + (N[0] * cs[j] + B[0] * sn[j]) * r, y = P[1] + (N[1] * cs[j] + B[1] * sn[j]) * r, z = P[2] + (N[2] * cs[j] + B[2] * sn[j]) * r;
      const sc = F / Math.max(z, 40);
      sx[k * m + j] = cx + (x - cx) * sc;
      sy[k * m + j] = cy + (y - cy) * sc;
      sz[k * m + j] = z;
    }
  }
  return { sx, sy, sz, cz, rr, arc, n, m };
}

// depth of quad (k, j) of a tube, and whether it faces away (is on the far half of the tube)
function quadZ(t, k, j) {
  const m = t.m, j2 = (j + 1) % m;
  return (t.sz[k * m + j] + t.sz[k * m + j2] + t.sz[(k + 1) * m + j2] + t.sz[(k + 1) * m + j]) / 4;
}
const facesAway = (t, k, j) => quadZ(t, k, j) > (t.cz[k] + t.cz[k + 1]) / 2;

function render() {
  const p = params, W = width, H = height, cx = W / 2, cy = H / 2, ctx = drawingContext, m = p.sides;
  const css = a => `rgb(${a[0]},${a[1]},${a[2]})`;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = css(PAPER);
  ctx.fillRect(0, 0, W, H);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = css(INK);

  const tubes = growTubes(p, W, H).map(path => ({ ...sweep(path, m, p.radius, cx, cy), path }));
  const quads = [], keys = [];
  for (let ti = 0; ti < tubes.length; ti++) {
    const t = tubes[ti];
    for (let k = 0; k < t.n - 1; k++) {
      if (t.rr[k] < 0.3 && t.rr[k + 1] < 0.3) continue;                 // nothing to draw at a closed tip
      const ringZ = (t.cz[k] + t.cz[k + 1]) / 2;
      for (let j = 0; j < m; j++) {
        const z = quadZ(t, k, j);
        if (p.hide && z > ringZ) continue;                              // far-side faces are always covered
        quads.push([ti, k, j]); keys.push(z);
      }
    }
  }
  const order = quads.map((_, i) => i);
  if (p.hide) order.sort((a, b) => keys[b] - keys[a]);                  // far first, so nearer quads paint over them

  const drawnRadius = z => p.radius * F / Math.max(z, 40);
  const lineW = z => p.weight * Math.min(5, Math.max(1.6, 0.3 * drawnRadius(z)));    // thin far, heavy near
  for (const qi of order) {
    const [ti, k, j] = quads[qi], t = tubes[ti], mm = t.m;
    const j2 = (j + 1) % mm, a = k * mm + j, b = k * mm + j2, c = (k + 1) * mm + j2, d = (k + 1) * mm + j;
    if (p.hide) {
      ctx.beginPath();
      ctx.moveTo(t.sx[a], t.sy[a]); ctx.lineTo(t.sx[b], t.sy[b]); ctx.lineTo(t.sx[c], t.sy[c]); ctx.lineTo(t.sx[d], t.sy[d]);
      ctx.closePath();
      ctx.fillStyle = css(PAPER);
      ctx.fill();
    }
    ctx.lineWidth = lineW(keys[qi]);
    ctx.beginPath();
    const lod = drawnRadius(keys[qi]) < 7 ? 2 : 1;                      // small tubes: skip every other long edge
    if (j % lod === 0) { ctx.moveTo(t.sx[a], t.sy[a]); ctx.lineTo(t.sx[d], t.sy[d]); }
    // the right-hand edge belongs to the next face; if that face was skipped as far-side, this edge
    // is the tube's silhouette, so draw it here
    if (p.hide && j2 % lod === 0 && facesAway(t, k, j2)) { ctx.moveTo(t.sx[b], t.sy[b]); ctx.lineTo(t.sx[c], t.sy[c]); }
    // rings: spaced in 3D along the tube, so they look closer together where the tube is far away
    const ringEvery = p.rings === 0 ? 0 : Math.max(1, Math.round((p.radius * 10 / p.rings) / ((t.arc[t.n - 1]) / (t.n - 1))));
    if (ringEvery && k % ringEvery === 0) { ctx.moveTo(t.sx[a], t.sy[a]); ctx.lineTo(t.sx[b], t.sy[b]); }
    ctx.stroke();
  }

  if (p.border && p.margin > 0) {                // the frame the tubes stay inside
    ctx.lineWidth = Math.max(3, p.weight * 3.5);
    ctx.lineJoin = 'miter';
    ctx.strokeRect(p.margin, p.margin, W - 2 * p.margin, H - 2 * p.margin);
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
