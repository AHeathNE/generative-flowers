// Snake fill v20 (print): a snake like the one in the game Snake slithers around a grid, always
// growing and never crossing itself, until the paper strip is full. Drawn in black as a
// hand-drawn hollow tube or solid line, inside an optional frame. It animates on screen; Print
// completes it instantly and sends it to the Epson TM-T20III (576 dots wide, 8 dots/mm).

const PAPER = [251, 246, 241];
const INK = [17, 17, 17];
const DOTS_W = 576;
const DOTS_PER_MM = 8;
const CUT_MARGIN_MM = 9;       // blank paper left below the last printed row before the cut
const INK_BELOW = 170;         // canvas luminance (0-255) below which a dot prints black
const MIN_LINE = 2.5;          // thinnest line the printer renders reliably
const STORE_KEY = 'snake-print-v20';
const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];

const SLIDERS = [
  { k: 'cell',   label: 'Grid size',             min: 16,  max: 64,  step: 2,    def: 32,   fmt: v => `${v} dots (${(v / 8).toFixed(1)} mm)`, restart: true },
  { k: 'thick',  label: 'Thickness',             min: 0.3, max: 0.9, step: 0.01, def: 0.62, fmt: v => `${Math.round(v * 100)}%` },
  { k: 'squig',  label: 'Squiggliness',          min: 0,   max: 1,   step: 0.01, def: 0.3,  fmt: v => `${Math.round(v * 100)}%`, restart: true },
  { k: 'wobble', label: 'Hand-drawn wobble',     min: 0,   max: 1,   step: 0.01, def: 0.35, fmt: v => `${Math.round(v * 100)}%` },
  { k: 'margin', label: 'Border margin',         min: 0,   max: 80,  step: 1,    def: 24,   fmt: v => v === 0 ? 'none' : `${v} dots (${(v / 8).toFixed(1)} mm)`, restart: true },
  { k: 'speed',  label: 'Animation speed',       min: 20,  max: 800, step: 10,   def: 240,  fmt: v => `${v} steps/s` },
];
const params = { seed: 1, style: 'tube', border: true, respawn: true, reseed: true };
for (const s of SLIDERS) params[s.k] = s.def;

let lengthMM = 160;
let busy = false;
let dirty = true;
let cols, rows, ox, oy;      // grid size, and the pixel offset that places it
let occ, seen, stamp = 0;    // occupied cells, and scratch space for flood fills
let snakes = [], full = false, acc = 0;

const $ = id => document.getElementById(id);

function setup() {
  pixelDensity(1); // 1 canvas pixel = 1 printer dot
  const c = createCanvas(DOTS_W, lengthMM * DOTS_PER_MM);
  c.parent('paper');
  loadSaved();
  buildControls();

  $('length').addEventListener('change', e => { lengthMM = +e.target.value; resizeCanvas(DOTS_W, lengthMM * DOTS_PER_MM); persist(); restart(); });
  $('restart').addEventListener('click', restart);
  $('shuffle').addEventListener('click', shuffleSeed);
  $('reset').addEventListener('click', () => { for (const s of SLIDERS) params[s.k] = s.def; params.style = 'tube'; params.border = true; params.respawn = true; sync(); persist(); restart(); });
  $('print').addEventListener('click', printDrawing);
  $('save').addEventListener('click', () => saveCanvas('snake-strip', 'png'));
  refreshPrinterStatus();
  setInterval(refreshPrinterStatus, 5000);
  restart();
}

// ---- the grid ----

// The grid sits inside the frame (if any) with a small clear gap, so a tube never touches it.
function restart() {
  randomSeed(params.seed);
  const c = params.cell, m = params.margin, gap = 5;
  const x0 = m + gap, y0 = m + gap, w = width - 2 * x0, h = height - 2 * y0;
  cols = Math.max(2, Math.floor(w / c));
  rows = Math.max(2, Math.floor(h / c));
  ox = x0 + (w - cols * c) / 2;
  oy = y0 + (h - rows * c) / 2;
  occ = new Uint8Array(cols * rows);
  seen = new Int32Array(cols * rows);
  snakes = [];
  full = false;
  acc = 0;
  dirty = true;
  $('ink').textContent = '';
  spawn();
}

// ---- the snake ----

const free = (x, y) => x >= 0 && y >= 0 && x < cols && y < rows && !occ[y * cols + x];
const freeNeighbours = (x, y) => { let n = 0; for (const [dx, dy] of DIRS) if (free(x + dx, y + dy)) n++; return n; };

