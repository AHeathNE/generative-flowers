// Squiggle fill v16 (print): wavy lines that fill the page without ever crossing each
// other or the border. Lines are grown along a wavy flow field and kept an even distance
// apart (evenly spaced streamlines): each line stops where it would come too close to a
// neighbour or reach the border frame. An optional ribbon width turns each line into a
// wireframe tube outline. Epson TM-T20III, 576 dots wide, 8 dots/mm.

const PAPER = [251, 246, 241];
const INK = [17, 17, 17];
const DOTS_W = 576;
const DOTS_PER_MM = 8;
const CUT_MARGIN_MM = 9;       // blank paper left below the last printed row before the cut
const INK_BELOW = 170;         // canvas luminance (0-255) below which a dot prints black
const STORE_KEY = 'squiggle-fill-v16';

const SLIDERS = [
  { k: 'spacing', label: 'Spacing between lines', min: 8,   max: 48,  step: 1,    def: 16,  fmt: v => `${v} dots` },
  { k: 'weight',  label: 'Line weight',           min: 1.5, max: 9,   step: 0.5,  def: 3,   fmt: v => `${v} dots` },
  { k: 'ribbon',  label: 'Ribbon width (tube)',   min: 0,   max: 40,  step: 1,    def: 0,   fmt: v => v === 0 ? 'single line' : `${v} dots` },
  { k: 'squig',   label: 'Squiggliness',          min: 0.2, max: 4,   step: 0.05, def: 1.2, fmt: v => `${v.toFixed(2)}x` },
  { k: 'swirl',   label: 'Swirl (how much lines turn)', min: 0, max: 3, step: 0.05, def: 1,  fmt: v => `${v.toFixed(2)}x` },
  { k: 'wiggle',  label: 'Small wiggle',          min: 0,   max: 1,   step: 0.05, def: 0.5, fmt: v => `${Math.round(v * 100)}%` },
  { k: 'angle',   label: 'Direction (0 = down the strip)', min: -90, max: 90, step: 1, def: 0, fmt: v => `${v}°` },
  { k: 'margin',  label: 'Border margin',         min: 0,   max: 80,  step: 1,    def: 24,  fmt: v => v === 0 ? 'none' : `${v} dots (${(v / 8).toFixed(1)} mm)` },
];
const params = { seed: 1, border: true };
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

function setup() {
  pixelDensity(1); // 1 canvas pixel = 1 printer dot
  const c = createCanvas(DOTS_W, lengthMM * DOTS_PER_MM);
  c.parent('paper');
  noLoop();
  loadSaved();
  buildControls();

  $('length').addEventListener('change', e => { lengthMM = +e.target.value; resizeCanvas(DOTS_W, lengthMM * DOTS_PER_MM); changed(); });
  $('shuffle').addEventListener('click', shuffleSeed);
  $('surprise').addEventListener('click', surprise);
  $('reset').addEventListener('click', () => { for (const s of SLIDERS) params[s.k] = s.def; params.border = true; syncControls(); changed(); });
  $('print').addEventListener('click', printDrawing);
  $('save').addEventListener('click', () => saveCanvas('squiggle-fill', 'png'));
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
  $('border').addEventListener('change', e => { params.border = e.target.checked; changed(); });
  $('seed').addEventListener('change', e => { params.seed = max(1, floor(+e.target.value || 1)); syncControls(); changed(); });
  syncControls();
}

function syncControls() {
  for (const s of SLIDERS) { $('s_' + s.k).value = params[s.k]; $('o_' + s.k).textContent = s.fmt(params[s.k]); }
  $('border').checked = params.border;
  $('seed').value = params.seed;
}

function shuffleSeed() { params.seed = floor(random(1, 100000)); syncControls(); changed(); }

