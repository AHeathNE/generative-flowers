// Letters v11 (print): A-Z in CardboardFont (installed on this machine), random sizes and tilts, packed
// tightly by their real glyph shapes so small letters tuck in beside big ones without
// touching. Same paper-sized canvas and printing pipeline as v8/v9 (Epson TM-T20III,
// 576 dots wide, 8 dots/mm).

const PAPER = [251, 246, 241];
const INK = [17, 17, 17];
const FONT = '"CardboardFont"';  // family name of the installed font (CardBoardBitMap is the other one)
const WEIGHT = 400;            // the font has a single weight; anything else would be faux-bold

// ---- paper and drawing sizes, in printer dots (8 dots = 1 mm) ----
const DOTS_W = 576;
const DOTS_PER_MM = 8;
const CUT_MARGIN_MM = 9;       // blank paper left below the last printed row before the cut
const MARGIN = 24;             // clear border (3 mm) so nothing is clipped
const MIN_FS = 30, MAX_FS = 170; // font size range in dots (cap height is about 0.7 of it)
const TILT = 0.9;              // random rotation, +/- radians (PI = fully upside down)
const GAP = 4;                 // minimum clear space between letters, in dots
const SIZE_STEPS = 70, POSITIONS = 24;
const POP_MS = 320;            // pop-in animation per letter
const INK_THRESHOLD = 110;     // alpha (0-255) above which a pixel prints black

let lengthMM = 160;
let letters = [];
let layer;        // finished letters are cached here so only the popping ones redraw
let occ;          // occupancy map: 1 = a placed letter (plus its GAP) is here
let minStep = 0;  // sizes bigger than this already failed; space is never freed, so skip them
let bag = [];     // shuffled A-Z, so every letter turns up about equally often
let pause = 0;
let full = false; // paper is full: stop until a new drawing starts
let busy = false; // printing in progress
let fontReady = false;

const $ = id => document.getElementById(id);
const maskCanvas = document.createElement('canvas');
maskCanvas.width = maskCanvas.height = 420;
const mctx = maskCanvas.getContext('2d', { willReadFrequently: true });

function makeLayer() {
  layer = createGraphics(width, height);
  layer.pixelDensity(1);
  for (const l of letters) if (l.baked) drawLetter(layer.drawingContext, l, 1);
}

function setup() {
  pixelDensity(1); // 1 canvas pixel = 1 printer dot
  const c = createCanvas(DOTS_W, lengthMM * DOTS_PER_MM);
  c.parent('paper');
  makeLayer();
  resetOcc();

  $('length').addEventListener('change', e => { lengthMM = +e.target.value; newDrawing(true); });
  $('new').addEventListener('click', () => newDrawing());
  $('print').addEventListener('click', printDrawing);
  $('save').addEventListener('click', () => saveCanvas('letters', 'png'));
  refreshPrinterStatus();
  setInterval(refreshPrinterStatus, 5000);

  setStatus('Loading font…');
  const timeout = new Promise(r => setTimeout(r, 8000));
  Promise.race([document.fonts.load(`${WEIGHT} 100px ${FONT}`), timeout]).then(() => {
    fontReady = document.fonts.check(`${WEIGHT} 100px ${FONT}`);
    setStatus(fontReady ? '' : 'CardboardFont not found on this machine. Using a fallback font.', fontReady ? '' : 'error');
    fontReady = true;
  });
}

function resetOcc() { occ = new Uint8Array(width * height); }

function newDrawing(resize = false) {
  letters = [];
  full = false;
  pause = 0;
  bag = [];
  minStep = 0;
  if (resize) { resizeCanvas(DOTS_W, lengthMM * DOTS_PER_MM, true); makeLayer(); }   // true: no automatic redraw, which would spawn into the old occupancy map
  else layer.clear();
  resetOcc();
  if (fontReady) setStatus('');
}