// size of the free area reachable from (x, y), counting stops at ROOM_CAP: any area that big is
// "plenty of room", and only small pockets are worth steering away from
const ROOM_CAP = 400;
function areaFrom(x, y) {
  stamp++;
  const stack = [x + y * cols];
  seen[stack[0]] = stamp;
  let n = 0;
  while (stack.length) {
    const i = stack.pop(); n++;
    if (n >= ROOM_CAP) return n;
    const cx = i % cols, cy = (i - cx) / cols;
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (!free(nx, ny)) continue;
      const j = nx + ny * cols;
      if (seen[j] !== stamp) { seen[j] = stamp; stack.push(j); }
    }
  }
  return n;
}

function spawn() {
  const empties = [];
  for (let i = 0; i < occ.length; i++) if (!occ[i]) empties.push(i);
  if (!empties.length) { full = true; return false; }
  const i = empties[Math.floor(random(empties.length))];
  const x = i % cols, y = (i - x) / cols;
  occ[i] = 1;
  snakes.push({ cells: [[x, y]], jx: [random(-1, 1)], jy: [random(-1, 1)], dir: floor(random(4)), done: false });
  return true;
}

// pick the next cell for the head, or null if boxed in
function chooseMove(sn) {
  const [hx, hy] = sn.cells[sn.cells.length - 1];
  const options = [];
  for (let d = 0; d < 4; d++) {
    const nx = hx + DIRS[d][0], ny = hy + DIRS[d][1];
    if (!free(nx, ny)) continue;
    occ[nx + ny * cols] = 1;                       // look ahead: how much room is left if we step here?
    let best = 0;
    for (const [dx, dy] of DIRS) if (free(nx + dx, ny + dy)) best = Math.max(best, areaFrom(nx + dx, ny + dy));
    const onward = freeNeighbours(nx, ny);
    let stranded = 0;                              // free cells left with no free neighbour would end up lone dots
    for (const [dx, dy] of DIRS) if (free(nx + dx, ny + dy) && freeNeighbours(nx + dx, ny + dy) === 0) stranded++;
    const waste = stranded === onward ? Math.max(0, stranded - 1) : stranded;
    occ[nx + ny * cols] = 0;
    options.push({ d, nx, ny, room: best, onward, waste });
  }
  if (!options.length) return null;
  const bestRoom = Math.max(...options.map(o => o.room));
  const roomy = options.filter(o => o.room >= bestRoom * 0.95);              // never step into a pocket if a roomier way exists
  const minWaste = Math.min(...roomy.map(o => o.waste));
  const safe = roomy.filter(o => o.waste === minWaste);                      // and don't strand cells
  if (random() < params.squig * 0.6) return safe[Math.floor(random(safe.length))];     // wander
  safe.sort((a, b) => a.onward - b.onward || (b.d === sn.dir) - (a.d === sn.dir));    // else hug what's drawn, preferring straight on
  return safe[0];
}

// advance the active snake one cell; returns false when the strip is full
function tick() {
  if (full) return false;
  let sn = snakes[snakes.length - 1];
  if (!sn || sn.done) { if (!params.respawn || !spawn()) { full = true; return false; } sn = snakes[snakes.length - 1]; }
  const m = chooseMove(sn);
  if (!m) { sn.done = true; if (!params.respawn) full = true; return !full; }
  occ[m.nx + m.ny * cols] = 1;
  sn.cells.push([m.nx, m.ny]); sn.jx.push(random(-1, 1)); sn.jy.push(random(-1, 1));
  sn.dir = m.d;
  return true;
}

// ---- drawing ----

function draw() {
  if (!full && !busy) {
    acc = Math.min(acc + (params.speed * deltaTime) / 1000, 80);
    const deadline = performance.now() + 10;                        // at most ~10 ms of thinking per frame
    let moved = false;
    while (acc >= 1 && performance.now() < deadline) { acc -= 1; moved = true; if (!tick()) break; }
    if (moved) dirty = true;
    if (full) dirty = true;
  }
  if (dirty) { dirty = false; render(); }
}

function render() {
  const ctx = drawingContext, W = width, H = height;
  const css = a => `rgb(${a[0]},${a[1]},${a[2]})`;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = css(PAPER);
  ctx.fillRect(0, 0, W, H);
  const active = snakes[snakes.length - 1];
  for (const sn of snakes) drawSnake(sn, sn === active && !sn.done && !full);
  if (params.border && params.margin > 0) {                       // the frame the snake stays inside
    ctx.strokeStyle = css(INK);
    ctx.lineWidth = 3;
    ctx.lineJoin = 'miter';
    ctx.strokeRect(params.margin, params.margin, W - 2 * params.margin, H - 2 * params.margin);
  }
  if (full) showInk();
}

