// Plaid v13 (print, with sliders): the woven plaid from v12, but designed by hand.
// Same settings always give the same plaid; a seed number supplies the random details
// (which stripe is wide, which is dark) and every slider changes one thing smoothly.
// Epson TM-T20III: 576 dots wide, 8 dots/mm. Every dot is 1-bit, so screen = print.

const PAPER = [251, 246, 241];
const INK = [17, 17, 17];
const PIX_INK = 0xFF111111;        // ABGR, little-endian
const PIX_PAPER = 0xFFF1F6FB;
const DOTS_W = 576;
const DOTS_PER_MM = 8;
const CUT_MARGIN_MM = 9;       // blank paper left below the last printed row before the cut
const MAX_STRIPES = 10;
const STORE_KEY = 'plaid-sliders-v13';

// slider spec: key, label, range, default, how to show the value
const SLIDERS = [
  { k: 'thread',   label: 'Thread size',        min: 2,   max: 8,   step: 1,    def: 3,    fmt: v => `${v} dots` },
  { k: 'count',    label: 'Stripes per repeat', min: 2,   max: MAX_STRIPES, step: 1, def: 5, fmt: v => v },
  { k: 'width',    label: 'Warp stripe width (vertical stripes)',    min: 0.3, max: 4, step: 0.05, def: 1, fmt: v => `${v.toFixed(2)}x` },
  { k: 'widthWeft', label: 'Weft stripe width (horizontal stripes)', min: 0.3, max: 4, step: 0.05, def: 1, fmt: v => `${v.toFixed(2)}x` },
  { k: 'variety',  label: 'Width variety',      min: 0,   max: 1,   step: 0.01, def: 0.6,  fmt: pct },
  { k: 'darkness', label: 'Darkness',           min: 0,   max: 1,   step: 0.01, def: 0.5,  fmt: pct },
  { k: 'fine',     label: 'Fine lines',         min: 0,   max: 1,   step: 0.01, def: 0.3,  fmt: pct },
  { k: 'diff',     label: 'Weft differs from warp', min: 0, max: 1, step: 0.01, def: 0,    fmt: pct },
  { k: 'shiftX',   label: 'Shift across',       min: 0,   max: 1,   step: 0.01, def: 0,    fmt: pct },
  { k: 'shiftY',   label: 'Shift along',        min: 0,   max: 1,   step: 0.01, def: 0,    fmt: pct },
];
function pct(v) { return `${Math.round(v * 100)}%`; }

const params = { weave: 'twill22', mirror: true, seed: 1 };
for (const s of SLIDERS) params[s.k] = s.def;

let lengthMM = 160;
let bits;          // 1 = black, one entry per printer dot (what actually gets printed)
let imgData, pix32;
let busy = false;
let dirty = true;

const $ = id => document.getElementById(id);

// ---- seeded random numbers, so a seed always means the same plaid ----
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
  $('reset').addEventListener('click', () => { for (const s of SLIDERS) params[s.k] = s.def; params.weave = 'twill22'; params.mirror = true; syncControls(); changed(); });
  $('print').addEventListener('click', printDrawing);
  $('save').addEventListener('click', () => saveCanvas('plaid', 'png'));
  refreshPrinterStatus();
  setInterval(refreshPrinterStatus, 5000);
  changed();
}

function draw() {
  if (!dirty) return;
  dirty = false;
  const black = weave();
  drawingContext.putImageData(imgData, 0, 0);
  $('ink').textContent = `Ink coverage ${Math.round(black * 100)}%`;
}

function changed() { persist(); dirty = true; redraw(); }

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
  $('weave').addEventListener('change', e => { params.weave = e.target.value; changed(); });
  $('mirror').addEventListener('change', e => { params.mirror = e.target.checked; changed(); });
  $('seed').addEventListener('change', e => { params.seed = max(1, floor(+e.target.value || 1)); syncControls(); changed(); });
  syncControls();
}

function syncControls() {
  for (const s of SLIDERS) {
    $('s_' + s.k).value = params[s.k];
    $('o_' + s.k).textContent = s.fmt(params[s.k]);
  }
  $('weave').value = params.weave;
  $('mirror').checked = params.mirror;
  $('seed').value = params.seed;
}

function shuffleSeed() { params.seed = floor(random(1, 100000)); syncControls(); changed(); }

