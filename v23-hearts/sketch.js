// Hand-drawn hearts v23 (print): hearts drawn the way the reference sketch was: one thick, wobbly
// marker stroke per heart that STARTS AT THE BOTTOM POINT, climbs one side, dips at the top notch,
// and comes down the other side to finish exactly where it began. Every heart is different (width, lopsided
// lobes, tilt, wobble, which side it climbs first). Hearts are packed by their true outline, so small
// ones tuck in beside big ones without touching. Same paper-sized canvas and print pipeline as v8
// (Epson TM-T20III, 576 dots wide, 8 dots/mm); Print finishes the drawing instantly.

const PAPER = [251, 246, 241];
const INK = [17, 17, 17];
const PEN_SPEED = 4;           // points drawn per frame

// ---- paper and drawing sizes, in printer dots (8 dots = 1 mm) ----
const DOTS_W = 576;
const DOTS_PER_MM = 8;
const CUT_MARGIN_MM = 9;       // blank paper left below the last printed row before the cut
const MARGIN = 24;             // clear border (3 mm) so nothing is clipped
const MIN_W = 28, MAX_W = 150; // heart width range
const LINE_FRAC = 0.065;       // line weight as a share of the heart's width (the reference is about 6%)
const MIN_LINE = 2.5;          // thinnest line the printer will render reliably
const GAP = 6;                 // minimum clear space between hearts, in dots
const SIZE_STEPS = 70, POSITIONS = 24;
const INK_THRESHOLD = 110;     // alpha (0-255) above which a pixel prints black

let lengthMM = 160;
let hearts = [];
let layer;        // finished hearts are cached here so only the one being drawn redraws
let occ;          // occupancy map: 1 = a placed heart (plus its GAP) is here
let minStep = 0;  // sizes bigger than this already failed; space is never freed, so skip them
let pause = 0;
let full = false; // paper is full: stop drawing until a new drawing starts
let busy = false; // printing in progress

const $ = id => document.getElementById(id);
const maskCanvas = document.createElement('canvas');
maskCanvas.width = maskCanvas.height = 420;
const mctx = maskCanvas.getContext('2d', { willReadFrequently: true });

function makeLayer() {
  layer = createGraphics(width, height);
  layer.pixelDensity(1);
  layer.strokeCap(ROUND);
  layer.strokeJoin(ROUND);
  for (const h of hearts) if (h.baked) h.show(layer);
}

function resetOcc() { occ = new Uint8Array(width * height); }

function setup() {
  pixelDensity(1); // 1 canvas pixel = 1 printer dot
  const c = createCanvas(DOTS_W, lengthMM * DOTS_PER_MM);
  c.parent('paper');
  strokeCap(ROUND);
  strokeJoin(ROUND);
  makeLayer();
  resetOcc();

  $('length').addEventListener('change', e => { lengthMM = +e.target.value; newDrawing(true); });
  $('new').addEventListener('click', () => newDrawing());
  $('print').addEventListener('click', printDrawing);
  $('save').addEventListener('click', () => saveCanvas('hearts', 'png'));
  refreshPrinterStatus();
  setInterval(refreshPrinterStatus, 5000);
}

function newDrawing(resize = false) {
  hearts = [];
  full = false;
  pause = 0;
  minStep = 0;
  if (resize) { resizeCanvas(DOTS_W, lengthMM * DOTS_PER_MM, true); makeLayer(); }   // true: no automatic redraw, which would spawn into the old occupancy map
  else layer.clear();
  resetOcc();
  setStatus('');
}

function draw() {
  background(PAPER);

  const active = hearts[hearts.length - 1];
  if (!full && !busy) {
    if (!active || active.done()) {
      if (pause-- <= 0) {
        if (!spawnHeart()) full = true;
        else pause = 3;
      }
    } else {
      active.drawn += PEN_SPEED;
    }
  }

  // cache finished hearts *before* compositing, so there is no frame where a
  // heart is in neither the layer nor the live pass
  for (const h of hearts) {
    if (!h.baked && h.done()) { h.baked = true; h.show(layer); }
  }
  image(layer, 0, 0, width, height);
  for (const h of hearts) {
    if (!h.baked) h.show(window);
  }
}

// ---- one hand-drawn heart ----

