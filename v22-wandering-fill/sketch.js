// Wandering fill v22 (print): one free-moving line starts in a corner and wanders across the page,
// not along its border. Its heading drifts with smooth noise (the "squiggliness"), it keeps a comfortable
// distance from the frame and from its own earlier passes instead of hugging them, and it turns no sharper
// than a set radius. A slider blends between wandering freely and following what is already drawn (v21's
// behaviour). Where the wandering leaves gaps big enough, new lines start and fill them. Drawn in black as a
// hollow tube or solid line inside an optional frame; animates on screen and Print finishes it instantly
// (Epson TM-T20III, 576 dots wide, 8 dots/mm).

const PAPER = [251, 246, 241];
const INK = [17, 17, 17];
const DOTS_W = 576;
const DOTS_PER_MM = 8;
const CUT_MARGIN_MM = 9;       // blank paper left below the last printed row before the cut
const INK_BELOW = 170;         // canvas luminance (0-255) below which a dot prints black
const MIN_LINE = 2.5;          // thinnest line the printer renders reliably
const FRAME_GAP = 5;           // clear dots between the frame and the nearest line edge
const STORE_KEY = 'wandering-fill-v22';

const SLIDERS = [
  { k: 'spacing', label: 'Spacing between passes', min: 14,  max: 60,  step: 1,    def: 26,   fmt: v => `${v} dots (${(v / 8).toFixed(1)} mm)`, restart: true },
  { k: 'thick',   label: 'Line thickness',         min: 0.3, max: 0.8, step: 0.01, def: 0.6,  fmt: v => `${Math.round(v * 100)}% of spacing` },
  { k: 'wander',  label: 'Wander (0 = follow edges)', min: 0, max: 1,   step: 0.01, def: 0.85, fmt: v => `${Math.round(v * 100)}%`, restart: true },
  { k: 'squig',   label: 'Squiggliness (curl size)', min: 0.3, max: 3,  step: 0.05, def: 1,    fmt: v => `${v.toFixed(2)}x`, restart: true },
  { k: 'turn',    label: 'Tightest turn',          min: 0.5, max: 1.5, step: 0.05, def: 0.8,  fmt: v => `radius ${v.toFixed(2)}x spacing`, restart: true },
  { k: 'margin',  label: 'Border margin',          min: 0,   max: 80,  step: 1,    def: 24,   fmt: v => v === 0 ? 'none' : `${v} dots (${(v / 8).toFixed(1)} mm)`, restart: true },
  { k: 'speed',   label: 'Animation speed',        min: 50,  max: 3000, step: 50,  def: 900,  fmt: v => `${v} steps/s` },
];
const CORNERS = { tl: 'Top left', tr: 'Top right', br: 'Bottom right', bl: 'Bottom left', rand: 'Random corner', mid: 'Middle of the page' };
const params = { seed: 1, style: 'tube', corner: 'tl', border: true, fillGaps: true, reseed: true };
for (const s of SLIDERS) params[s.k] = s.def;

let lengthMM = 160;
let busy = false;
let dirty = true;
let acc = 0;
let lines = [], finished = false, geo = null;     // geo: everything the steering needs, built by restart()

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
  loadSaved();
  buildControls();

  $('length').addEventListener('change', e => { lengthMM = +e.target.value; resizeCanvas(DOTS_W, lengthMM * DOTS_PER_MM); persist(); restart(); });
  $('restart').addEventListener('click', restart);
  $('shuffle').addEventListener('click', shuffleSeed);
  $('reset').addEventListener('click', () => { for (const s of SLIDERS) params[s.k] = s.def; Object.assign(params, { style: 'tube', corner: 'tl', border: true, fillGaps: true }); sync(); persist(); restart(); });
  $('print').addEventListener('click', printDrawing);
  $('save').addEventListener('click', () => saveCanvas('wandering-fill', 'png'));
  refreshPrinterStatus();
  setInterval(refreshPrinterStatus, 5000);
  restart();
}

// ---- the world the line moves in ----