function drawSnake(sn, isActive) {
  const ctx = drawingContext, c = params.cell, n = sn.cells.length;
  const css = a => `rgb(${a[0]},${a[1]},${a[2]})`;
  const tube = params.style === 'tube';
  // never thinner than the printer can render, and never so fat that two neighbouring tubes can touch:
  // after the hand-drawn wobble has nudged both toward each other, 2.5 dots of clear paper must remain
  const jit = params.wobble * c * 0.1;
  const widest = c - 2.5 - 2 * jit;
  const w = Math.min(widest, Math.max(tube ? 2 * MIN_LINE + 2 : MIN_LINE, c * params.thick));
  const outline = tube ? Math.max(MIN_LINE, w * 0.17) : 0;
  const P = sn.cells.map((q, i) => [ox + (q[0] + 0.5) * c + sn.jx[i] * jit, oy + (q[1] + 0.5) * c + sn.jy[i] * jit]);
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const piece = i => {                 // cell i's piece of the body: midpoint to midpoint, bending through its centre
    const A = i === 0 ? P[0] : mid(P[i - 1], P[i]);
    const B = i === n - 1 ? P[i] : mid(P[i], P[i + 1]);
    ctx.beginPath();
    ctx.moveTo(A[0], A[1]);
    ctx.quadraticCurveTo(P[i][0], P[i][1], B[0], B[1]);
  };
  ctx.strokeStyle = css(INK);
  ctx.lineWidth = w;                   // pass 1: the whole tube in ink (an outline, once the core is painted over)
  for (let i = 0; i < n; i++) { piece(i); ctx.stroke(); }
  if (tube) {                          // pass 2: paper-coloured core, leaving an ink outline on each side
    ctx.strokeStyle = css(PAPER);
    ctx.lineWidth = Math.max(1, w - 2 * outline);
    for (let i = 0; i < n; i++) { piece(i); ctx.stroke(); }
  }
  if (isActive) {                      // the head, while it is still moving: a bigger blob with an eye
    const h = P[n - 1], r = w * 0.62;
    ctx.fillStyle = css(INK);
    ctx.beginPath(); ctx.arc(h[0], h[1], r, 0, TAU); ctx.fill();
    if (tube) { ctx.fillStyle = css(PAPER); ctx.beginPath(); ctx.arc(h[0], h[1], Math.max(1, r - outline), 0, TAU); ctx.fill(); }
    const [dx, dy] = DIRS[sn.dir];
    ctx.fillStyle = css(INK);
    ctx.beginPath(); ctx.arc(h[0] + dx * w * 0.2, h[1] + dy * w * 0.2, Math.max(1.5, w * 0.1), 0, TAU); ctx.fill();
  }
}

function showInk() {
  const d = drawingContext.getImageData(0, 0, width, height).data;
  let on = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] < INK_BELOW) on++;
  $('ink').textContent = `Full. ${snakes.length} snake${snakes.length === 1 ? '' : 's'}. Ink coverage ${Math.round(100 * on / (d.length / 4))}%`;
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
    const input = row.querySelector('input');
    input.addEventListener('input', e => { params[s.k] = +e.target.value; sync(); if (!s.restart) { persist(); dirty = true; } });
    if (s.restart) input.addEventListener('change', () => { persist(); restart(); });      // path changes: start over when released
  }
  $('style').addEventListener('change', e => { params.style = e.target.value; persist(); dirty = true; });
  $('border').addEventListener('change', e => { params.border = e.target.checked; persist(); dirty = true; });
  $('respawn').addEventListener('change', e => { params.respawn = e.target.checked; persist(); restart(); });
  $('reseed').addEventListener('change', e => { params.reseed = e.target.checked; persist(); });
  $('seed').addEventListener('change', e => { params.seed = max(1, floor(+e.target.value || 1)); sync(); persist(); restart(); });
  sync();
}

function sync() {
  for (const s of SLIDERS) { $('s_' + s.k).value = params[s.k]; $('o_' + s.k).textContent = s.fmt(params[s.k]); }
  $('style').value = params.style;
  $('border').checked = params.border;
  $('respawn').checked = params.respawn;
  $('reseed').checked = params.reseed;
  $('seed').value = params.seed;
}

function shuffleSeed() { params.seed = floor(random(1, 100000)); sync(); persist(); restart(); }

function persist() { try { localStorage.setItem(STORE_KEY, JSON.stringify({ params, lengthMM })); } catch (e) { /* private mode: fine */ } }
function loadSaved() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (!s) return;
    for (const k of Object.keys(params)) if (s.params && s.params[k] !== undefined) params[k] = s.params[k];
    if ([80, 160, 240].includes(s.lengthMM)) { lengthMM = s.lengthMM; $('length').value = lengthMM; resizeCanvas(DOTS_W, lengthMM * DOTS_PER_MM); }
  } catch (e) { /* ignore a bad saved value */ }
}

// ---- finishing for the printer ----

// let the snake finish instantly (no animation), then draw the final picture
function finishNow() {
  let guard = 0;
  while (!full && tick() && guard++ < 1000000) { /* keep growing */ }
  full = true;
  dirty = false;
  render();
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
    if (params.reseed) shuffleSeed();             // the next print is a brand new snake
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