// Build a heart's pen path in local coordinates (centred on its ink), `size` dots wide.
// The path starts at the bottom point (t = PI on the classic heart curve), goes up one side, through
// the top notch (t = 2 PI) and down the other side, and ends on exactly the point it started from
// (the last point is a copy of the first), so the outline is closed with no tail.
function makeHeart(size) {
  const N = floor(random(12, 19)), S = 7;                 // control points per loop (fewer = more angular, like the reference), samples per segment
  const dir = random() < 0.5 ? 1 : -1;                    // which side the pen climbs first
  const stretch = random(0.88, 1.18), vscale = random(0.9, 1.12);
  const lobeL = random(0.9, 1.1), lobeR = random(0.9, 1.1);   // lopsided lobes
  const tilt = random(-0.38, 0.38);
  const step = TAU / N;
  const flat = random(0, 0.6);                            // how much the top of the lobes is squashed flat
  const k = size / 32, jit = size * 0.022;
  const ctrl = [];
  for (let i = 0; i <= N; i++) {
    const t = PI + i * step;
    const hx = 16 * pow(sin(t), 3);
    let hy = -(13 * cos(t) - 5 * cos(2 * t) - 2 * cos(3 * t) - cos(4 * t));       // screen y: up is negative
    if (hy < -8) hy = -8 + (hy + 8) * (1 - flat);                                // flatten the tops of the lobes
    const x = hx * k * stretch * (hx < 0 ? lobeL : lobeR) * dir + random(-jit, jit);
    const y = hy * k * vscale + random(-jit, jit);
    ctrl.push([x * cos(tilt) - y * sin(tilt), x * sin(tilt) + y * cos(tilt)]);
  }
  ctrl[N] = ctrl[0].slice();                              // close the loop: the pen ends exactly where it began
  // centre on the heart's bounding box
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (let i = 0; i <= N; i++) { x0 = min(x0, ctrl[i][0]); x1 = max(x1, ctrl[i][0]); y0 = min(y0, ctrl[i][1]); y1 = max(y1, ctrl[i][1]); }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  for (const c of ctrl) { c[0] -= cx; c[1] -= cy; }

  // Catmull-Rom through the control points (open path, so the ends are not looped back)
  const pts = [], w = [];
  const n = ctrl.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = ctrl[max(i - 1, 0)], p1 = ctrl[i], p2 = ctrl[i + 1], p3 = ctrl[min(i + 2, n - 1)];
    for (let s = 0; s < S; s++) {
      const t = s / S;
      const cr = c => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t +
        (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t * t +
        (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t * t * t);
      const j = size * 0.006;
      pts.push(i === 0 && s === 0 ? [p1[0], p1[1]] : [cr(0) + random(-j, j), cr(1) + random(-j, j)]);   // the very first point stays exact
    }
  }
  pts.push(ctrl[n - 1]);
  const base = max(MIN_LINE, size * LINE_FRAC);
  const seed = random(100);
  for (let i = 0; i < pts.length; i++) w.push(max(MIN_LINE, base * (0.85 + 0.3 * noise(seed + i * 0.12))));

  let hx = 0, hy = 0;                                      // half extents, with line width, for the mask canvas
  for (const p of pts) { hx = max(hx, abs(p[0])); hy = max(hy, abs(p[1])); }
  return { pts, w, hx: hx + base, hy: hy + base };
}

class Heart {
  constructor(x, y, h) {
    this.x = x;
    this.y = y;
    this.pts = h.pts.map(p => [x + p[0], y + p[1]]);
    this.w = h.w;
    this.total = this.pts.length;
    this.drawn = 0;
    this.baked = false;
  }

  done() { return this.drawn >= this.total; }

  show(t) {
    const n = floor(min(this.drawn, this.total));
    if (n < 2) return;
    t.stroke(INK[0], INK[1], INK[2]);
    for (let i = 1; i < n; i++) {
      t.strokeWeight(this.w[i]);
      t.line(this.pts[i - 1][0], this.pts[i - 1][1], this.pts[i][0], this.pts[i][1]);
    }
  }
}

// ---- packing by the true outline ----