function surprise() {
  for (const s of SLIDERS) {
    if (s.k === 'margin' || s.k === 'ribbon' || s.k === 'weight') continue;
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

// ---- evenly spaced streamlines ----

// Grow lines along a wavy direction field. A line stops when its next step would be inside
// the border zone or closer than `dtest` to any existing line; new lines start one `dsep`
// to the side of finished ones (Jobard and Lefer). So lines never cross each other or the border.
function flowLines(p, W, H) {
  noiseSeed(p.seed);
  noiseDetail(2, 0.5);
  const rnd = mulberry32(p.seed * 31 + 7);
  const gap = Math.max(6, Math.round(p.spacing * 0.5));          // clear space between the border and the lines
  const lead = p.margin + gap + p.weight / 2 + Math.max(0, p.ribbon) / 2;   // lines (and ribbons) stay inside this
  const x0 = lead, y0 = lead, x1 = W - lead, y1 = H - lead;
  // Neighbouring lines may come as close as `dtest`. That clearance must hold a line (or a
  // ribbon plus both its outlines) AND the small wiggle of both neighbours, so heavier lines,
  // wider ribbons and bigger wiggles all spread the lines out instead of letting them touch.
  const ampWanted = p.wiggle * p.spacing * 0.2;
  const body = (p.ribbon > 0 ? p.ribbon : 0) + p.weight;           // full width of one line or tube
  const dtest = Math.max(p.spacing * 0.6, body + 2 + 2.6 * ampWanted);   // +30% on the wiggle: tight curves squeeze neighbours more
  const dsep = Math.max(p.spacing, dtest / 0.6);
  const h = Math.max(1.5, dsep * 0.1);
  const amp = ampWanted;
  const cell = dtest / Math.SQRT2;
  const gw = Math.ceil(W / cell) + 1, gh = Math.ceil(H / cell) + 1;
  const head = new Int32Array(gw * gh).fill(-1);
  const px = [], py = [], pl = [], pt = [], nxt = [];
  const skip = Math.ceil(dtest / h) + 3;                          // ignore a line's own last few points
  const base = Math.PI / 2 + (p.angle * Math.PI) / 180;
  const sf = 0.003 * p.squig, turn = p.swirl * 4;

  const field = (x, y) => { const a = base + (noise(x * sf, y * sf) - 0.5) * turn; return [Math.cos(a), Math.sin(a)]; };
  const add = (x, y, line, t) => {
    const i = px.length; px.push(x); py.push(y); pl.push(line); pt.push(t);
    const c = Math.floor(x / cell) + gw * Math.floor(y / cell);
    nxt.push(head[c]); head[c] = i;
  };
  const tooClose = (x, y, minD, line, t) => {
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell), r = Math.ceil(minD / cell), d2 = minD * minD;
    for (let yy = Math.max(0, cy - r); yy <= Math.min(gh - 1, cy + r); yy++) {
      for (let xx = Math.max(0, cx - r); xx <= Math.min(gw - 1, cx + r); xx++) {
        for (let i = head[yy * gw + xx]; i !== -1; i = nxt[i]) {
          if (line >= 0 && pl[i] === line && Math.abs(pt[i] - t) < skip) continue;
          const dx = px[i] - x, dy = py[i] - y;
          if (dx * dx + dy * dy < d2) return true;
        }
      }
    }
    return false;
  };
  const inside = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;

  const walk = (sx, sy, line, sign) => {
    const out = [];
    let x = sx, y = sy, ux = 0, uy = 0;
    for (let n = 1; n < 6000; n++) {
      let [dx, dy] = field(x, y);
      if (n === 1) { dx *= sign; dy *= sign; }
      else if (dx * ux + dy * uy < 0) { dx = -dx; dy = -dy; }     // the field has no up or down: keep going the same way
      let [mx, my] = field(x + dx * h / 2, y + dy * h / 2);
      if (mx * dx + my * dy < 0) { mx = -mx; my = -my; }
      const nx = x + mx * h, ny = y + my * h;
      if (!inside(nx, ny) || tooClose(nx, ny, dtest, line, sign * n)) break;
      add(nx, ny, line, sign * n);
      out.push([nx, ny]);
      ux = mx; uy = my; x = nx; y = ny;
    }
    return out;
  };

  const lines = [];
  const seeds = [[(x0 + x1) / 2 + (rnd() - 0.5) * (x1 - x0) * 0.3, (y0 + y1) / 2 + (rnd() - 0.5) * (y1 - y0) * 0.3]];
  const every = Math.max(1, Math.round(dsep / h / 1.5));
  while (seeds.length) {
    const si = Math.floor(rnd() * seeds.length);
    const [sx, sy] = seeds[si]; seeds[si] = seeds[seeds.length - 1]; seeds.pop();
    if (!inside(sx, sy) || tooClose(sx, sy, dsep * 0.92, -1, 0)) continue;
    const id = lines.length;
    add(sx, sy, id, 0);
    const back = walk(sx, sy, id, -1).reverse(), fwd = walk(sx, sy, id, 1);
    const pts = back.concat([[sx, sy]], fwd);
    if (pts.length < 6) continue;                // too short to be worth drawing
    lines.push(pts);
    for (let i = 0; i < pts.length; i += every) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const tx = b[0] - a[0], ty = b[1] - a[1], l = Math.hypot(tx, ty) || 1;
      const nx = -ty / l, ny = tx / l;
      seeds.push([pts[i][0] + nx * dsep, pts[i][1] + ny * dsep], [pts[i][0] - nx * dsep, pts[i][1] - ny * dsep]);
    }
  }
  return { lines, amp, wave: dsep * 3.2 };
}

