// Wireframe v9 (print): spheres, cubes and pyramids drawn as see-through wireframes at
// random 3D rotations, packed tightly without touching. Same paper-sized canvas and
// printing pipeline as v8 (Epson TM-T20III, 576 dots wide, 8 dots/mm).

const PAPER = [251, 246, 241];
const INK = [17, 17, 17];
const PEN_SPEED = 10;          // points drawn per frame

// ---- paper and drawing sizes, in printer dots (8 dots = 1 mm) ----
const DOTS_W = 576;
const DOTS_PER_MM = 8;
const CUT_MARGIN_MM = 9;       // blank paper left below the last printed row before the cut
const MARGIN = 24;             // clear border (3 mm) so nothing is clipped
const MIN_R = 14, MAX_R = 80;  // shape radius range (circumscribing circle)
const MIN_LINE = 2.6;          // thinnest line the printer will render reliably
const LINE_FRAC = 0.05;        // line weight as a fraction of the shape radius
const WOBBLE = 0.008;          // hand-drawn waver, as a fraction of the radius
const TRIES = 3000, GAP = 4;
const INK_THRESHOLD = 110;     // alpha (0-255) above which a pixel prints black

let lengthMM = 160;
let shapes = [];
let layer;        // finished shapes are cached here so only the active one redraws
let pause = 0;
let full = false; // paper is full: stop drawing until a new drawing starts
let busy = false; // printing in progress

const $ = id => document.getElementById(id);

function makeLayer() {
  layer = createGraphics(width, height);
  layer.pixelDensity(1);
  layer.strokeCap(ROUND);
  layer.strokeJoin(ROUND);
  for (const f of shapes) if (f.baked) f.show(layer);
}

function setup() {
  pixelDensity(1); // 1 canvas pixel = 1 printer dot
  const c = createCanvas(DOTS_W, lengthMM * DOTS_PER_MM);
  c.parent('paper');
  strokeCap(ROUND);
  strokeJoin(ROUND);
  makeLayer();

  $('length').addEventListener('change', e => { lengthMM = +e.target.value; newDrawing(true); });
  $('new').addEventListener('click', () => newDrawing());
  $('print').addEventListener('click', printDrawing);
  $('save').addEventListener('click', () => saveCanvas('blossoms', 'png'));
  refreshPrinterStatus();
  setInterval(refreshPrinterStatus, 5000);
}

function newDrawing(resize = false) {
  shapes = [];
  full = false;
  pause = 0;
  if (resize) { resizeCanvas(DOTS_W, lengthMM * DOTS_PER_MM); makeLayer(); }
  else layer.clear();
  setStatus('');
}

function draw() {
  background(PAPER);

  const active = shapes[shapes.length - 1];
  if (!full && !busy) {
    if (!active || active.done()) {
      if (pause-- <= 0) {
        if (!spawnShape()) full = true;
        else pause = 3;
      }
    } else {
      active.drawn += PEN_SPEED;
    }
  }

  // cache finished shapes *before* compositing, so there is no frame where a
  // shape is in neither the layer nor the live pass
  for (const f of shapes) {
    if (!f.baked && f.done()) { f.baked = true; f.show(layer); }
  }
  image(layer, 0, 0, width, height);
  for (const f of shapes) {
    if (!f.baked) f.show(window);
  }
}

// Try big shapes first; the longer a spot search fails, the smaller the shape
// gets. Spacing uses each shape's real outline, so they pack close without touching.
// The page only counts as full once even the smallest size won't fit anywhere.
function spawnShape() {
  for (let tries = 0; tries < TRIES; tries++) {
    const top = map(tries, 0, TRIES - 1, MAX_R, MIN_R);
    const R = max(MIN_R, random(top * 0.5, top));
    const m = MARGIN + R * 0.5;
    if (width < 2 * m || height < 2 * m) continue;
    const px = random(m, width - m), py = random(m, height - m);
    // cheap reject before building the shape (extent is at least 0.6 R)
    if (!shapes.every(f => dist(px, py, f.x, f.y) > R * 0.6 + f.extent + GAP)) continue;
    const sh = new Shape(px, py, R, random(['sphere', 'cube', 'pyramid']));
    const e = sh.extent;
    if (px - e < MARGIN || py - e < MARGIN || px + e > width - MARGIN || py + e > height - MARGIN) continue;
    if (shapes.every(f => dist(px, py, f.x, f.y) > e + f.extent + GAP)) {
      shapes.push(sh);
      return true;
    }
  }
  return false;
}

// uniformly random 3D rotation (as a 3x3 matrix) from a random unit quaternion
function randomRotation() {
  const u1 = random(), u2 = random(), u3 = random();
  const x = sqrt(1 - u1) * sin(TAU * u2), y = sqrt(1 - u1) * cos(TAU * u2);
  const z = sqrt(u1) * sin(TAU * u3), w = sqrt(u1) * cos(TAU * u3);
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}