function draw() {
  background(PAPER);
  if (!fontReady) return;

  if (!full && !busy && pause-- <= 0) {
    if (!spawnLetter()) full = true;
    pause = 2;
  }

  // cache finished letters *before* compositing, so there is no frame where a
  // letter is in neither the layer nor the live pass
  const now = millis();
  for (const l of letters) {
    if (!l.baked && now - l.born >= POP_MS) { l.baked = true; drawLetter(layer.drawingContext, l, 1); }
  }
  image(layer, 0, 0, width, height);
  for (const l of letters) {
    if (!l.baked) drawLetter(drawingContext, l, easeOutBack(constrain((now - l.born) / POP_MS, 0, 1)));
  }
}

function easeOutBack(t) {
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

// draw one letter with the same transform used to build its mask
function drawLetter(ctx, l, scale) {
  ctx.save();
  ctx.translate(l.x, l.y);
  ctx.rotate(l.ang);
  ctx.scale(scale, scale);
  ctx.font = `${WEIGHT} ${l.fs}px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = `rgb(${INK[0]},${INK[1]},${INK[2]})`;
  ctx.fillText(l.ch, l.ox, l.oy);
  ctx.restore();
}

// Render a letter at a size/tilt and return the pixels it covers, relative to its
// centre (every 2nd pixel is enough, the GAP buffer covers what that skips).
function buildMask(ch, fs, ang) {
  const S = 2 * Math.ceil(fs * 0.8); // wide enough for any tilted glyph, so we only read a small area
  mctx.clearRect(0, 0, S, S);
  mctx.font = `${WEIGHT} ${fs}px ${FONT}`;
  mctx.textAlign = 'left';
  mctx.textBaseline = 'alphabetic';
  const m = mctx.measureText(ch);
  // offsets that put the centre of the letter's ink at the origin
  const ox = -(m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2;
  const oy = -(m.actualBoundingBoxDescent - m.actualBoundingBoxAscent) / 2;
  mctx.save();
  mctx.translate(S / 2, S / 2);
  mctx.rotate(ang);
  mctx.fillStyle = '#000';
  mctx.fillText(ch, ox, oy);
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
  return { ch, fs, ang, ox, oy, dx, dy, minx, maxx, miny, maxy };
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

function stamp(mk, px, py) { // mark the letter, grown by GAP, as occupied
  const w = width, ix = Math.round(px), iy = Math.round(py), g = GAP + 1;
  for (let i = 0; i < mk.dx.length; i++) {
    const cx = ix + mk.dx[i], cy = iy + mk.dy[i];
    for (let yy = -g; yy <= g; yy++) {
      const row = (cy + yy) * w + cx;
      for (let xx = -g; xx <= g; xx++) occ[row + xx] = 1;
    }
  }
}

function nextBagLetter() {
  if (!bag.length) bag = shuffle('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''));
  return bag[bag.length - 1];
}

// Try big letters first; the longer a search fails, the smaller the letters get.
// Full means even the smallest size won't fit anywhere.
function spawnLetter() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (let step = max(0, minStep - 3); step < SIZE_STEPS; step++) {
    const top = map(step, 0, SIZE_STEPS - 1, MAX_FS, MIN_FS);
    for (let c = 0; c < 3; c++) {
      const ch = c === 0 ? nextBagLetter() : alphabet[floor(random(26))];
      const fs = max(MIN_FS, random(top * 0.7, top));
      const mk = buildMask(ch, fs, random(-TILT, TILT));
      if (!mk.dx.length) continue;
      for (let t = 0; t < POSITIONS; t++) {
        const px = random(MARGIN, width - MARGIN), py = random(MARGIN, height - MARGIN);
        if (fits(mk, px, py)) {
          stamp(mk, px, py);
          letters.push({ ch, x: px, y: py, fs, ang: mk.ang, ox: mk.ox, oy: mk.oy, born: millis(), baked: false });
          if (c === 0) bag.pop();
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

// complete the drawing instantly (no pop-in), so printing never waits on it
function finishNow() {
  while (spawnLetter()) { /* keep placing until nothing fits */ }
  full = true;
  for (const l of letters) if (!l.baked) { l.baked = true; drawLetter(layer.drawingContext, l, 1); }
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