// Render a heart (filled, with its line width) and return the pixels it covers relative to its
// centre (every 2nd pixel is enough; the GAP buffer covers what that skips).
function buildMask(h) {
  const S = 2 * ceil(max(h.hx, h.hy) + 2);
  mctx.clearRect(0, 0, S, S);
  mctx.save();
  mctx.translate(S / 2, S / 2);
  mctx.beginPath();
  mctx.moveTo(h.pts[0][0], h.pts[0][1]);
  for (let i = 1; i < h.pts.length; i++) mctx.lineTo(h.pts[i][0], h.pts[i][1]);
  mctx.closePath();
  mctx.fillStyle = '#000';
  mctx.fill();                                              // solid inside, so no heart nests inside another
  mctx.lineWidth = Math.max(...h.w);
  mctx.lineJoin = mctx.lineCap = 'round';
  mctx.strokeStyle = '#000';
  mctx.stroke();
  mctx.restore();
  const data = mctx.getImageData(0, 0, S, S).data;
  const dx = [], dy = [];
  let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
  for (let y = 0; y < S; y += 2) {
    for (let x = 0; x < S; x += 2) {
      if (data[(y * S + x) * 4 + 3] > 128) {
        const ddx = x - S / 2, ddy = y - S / 2;
        dx.push(ddx); dy.push(ddy);
        if (ddx < minx) minx = ddx; if (ddx > maxx) maxx = ddx;
        if (ddy < miny) miny = ddy; if (ddy > maxy) maxy = ddy;
      }
    }
  }
  return { dx, dy, minx, maxx, miny, maxy };
}

function fits(mk, px, py) {
  const w = width, h = height;
  if (px + mk.minx - GAP < MARGIN || px + mk.maxx + GAP > w - MARGIN) return false;
  if (py + mk.miny - GAP < MARGIN || py + mk.maxy + GAP > h - MARGIN) return false;
  const ix = Math.round(px), iy = Math.round(py);
  for (let i = 0; i < mk.dx.length; i++) {
    if (occ[(iy + mk.dy[i]) * w + ix + mk.dx[i]]) return false;
  }
  return true;
}

function stamp(mk, px, py) { // mark the heart, grown by GAP, as occupied
  const w = width, ix = Math.round(px), iy = Math.round(py), g = GAP + 1;
  for (let i = 0; i < mk.dx.length; i++) {
    const cx = ix + mk.dx[i], cy = iy + mk.dy[i];
    for (let yy = -g; yy <= g; yy++) {
      const row = (cy + yy) * w + cx;
      for (let xx = -g; xx <= g; xx++) occ[row + xx] = 1;
    }
  }
}

// Try big hearts first; the longer a search fails, the smaller the hearts get.
// Full means even the smallest size won't fit anywhere.
function spawnHeart() {
  for (let step = max(0, minStep - 3); step < SIZE_STEPS; step++) {
    const top = map(step, 0, SIZE_STEPS - 1, MAX_W, MIN_W);
    for (let c = 0; c < 3; c++) {
      const h = makeHeart(max(MIN_W, random(top * 0.7, top)));
      const mk = buildMask(h);
      if (!mk.dx.length) continue;
      for (let t = 0; t < POSITIONS; t++) {
        const px = random(MARGIN, width - MARGIN), py = random(MARGIN, height - MARGIN);
        if (fits(mk, px, py)) {
          stamp(mk, px, py);
          hearts.push(new Heart(px, py, h));
          minStep = step;
          return true;
        }
      }
    }
  }
  return false;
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

// complete the drawing instantly (no pen animation), so printing never waits on it
function finishNow() {
  let a = hearts[hearts.length - 1];
  if (a) a.drawn = a.total;
  while (spawnHeart()) { a = hearts[hearts.length - 1]; a.drawn = a.total; }
  full = true;
  for (const h of hearts) if (!h.baked) { h.baked = true; h.show(layer); }
}

// layer alpha -> 1 bit per dot, 8 dots per byte, leftmost dot in the high bit
function packRaster() {
  const w = layer.width, h = layer.height;
  const px = layer.drawingContext.getImageData(0, 0, w, h).data;
  const bpr = w / 8;
  const out = new Uint8Array(bpr * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (px[(y * w + x) * 4 + 3] > INK_THRESHOLD) out[y * bpr + (x >> 3)] |= 0x80 >> (x & 7);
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
      body: JSON.stringify({ width: layer.width, height: layer.height, data: toBase64(packRaster()), cutMarginMm: CUT_MARGIN_MM }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    setStatus('Printed. Starting a new drawing.', 'ok');
    newDrawing();
    setTimeout(() => { if ($('status').dataset.kind === 'ok') setStatus(''); }, 4000);
  } catch (e) {
    setStatus(`Not printed: ${e.message}`, 'error');
  } finally {
    busy = false;
    $('print').disabled = false;
    refreshPrinterStatus();
  }
}

function keyPressed() {
  if (key === 'r' && !busy) newDrawing();
}