function restart() {
  randomSeed(params.seed);
  noiseSeed(params.seed);
  noiseDetail(2, 0.5);
  const p = params, W = width, H = height;
  const d = p.spacing;
  const dmin = 0.8 * d;                                   // nearest two passes may come (centre to centre)
  const wMax = dmin - 3;                                  // so a line drawn up to wMax wide still leaves 3 dots of paper
  const bmin = FRAME_GAP + wMax / 2;                      // closest a line centre may get to the frame's inner edge
  const frameIn = p.margin + 1.5;                         // the frame stroke is 3 wide, centred on the margin
  const h = Math.max(2.5, d * 0.12);                      // step length
  const cell = d / 2;
  geo = {
    d, dmin, bmin, bt: bmin + 1, h, cell, W, H, frameIn,
    maxTurn: Math.min(0.6, h / (p.turn * d)),             // largest heading change per step: sets the tightest bend
    reach: 1.7 * d,                                       // how far the line looks for neighbours
    // a line ignores its own last few samples (they are right behind it). That tail must stay shorter than one full
    // circle at the tightest bend, or a line could circle in place over itself without ever noticing.
    tail: Math.ceil(Math.max(1.2 * d, Math.min(2.6 * d, 0.75 * TAU * p.turn * d)) / h),
    steps: 0, maxSteps: Math.ceil((3 * W * H) / (d * h)),   // no picture can need more path than the strip holds
    gw: Math.ceil(W / cell) + 2, gh: Math.ceil(H / cell) + 2,
    rnd: mulberry32(p.seed * 977 + 31),
    cells: new Map(), px: [], py: [], pl: [], pi: [], dead: new Set(), nextId: 0, failed: [], pa: [], maxBacks: 120,
    cs: d / 2, cgw: 0, cgh: 0, ccount: null, cbase: null, cseen: null, cstamp: 0,
    wDraw: Math.min(wMax, Math.max(MIN_LINE * 2 + 2, d * 0.6)),
  };
  // Coarse map of where another pass could still be centred (cells at least `dmin` from every drawn point, and from the
  // frame). Flood-filling it from a candidate's end tells how much room lies beyond, so the line can steer away from
  // pockets too small to carry on in, instead of finding out once it is inside one.
  geo.cgw = Math.ceil(W / geo.cs); geo.cgh = Math.ceil(H / geo.cs);
  geo.ccount = new Uint16Array(geo.cgw * geo.cgh);
  geo.cseen = new Int32Array(geo.cgw * geo.cgh);
  geo.cbase = new Uint8Array(geo.cgw * geo.cgh);
  for (let iy = 0; iy < geo.cgh; iy++) for (let ix = 0; ix < geo.cgw; ix++) {
    if (toFrame((ix + 0.5) * geo.cs, (iy + 0.5) * geo.cs) < geo.bmin) geo.cbase[iy * geo.cgw + ix] = 1;
  }
  lines = [];
  finished = false;
  acc = 0;
  dirty = true;
  $('ink').textContent = '';
  startFirst();
}

// distance from a point to the frame's inner edge (negative = outside it)
const toFrame = (x, y) => Math.min(x - geo.frameIn, geo.W - geo.frameIn - x, y - geo.frameIn, geo.H - geo.frameIn - y);

const keyOf = (ix, iy) => ix * 4096 + iy;
function addPoint(x, y, line, idx) {
  const g = geo, k = keyOf(Math.floor(x / g.cell), Math.floor(y / g.cell));
  let l = g.cells.get(k); if (!l) g.cells.set(k, l = []);
  const i = g.px.length;
  l.push(i); g.px.push(x); g.py.push(y); g.pl.push(line); g.pi.push(idx); g.pa.push(1);
  return i;
}
// nearest other part of any line (capped at `reach`), ignoring a line's own recent tail
function nearestBody(x, y, line, idx) {
  const g = geo, cx = Math.floor(x / g.cell), cy = Math.floor(y / g.cell), r = Math.ceil(g.reach / g.cell);
  let best = g.reach * g.reach;
  for (let ix = cx - r; ix <= cx + r; ix++) for (let iy = cy - r; iy <= cy + r; iy++) {
    const l = g.cells.get(keyOf(ix, iy)); if (!l) continue;
    for (const i of l) {
      if (!g.pa[i] || g.dead.has(g.pl[i])) continue;                          // a point from a line that has since backed up doesn't count
      if (g.pl[i] === line && Math.abs(g.pi[i] - idx) < g.tail) continue;
      const dx = g.px[i] - x, dy = g.py[i] - y, q = dx * dx + dy * dy;
      if (q < best) best = q;
    }
  }
  return Math.sqrt(best);
}