function surprise() { // random slider values (the seed too), for exploring
  for (const s of SLIDERS) {
    if (s.k === 'shiftX' || s.k === 'shiftY') continue;
    const v = random(s.min, s.max);
    params[s.k] = s.step >= 1 ? round(v) : round(v / s.step) * s.step;
  }
  params.thread = round(random(3, 5));
  params.weave = random(['twill22', 'twill22', 'twill31', 'plain']);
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
    if ([80, 160, 240].includes(s.lengthMM)) {
      lengthMM = s.lengthMM;
      $('length').value = lengthMM;
      resizeCanvas(DOTS_W, lengthMM * DOTS_PER_MM);
    }
  } catch (e) { /* ignore a bad saved value */ }
}

// ---- the weave ----

// Fixed random values per stripe slot. Sliders only reinterpret these, so moving a
// slider nudges the plaid instead of re-rolling it.
function stripeRandoms(seed, which) {
  const rnd = mulberry32(seed * 7919 + which * 104729);
  return Array.from({ length: MAX_STRIPES }, () => ({ w: rnd(), tone: rnd(), accent: rnd() }));
}

// thread types: 0 = black, 1 = white, 2 = heather (alternating dots)
function makeSett(rs, widthScale) {
  const p = params;
  const half = [];
  for (let i = 0; i < p.count; i++) {
    const r = rs[i];
    const base = lerp(6, 1 + r.w * 14, p.variety);                 // average width -> varied width
    const wd = max(1, round(base * widthScale));
    const v = constrain(r.tone + (p.darkness - 0.5) * 0.7, 0, 0.9999);
    const type = v < 0.34 ? 1 : v < 0.67 ? 2 : 0;
    half.push({ w: wd, type });
    if (r.accent < p.fine) half.push({ w: 1, type: type === 0 ? 1 : 0 }); // a fine contrasting line
  }
  const sett = p.mirror ? half.concat(half.slice(0, -1).reverse()) : half;
  const threads = [];
  for (const b of sett) for (let k = 0; k < b.w; k++) threads.push(b.type);
  return threads;
}

// ink of a thread of this type at position k along its length
function threadInk(type, k) { return type === 0 ? 1 : type === 1 ? 0 : k & 1; }

// builds the pattern into bits / imgData and returns the fraction of black dots
function weave() {
  const p = params, T = p.thread;
  const A = stripeRandoms(p.seed, 0), B = stripeRandoms(p.seed, 1);
  const mixed = A.map((a, i) => ({
    w: lerp(a.w, B[i].w, p.diff), tone: lerp(a.tone, B[i].tone, p.diff), accent: lerp(a.accent, B[i].accent, p.diff),
  }));
  const warpSett = makeSett(A, p.width), weftSett = makeSett(mixed, p.widthWeft);
  const ox = floor(p.shiftX * warpSett.length), oy = floor(p.shiftY * weftSett.length);

  const w = width, h = height;
  if (!bits || bits.length !== w * h) {
    bits = new Uint8Array(w * h);
    imgData = new ImageData(w, h);
    pix32 = new Uint32Array(imgData.data.buffer);
  }
  const rowBits = new Uint8Array(w), rowPix = new Uint32Array(w);
  const nx = ceil(w / T), ny = ceil(h / T);
  let black = 0;
  for (let ty = 0; ty < ny; ty++) {
    const weft = weftSett[(ty + oy) % weftSett.length];
    for (let tx = 0; tx < nx; tx++) {
      const warp = warpSett[(tx + ox) % warpSett.length];
      // which thread is on top at this crossing
      const warpOver = p.weave === 'plain' ? ((tx + ty) & 1) === 0
        : p.weave === 'twill22' ? ((tx + ty) & 3) < 2 : ((tx + ty) & 3) < 3;
      const ink = warpOver ? threadInk(warp, ty) : threadInk(weft, tx);
      const x1 = min(w, (tx + 1) * T);
      for (let xx = tx * T; xx < x1; xx++) { rowBits[xx] = ink; rowPix[xx] = ink ? PIX_INK : PIX_PAPER; }
    }
    const y1 = min(h, (ty + 1) * T);
    for (let yy = ty * T; yy < y1; yy++) {
      bits.set(rowBits, yy * w);
      pix32.set(rowPix, yy * w);
      for (let xx = 0; xx < w; xx++) black += rowBits[xx];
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

// the drawing is always complete (it redraws instantly), so printing needn't wait
function finishNow() { if (dirty) { dirty = false; weave(); } }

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
    setStatus('Printed.', 'ok');
    if ($('reseed').checked) shuffleSeed();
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