// add a small sideways wiggle along each line (kept well inside the line spacing)
function wiggleLine(pts, amp, wave, phase) {
  if (amp <= 0) return pts;
  const out = [];
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const tx = b[0] - a[0], ty = b[1] - a[1], l = Math.hypot(tx, ty) || 1;
    const taper = Math.min(1, s / wave, (pts.length - 1 - i) ? 1 : 0);      // no wiggle right at the very start
    const o = amp * Math.sin((TAU * s) / wave + phase) * taper;
    out.push([pts[i][0] - (ty / l) * o, pts[i][1] + (tx / l) * o]);
  }
  return out;
}

function render() {
  const p = params, W = width, H = height, ctx = drawingContext;
  const css = a => `rgb(${a[0]},${a[1]},${a[2]})`;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = css(PAPER);
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = css(INK);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = p.weight;

  const rnd = mulberry32(p.seed * 53 + 11);
  const ribbon = p.ribbon;
  const { lines, amp, wave } = flowLines(p, W, H);

  for (const raw of lines) {
    const pts = wiggleLine(raw, amp, wave, rnd() * TAU);
    ctx.beginPath();
    if (ribbon <= 0) {
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    } else {
      // a tube outline: two parallel edges joined by rounded ends
      const r = ribbon / 2, L = [], R = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
        const tx = b[0] - a[0], ty = b[1] - a[1], l = Math.hypot(tx, ty) || 1;
        L.push([pts[i][0] - (ty / l) * r, pts[i][1] + (tx / l) * r]);
        R.push([pts[i][0] + (ty / l) * r, pts[i][1] - (tx / l) * r]);
      }
      const e = pts.length - 1;
      const aEnd = Math.atan2(pts[e][1] - pts[e - 1][1], pts[e][0] - pts[e - 1][0]);
      const aStart = Math.atan2(pts[1][1] - pts[0][1], pts[1][0] - pts[0][0]);
      ctx.moveTo(L[0][0], L[0][1]);
      for (let i = 1; i < L.length; i++) ctx.lineTo(L[i][0], L[i][1]);
      ctx.arc(pts[e][0], pts[e][1], r, aEnd + Math.PI / 2, aEnd - Math.PI / 2, true);
      for (let i = R.length - 1; i >= 0; i--) ctx.lineTo(R[i][0], R[i][1]);
      ctx.arc(pts[0][0], pts[0][1], r, aStart - Math.PI / 2, aStart + Math.PI / 2, true);
      ctx.closePath();
    }
    ctx.stroke();
  }

  if (p.border && p.margin > 0) {                // the frame the lines stay inside
    const bw = Math.max(3, p.weight * 1.3);
    ctx.lineWidth = bw;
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