// add (dir = 1) or take away (dir = -1) a drawn point's blocking of the coarse map
function coarseMark(x, y, dir) {
  const g = geo, r = g.dmin, r2 = r * r;
  const x0 = Math.max(0, Math.floor((x - r) / g.cs)), x1 = Math.min(g.cgw - 1, Math.floor((x + r) / g.cs));
  const y0 = Math.max(0, Math.floor((y - r) / g.cs)), y1 = Math.min(g.cgh - 1, Math.floor((y + r) / g.cs));
  for (let iy = y0; iy <= y1; iy++) for (let ix = x0; ix <= x1; ix++) {
    const dx = (ix + 0.5) * g.cs - x, dy = (iy + 0.5) * g.cs - y;
    if (dx * dx + dy * dy < r2) g.ccount[iy * g.cgw + ix] += dir;
  }
}
// a line's newest points are left unmarked (they sit right behind its head and would only block it); older ones are marked
function catchUp(ln, all) {
  const upto = all ? ln.pts.length : ln.pts.length - geo.tail;
  while (ln.marked < upto) { coarseMark(ln.pts[ln.marked][0], ln.pts[ln.marked][1], 1); ln.marked++; }
}
// how many free cells (up to ROOM_CAP) can be reached from here: a measure of the room beyond a candidate
const ROOM_CAP = 70;
function roomFrom(x, y) {
  const g = geo, ix = Math.floor(x / g.cs), iy = Math.floor(y / g.cs);
  if (ix < 0 || iy < 0 || ix >= g.cgw || iy >= g.cgh) return 0;
  const start = iy * g.cgw + ix;
  if (g.cbase[start] || g.ccount[start]) return 0;
  const stamp = ++g.cstamp, stack = [start];
  g.cseen[start] = stamp;
  let n = 0;
  while (stack.length && n < ROOM_CAP) {
    const i = stack.pop(); n++;
    const cx = i % g.cgw, cy = (i - cx) / g.cgw;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= g.cgw || ny >= g.cgh) continue;
      const j = ny * g.cgw + nx;
      if (g.cseen[j] !== stamp && !g.cbase[j] && !g.ccount[j]) { g.cseen[j] = stamp; stack.push(j); }
    }
  }
  return n;
}

function startLine(x, y, heading) {
  const id = geo.nextId++;
  const ln = { id, pts: [[x, y]], hds: [heading], pidx: [], marked: 0, turnAcc: 0, steps: 0, heading, done: false, backs: 0, stuck: 0, since: 0, bias: 0, biasLeft: 0 };
  lines.push(ln);
  ln.pidx.push(addPoint(x, y, ln.id, 0));
  return ln;
}

function startFirst() {
  const g = geo, b = g.bt;                                 // sit one frame-gap in from the chosen corner
  let c = params.corner;
  if (c === 'rand') c = ['tl', 'tr', 'br', 'bl'][Math.floor(g.rnd() * 4)];
  const x0 = g.frameIn + b, x1 = g.W - g.frameIn - b, y0 = g.frameIn + b, y1 = g.H - g.frameIn - b;
  // head off into the page (diagonally), so it wanders rather than running along the nearest edge
  const start = { tl: [x0, y0, Math.PI / 4], tr: [x1, y0, 3 * Math.PI / 4], br: [x1, y1, -3 * Math.PI / 4], bl: [x0, y1, -Math.PI / 4],
                  mid: [g.W / 2, g.H / 2, g.rnd() * TAU] }[c];
  startLine(start[0], start[1], start[2]);
}

