// Plaid v12 (print): a woven tartan-style pattern at the exact size of the paper on an
// Epson TM-T20III (576 dots wide, 8 dots/mm). Warp and weft threads are black, white or
// "heather" (alternating dots) and cross in a twill or plain weave, which creates the
// diagonal texture of real plaid. Every dot is already 1-bit, so what you see is what prints.
// Each new drawing picks a new sett (stripe sequence), thread size and weave.

const PAPER = [251, 246, 241];
const INK = [17, 17, 17];

const DOTS_W = 576;
const DOTS_PER_MM = 8;
const CUT_MARGIN_MM = 9;       // blank paper left below the last printed row before the cut
const THREAD_CHOICES = [3, 4, 4, 5];   // thread size in dots (3 dots = 0.375 mm)
const WIDTH_POOL = [1, 2, 2, 3, 4, 4, 6, 8, 10, 14]; // stripe widths, in threads (1-2 = fine overchecks)
const SAME_SETT_ODDS = 0.7;            // chance warp and weft use the same stripes (square tartan)
const WEAVES = ['twill22', 'twill22', 'twill31', 'plain'];
const COVERAGE = [0.22, 0.45];          // accepted share of black dots; other draws are re-rolled
const REVEAL_ROWS = 10;                // rows revealed per frame, like a print head

let lengthMM = 160;
let bits;          // 1 = black, one entry per printer dot (what actually gets printed)
let imgData;       // the same pattern as RGBA for the screen
let revealed = 0;  // rows shown so far
let busy = false;  // printing in progress
let drawnRows = 0;

const $ = id => document.getElementById(id);

function setup() {
  pixelDensity(1); // 1 canvas pixel = 1 printer dot
  const c = createCanvas(DOTS_W, lengthMM * DOTS_PER_MM);
  c.parent('paper');

  $('length').addEventListener('change', e => { lengthMM = +e.target.value; newDrawing(true); });
  $('new').addEventListener('click', () => newDrawing());
  $('print').addEventListener('click', printDrawing);
  $('save').addEventListener('click', () => saveCanvas('plaid', 'png'));
  refreshPrinterStatus();
  setInterval(refreshPrinterStatus, 5000);
  newDrawing();
}

function newDrawing(resize = false) {
  if (resize) resizeCanvas(DOTS_W, lengthMM * DOTS_PER_MM);
  for (let tries = 0; tries < 40; tries++) {   // re-roll until the ink coverage is reasonable
    const black = weave();
    if (black >= COVERAGE[0] && black <= COVERAGE[1]) break;
  }
  revealed = 0;
  drawnRows = 0;
  background(PAPER);
  setStatus('');
}

function draw() {
  if (busy || drawnRows >= height) return;
  revealed = min(height, revealed + REVEAL_ROWS);
  paintRows(drawnRows, revealed);
}

// copy rows [from, to) of the pattern onto the canvas
function paintRows(from, to) {
  if (to <= from) return;
  drawingContext.putImageData(imgData, 0, 0, 0, from, width, to - from);
  drawnRows = to;
}

// ---- the weave ----

// one half of a tartan sett (stripe widths and thread types), mirrored around its pivots
function makeSett() {
  const n = floor(random(3, 6));
  const half = [];
  let last = -1;
  for (let i = 0; i < n; i++) {
    let type;
    do { type = floor(random(3)); } while (type === last);   // 0 = black, 1 = white, 2 = heather
    half.push({ w: random(WIDTH_POOL), type });
    last = type;
  }
  // always have real black and real white somewhere, or the plaid goes flat
  if (!half.some(b => b.type === 0)) half[floor(random(n))].type = 0;
  if (!half.some(b => b.type === 1)) half[(half.findIndex(b => b.type === 0) + 1) % n].type = 1;
  const sett = half.concat(half.slice(0, -1).reverse());      // mirror, sharing the pivot stripe
  const threads = [];
  for (const b of sett) for (let k = 0; k < b.w; k++) threads.push(b.type);
  return threads;
}

// ink of a thread of this type at position k along its length
function threadInk(type, k) { return type === 0 ? 1 : type === 1 ? 0 : k & 1; }

// builds the pattern into bits / imgData and returns the fraction of black dots
function weave() {
  const T = random(THREAD_CHOICES);
  const mode = random(WEAVES);
  const warpSett = makeSett();
  const weftSett = random() < SAME_SETT_ODDS ? warpSett : makeSett();
  const ox = floor(random(warpSett.length)), oy = floor(random(weftSett.length));

  const w = width, h = height;
  bits = new Uint8Array(w * h);
  let black = 0;
  imgData = new ImageData(w, h);
  const d = imgData.data;
  const nx = ceil(w / T), ny = ceil(h / T);
  for (let ty = 0; ty < ny; ty++) {
    const weft = weftSett[(ty + oy) % weftSett.length];
    for (let tx = 0; tx < nx; tx++) {
      const warp = warpSett[(tx + ox) % warpSett.length];
      // which thread is on top at this crossing
      const warpOver = mode === 'plain' ? ((tx + ty) & 1) === 0
        : mode === 'twill22' ? ((tx + ty) & 3) < 2 : ((tx + ty) & 3) < 3;
      const ink = warpOver ? threadInk(warp, ty) : threadInk(weft, tx);
      for (let yy = ty * T; yy < min(h, (ty + 1) * T); yy++) {
        for (let xx = tx * T; xx < min(w, (tx + 1) * T); xx++) {
          const i = yy * w + xx;
          bits[i] = ink;
          black += ink;
          const c = ink ? INK : PAPER;
          d[i * 4] = c[0]; d[i * 4 + 1] = c[1]; d[i * 4 + 2] = c[2]; d[i * 4 + 3] = 255;
        }
      }
    }
  }
  return black / (w * h);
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

// complete the drawing instantly (no row-by-row reveal), so printing never waits on it
function finishNow() {
  revealed = height;
  paintRows(drawnRows, height);
}

// the pattern is already 1 bit per dot: pack 8 dots per byte, leftmost dot in the high bit
function packRaster() {
  const bpr = width / 8;
  const out = new Uint8Array(bpr * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (bits[y * width + x]) out[y * bpr + (x >> 3)] |= 0x80 >> (x & 7);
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