const CUBE_V = [];
for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) CUBE_V.push([x, y, z]);
const CUBE_E = [];
for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) {
  const d = CUBE_V[i].filter((v, k) => v !== CUBE_V[j][k]).length;
  if (d === 1) CUBE_E.push([i, j]);   // vertices differing in one axis share an edge
}
// square pyramid, shifted so its centre of mass sits at the origin
const PYR_V = [[0, 1.2, 0], [-1, -0.4, -1], [1, -0.4, -1], [1, -0.4, 1], [-1, -0.4, 1]];
const PYR_E = [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [2, 3], [3, 4], [4, 1]];

class Shape {
  constructor(x, y, R, type) {
    this.x = x;
    this.y = y;
    this.R = R;
    this.type = type;
    this.drawn = 0;
    this.baked = false;
    this.strokes = [];
    this.w = max(MIN_LINE, R * LINE_FRAC);
    const M = randomRotation();
    // 3D point -> 2D (orthographic: drop depth), radius s per unit
    const project = (p, s) => [
      x + (M[0][0] * p[0] + M[0][1] * p[1] + M[0][2] * p[2]) * s,
      y + (M[1][0] * p[0] + M[1][1] * p[1] + M[1][2] * p[2]) * s,
    ];

    if (type === 'sphere') this.buildSphere(project);
    else this.buildPolyhedron(project, type === 'cube' ? CUBE_V : PYR_V, type === 'cube' ? CUBE_E : PYR_E);

    let start = 0;
    for (const s of this.strokes) { s.start = start; start += s.pts.length; }
    this.total = start;

    // true outer reach: furthest point from the centre plus half the line width
    this.extent = 0;
    for (const st of this.strokes) {
      for (const p of st.pts) this.extent = max(this.extent, dist(x, y, p[0], p[1]) + this.w / 2);
    }
  }

  // turn 2D control points into a wobbly polyline with a point every few dots
  addLine(ctrl, closed = false) {
    const pts = [];
    const j = this.R * WOBBLE;
    const n = ctrl.length - (closed ? 0 : 1);
    for (let i = 0; i < n; i++) {
      const a = ctrl[i], b = ctrl[(i + 1) % ctrl.length];
      const steps = max(1, ceil(dist(a[0], a[1], b[0], b[1]) / 4));
      for (let k = 0; k < steps; k++) {
        const t = k / steps;
        pts.push([lerp(a[0], b[0], t) + random(-j, j), lerp(a[1], b[1], t) + random(-j, j)]);
      }
    }
    pts.push(closed ? pts[0] : ctrl[ctrl.length - 1]);
    this.strokes.push({ pts, start: 0 });
  }

  buildPolyhedron(project, V, E) {
    const maxNorm = Math.max(...V.map(v => Math.hypot(...v)));
    const s = this.R / maxNorm;
    for (const [i, j] of shuffle(E.slice())) {
      this.addLine([project(V[i], s), project(V[j], s)]);
    }
  }

  buildSphere(project) {
    const s = this.R;
    const N = max(32, ceil((TAU * this.R) / 4));
    const circle = f => Array.from({ length: N }, (_, i) => project(f((TAU * i) / N), s));
    // silhouette
    this.addLine(Array.from({ length: N }, (_, i) =>
      [this.x + cos((TAU * i) / N) * s, this.y + sin((TAU * i) / N) * s]), true);
    // lines of latitude, and great-circle meridians
    const nLat = 1;
    const nMer = 1;
    for (let i = 0; i < nLat; i++) {
      const phi = -HALF_PI + (PI * (i + 1)) / (nLat + 1);
      this.addLine(circle(t => [cos(phi) * cos(t), sin(phi), cos(phi) * sin(t)]), true);
    }
    for (let j = 0; j < nMer; j++) {
      const al = (PI * j) / nMer;
      this.addLine(circle(t => [cos(t) * cos(al), sin(t), cos(t) * sin(al)]), true);
    }
  }

  done() { return this.drawn >= this.total; }

  show(t) {
    t.stroke(INK[0], INK[1], INK[2]);
    t.strokeWeight(this.w);
    for (const s of this.strokes) {
      const n = floor(constrain(this.drawn - s.start, 0, s.pts.length));
      if (n < 2) break;
      for (let i = 1; i < n; i++) {
        t.line(s.pts[i - 1][0], s.pts[i - 1][1], s.pts[i][0], s.pts[i][1]);
      }
    }
  }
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
  let a = shapes[shapes.length - 1];
  if (a) a.drawn = a.total;
  while (spawnShape()) { a = shapes[shapes.length - 1]; a.drawn = a.total; }
  full = true;
  for (const f of shapes) if (!f.baked) { f.baked = true; f.show(layer); }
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