// a new line in a gap the first one left behind (a spot with room all round)
function startGap() {
  const g = geo;
  for (let tries = 0; tries < 400; tries++) {
    const x = g.frameIn + g.bt + g.rnd() * (g.W - 2 * (g.frameIn + g.bt)), y = g.frameIn + g.bt + g.rnd() * (g.H - 2 * (g.frameIn + g.bt));
    if (toFrame(x, y) < g.bmin || nearestBody(x, y, -1, 0) < g.d * 1.05) continue;
    if (g.failed.some(f => (f[0] - x) ** 2 + (f[1] - y) ** 2 < (0.9 * g.d) ** 2)) continue;   // an earlier line here came to nothing
    startLine(x, y, g.rnd() * TAU);
    return true;
  }
  return false;
}

// ---- steering ----

// Advance one line by one step. Each candidate is a constant turn rate; it is "rolled out" ahead for about a
// quarter circle of path, and thrown out if anywhere along it the line would get too close to the frame or to
// another pass (that look-ahead is what lets it turn in time, since it can only bend so sharply). Of the turns
// that stay clear it takes the best by a blend of two goals, set by the Wander slider:
//   following: hold the nearest edge or earlier pass at the target gap (this is what v21 did all the time);
//   wandering: drift with smooth noise, stay comfortably clear of everything, and prefer open ground ahead.
function stepLine(ln) {
  const g = geo, p = params;
  const wd = ln.id === 0 ? p.wander : p.wander * 0.3;                              // the main line roams; gap-fillers mostly follow, to pack the pockets
  const [x, y] = ln.pts[ln.pts.length - 1];
  const idx = ln.pts.length;
  const target = g.d;                                                             // gap to hold when following
  const comfy = 1.5 * g.d;                                                        // clearance the wanderer likes to keep
  // the drift is a smooth noise signal along the line's own length, so it meanders in S-curves; a fixed noise map over the
  // page would make lines circle around its peaks and wind themselves into spirals. (A retry after backing up reads a different stretch.)
  let pref = (noise(idx * 0.012 * p.squig + ln.id * 101 + ln.backs * 37) * 2 - 1) * g.maxTurn * (0.3 + 0.7 * wd) * 1.8;
  if (ln.biasLeft > 0) { pref += ln.bias * g.maxTurn * 0.8; ln.biasLeft--; }              // after backing up, lean toward a different route
  pref = Math.max(-g.maxTurn, Math.min(g.maxTurn, pref));
  const M = Math.max(6, Math.min(32, Math.ceil((0.5 * Math.PI * p.turn * g.d) / g.h)));   // rollout: a full quarter circle of the tightest bend, in steps
  let best = null, bestScore = -Infinity;
  const N = 3;                                                                    // 7 candidate turns
  for (let k = -N; k <= N; k++) {
    const dh = (k / N) * g.maxTurn;
    let hd = ln.heading, cx = x, cy = y, ok = true, first = null, csum = 0, cn = 0, cend = g.reach;
    for (let j = 1; j <= M && ok; j++) {
      hd += dh;
      cx += Math.cos(hd) * g.h; cy += Math.sin(hd) * g.h;
      const b = toFrame(cx, cy);
      if (b < g.bmin) { ok = false; break; }                                      // would get too near the frame
      const cf = b + (g.d - g.bt);                                                // the frame counts as a pass at the target gap
      if (j === 1 || j === M) {                                                   // (the frame is checked every step; other passes only at two points, for speed)
        const nb = nearestBody(cx, cy, ln.id, idx + j);
        if (nb < g.dmin) { ok = false; break; }                                   // would get too near another pass
        const c = Math.min(nb, cf, g.reach);
        csum += c; cn++;
        if (j === 1) first = [cx, cy, hd, c, dh];
        if (j === M) cend = c;
      }
    }
    if (!ok) continue;
    const room = roomFrom(cx, cy) / ROOM_CAP;                                      // how much free ground lies where this turn would take it
    const follow = -Math.abs(first[3] - target) / g.d;
    const roam = -2 * Math.max(0, comfy - csum / cn) / g.d + 0.25 * cend / g.reach - 0.6 * ((dh - pref) / g.maxTurn) ** 2;
    // turning the same way for too long winds a line into a spiral it can't leave: discourage more of it
    const spiral = dh * ln.turnAcc > 0 ? 3 * (Math.abs(dh) / g.maxTurn) * Math.max(0, Math.abs(ln.turnAcc) - 2.2) : 0;
    const score = (1 - wd) * follow + wd * roam - 0.08 * ((dh - pref) / g.maxTurn) ** 2 - 2.5 * (1 - room) - spiral;   // and steer away from pockets
    if (score > bestScore) { bestScore = score; best = first; }
  }
  if (!best) return false;
  ln.turnAcc = 0.985 * ln.turnAcc + best[4];
  ln.pts.push([best[0], best[1]]);
  ln.heading = best[2];
  ln.hds.push(best[2]);
  ln.pidx.push(addPoint(best[0], best[1], ln.id, idx));
  if (++ln.since > 150) ln.stuck = 0;                                       // it has made real progress since the last dead end
  catchUp(ln, false);
  return true;
}

// A wanderer that has boxed itself in backs up a little (further each time it is stuck in the same
// place) and leans toward a different route, instead of giving up.
function backUp(ln) {
  const g = geo;
  const k = Math.min(ln.pts.length - 2, Math.ceil((1 + 0.6 * ln.stuck) * g.d / g.h) + Math.floor(g.rnd() * 10));
  for (let i = 0; i < k; i++) {
    if (ln.pts.length - 1 < ln.marked) { const q = ln.pts[ln.pts.length - 1]; coarseMark(q[0], q[1], -1); ln.marked--; }
    g.pa[ln.pidx.pop()] = 0; ln.pts.pop(); ln.hds.pop();
  }
  ln.heading = ln.hds[ln.hds.length - 1];
  ln.bias = g.rnd() < 0.5 ? -1 : 1;
  ln.biasLeft = 60 + Math.floor(g.rnd() * 60);
  ln.stuck++; ln.backs++; ln.since = 0;
}

// advance by one step; returns false when the strip is finished
function tick() {
  if (finished) return false;
  let ln = lines[lines.length - 1];
  if (!ln || ln.done) {
    if (!params.fillGaps || !startGap()) { finished = true; return false; }
    ln = lines[lines.length - 1];
  }
  const g = geo;
  if (++g.steps > g.maxSteps) { finished = true; return false; }                      // safety net: can't run forever
  const overBudget = ++ln.steps > (ln.id === 0 ? 0.4 : 0.15) * g.maxSteps;           // the main line may use ~40% of the total allowance, any other 15%
  if (overBudget || !stepLine(ln)) {
    if (!overBudget && ln.id === 0 && params.wander > 0.2 && ln.backs < g.maxBacks && ln.pts.length > 12) { backUp(ln); return true; }   // only the main line backs up
    ln.done = true;
    if (ln.pts.length * geo.h < geo.wDraw * 1.3 && lines.length > 1) {                                     // a stub too short to read: drop it, and remember the spot
      for (let i = 0; i < ln.marked; i++) coarseMark(ln.pts[i][0], ln.pts[i][1], -1);
      geo.dead.add(ln.id); geo.failed.push(ln.pts[0]); lines.pop();
    } else catchUp(ln, true);                                                                              // a finished line now blocks fully
  }
  return true;
}

// ---- drawing ----

function draw() {
  if (!finished && !busy) {
    acc = Math.min(acc + (params.speed * deltaTime) / 1000, 400);
    const deadline = performance.now() + 10;                        // at most ~10 ms of thinking per frame
    while (acc >= 1 && performance.now() < deadline) { acc -= 1; dirty = true; if (!tick()) break; }
    if (finished) dirty = true;
  }
  if (dirty) { dirty = false; render(); }
}

function render() {
  const ctx = drawingContext, W = width, H = height, g = geo;
  const css = a => `rgb(${a[0]},${a[1]},${a[2]})`;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = css(PAPER);
  ctx.fillRect(0, 0, W, H);
  const tube = params.style === 'tube';
  // never thinner than the printer can render, never so fat that two passes can touch
  const w = Math.min(g.dmin - 3, Math.max(tube ? 2 * MIN_LINE + 2 : MIN_LINE, g.d * params.thick));
  const outline = tube ? Math.max(MIN_LINE, w * 0.17) : 0;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const trace = ln => {
    ctx.beginPath();
    ctx.moveTo(ln.pts[0][0], ln.pts[0][1]);
    for (let i = 1; i < ln.pts.length; i++) ctx.lineTo(ln.pts[i][0], ln.pts[i][1]);
    if (ln.pts.length === 1) ctx.lineTo(ln.pts[0][0] + 0.01, ln.pts[0][1]);       // a lone point still draws a dot
  };
  ctx.strokeStyle = css(INK);
  ctx.lineWidth = w;                    // pass 1: the whole line in ink (an outline, once the core is painted over)
  for (const ln of lines) { trace(ln); ctx.stroke(); }
  if (tube) {                           // pass 2: a paper-coloured core, leaving an ink outline on each side
    ctx.strokeStyle = css(PAPER);
    ctx.lineWidth = Math.max(1, w - 2 * outline);
    for (const ln of lines) { trace(ln); ctx.stroke(); }
  }
  const active = lines[lines.length - 1];
  if (active && !active.done && !finished) {          // the head, while it is still moving: a bigger blob with an eye
    const [hx, hy] = active.pts[active.pts.length - 1], r = w * 0.62;
    ctx.fillStyle = css(INK);
    ctx.beginPath(); ctx.arc(hx, hy, r, 0, TAU); ctx.fill();
    if (tube) { ctx.fillStyle = css(PAPER); ctx.beginPath(); ctx.arc(hx, hy, Math.max(1, r - outline), 0, TAU); ctx.fill(); }
    ctx.fillStyle = css(INK);
    ctx.beginPath(); ctx.arc(hx + Math.cos(active.heading) * w * 0.2, hy + Math.sin(active.heading) * w * 0.2, Math.max(1.5, w * 0.1), 0, TAU); ctx.fill();
  }
  if (params.border && params.margin > 0) {           // the frame the line stays inside
    ctx.strokeStyle = css(INK);
    ctx.lineWidth = 3;
    ctx.lineJoin = 'miter';
    ctx.strokeRect(params.margin, params.margin, W - 2 * params.margin, H - 2 * params.margin);
  }
  if (finished) showInk();
}

function showInk() {
  const d = drawingContext.getImageData(0, 0, width, height).data;
  let on = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] < INK_BELOW) on++;
  $('ink').textContent = `Done. ${lines.length} line${lines.length === 1 ? '' : 's'}. Ink coverage ${Math.round(100 * on / (d.length / 4))}%`;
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
    if (s.restart) input.addEventListener('change', () => { persist(); restart(); });      // the path changes: start over when released
  }
  for (const [k, label] of Object.entries(CORNERS)) $('corner').appendChild(new Option(label, k));
  $('style').addEventListener('change', e => { params.style = e.target.value; persist(); dirty = true; });
  $('corner').addEventListener('change', e => { params.corner = e.target.value; persist(); restart(); });
  $('border').addEventListener('change', e => { params.border = e.target.checked; persist(); dirty = true; });
  $('fillgaps').addEventListener('change', e => { params.fillGaps = e.target.checked; persist(); restart(); });
  $('reseed').addEventListener('change', e => { params.reseed = e.target.checked; persist(); });
  $('seed').addEventListener('change', e => { params.seed = max(1, floor(+e.target.value || 1)); sync(); persist(); restart(); });
  sync();
}

function sync() {
  for (const s of SLIDERS) { $('s_' + s.k).value = params[s.k]; $('o_' + s.k).textContent = s.fmt(params[s.k]); }
  $('style').value = params.style;
  $('corner').value = params.corner;
  $('border').checked = params.border;
  $('fillgaps').checked = params.fillGaps;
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

// let the line finish instantly (no animation), then draw the final picture
function finishNow() {
  let guard = 0;
  while (!finished && tick() && guard++ < 2000000) { /* keep going */ }
  finished = true;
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
