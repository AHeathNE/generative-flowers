// Letters v14 (print): pick any font. A curated list of Google Fonts, any other Google Fonts
// name you type (needs internet), or a font installed on this machine. Random sizes and
// tilts, packed tightly by the real glyph shapes so small letters tuck in beside big ones
// without touching. Same paper-sized canvas and print pipeline as v8-v13
// (Epson TM-T20III, 576 dots wide, 8 dots/mm).

const PAPER = [251, 246, 241];
const INK = [17, 17, 17];

// ---- paper and drawing sizes, in printer dots (8 dots = 1 mm) ----
const DOTS_W = 576;
const DOTS_PER_MM = 8;
const CUT_MARGIN_MM = 9;       // blank paper left below the last printed row before the cut
const MARGIN = 24;             // clear border (3 mm) so nothing is clipped
const SIZE_STEPS = 70, POSITIONS = 24;
const POP_MS = 320;            // pop-in animation per letter
const INK_THRESHOLD = 110;     // alpha (0-255) above which a pixel prints black
const STORE_KEY = 'letters-fonts-v14';

// [Google Fonts family, has a bold weight]. All names checked against fonts.googleapis.com.
const FONT_LIST = [
  ['Comic Relief', true], ['Fredoka', true], ['Baloo 2', true], ['Poppins', true], ['Roboto Slab', true],
  ['Space Mono', true], ['Playfair Display', true], ['Cinzel', true], ['Kalam', true],
  ['Anton', false], ['Archivo Black', false], ['Bebas Neue', false], ['Bangers', false], ['Bowlby One', false],
  ['Bungee', false], ['Bungee Shade', false], ['Black Ops One', false], ['Chango', false], ['Climate Crisis', false],
  ['Creepster', false], ['DM Serif Display', false], ['Abril Fatface', false], ['Faster One', false],
  ['Fascinate', false], ['Fugaz One', false], ['Gochi Hand', false], ['Gloria Hallelujah', false],
  ['Caveat Brush', false], ['Honk', false], ['Lobster', false], ['Londrina Solid', false],
  ['Luckiest Guy', false], ['Modak', false], ['Monoton', false], ['Pacifico', false],
  ['Permanent Marker', false], ['Press Start 2P', false], ['Righteous', false], ['Rock Salt', false],
  ['Rubik Bubbles', false], ['Rubik Glitch', false], ['Rubik Mono One', false], ['Schoolbell', false],
  ['Shrikhand', false], ['Sigmar One', false], ['Special Elite', false], ['Titan One', false],
].sort((a, b) => a[0].localeCompare(b[0]));
const LOCAL_FONTS = ['CardboardFont', 'CardBoardBitMap'];   // installed in ~/.local/share/fonts

const ALPHABETS = {
  AZ: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  az: 'abcdefghijklmnopqrstuvwxyz',
  both: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
  digits: '0123456789',
  AZdigits: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
};
const ALPHABET_LABELS = { AZ: 'A-Z', az: 'a-z', both: 'A-Z and a-z', digits: '0-9', AZdigits: 'A-Z and 0-9' };

const SLIDERS = [
  { k: 'tilt',  label: 'Tilt (random, either way)', min: 0,  max: 180, step: 5,  fmt: v => `±${v}°` },
  { k: 'minFs', label: 'Smallest letter',           min: 18, max: 80,  step: 1,  fmt: v => `${v} dots` },
  { k: 'maxFs', label: 'Largest letter',            min: 60, max: 260, step: 5,  fmt: v => `${v} dots` },
  { k: 'gap',   label: 'Gap between letters',       min: 2,  max: 14,  step: 1,  fmt: v => `${v} dots` },
];

const DEFAULTS = { family: 'Comic Relief', local: false, weight: 700, chars: 'AZ', tilt: 52, minFs: 30, maxFs: 170, gap: 4 };
const params = { ...DEFAULTS };

let lengthMM = 160;
let letters = [];
let layer;        // finished letters are cached here so only the popping ones redraw
let occ;          // occupancy map: 1 = a placed letter (plus its gap) is here
let minStep = 0;  // sizes bigger than this already failed; space is never freed, so skip them
let bag = [];     // shuffled characters, so each turns up about equally often
let pause = 0;
let full = false; // paper is full: stop until a new drawing starts
let busy = false; // printing in progress
let fontReady = false;
let loadToken = 0;

const $ = id => document.getElementById(id);
const maskCanvas = document.createElement('canvas');
maskCanvas.width = maskCanvas.height = 560;
const mctx = maskCanvas.getContext('2d', { willReadFrequently: true });

function alphabet() { return ALPHABETS[params.chars] || ALPHABETS.AZ; }
function fontCss(fs) { return `${params.weight} ${fs}px "${params.family}"`; }

function makeLayer() {
  layer = createGraphics(width, height);
  layer.pixelDensity(1);
  for (const l of letters) if (l.baked) drawLetter(layer.drawingContext, l, 1);
}

function resetOcc() { occ = new Uint8Array(width * height); }

// ---- fonts ----

const cssLoads = new Map();   // "family|weight" -> Promise<boolean>
function loadGoogleCss(family, weight) {
  const key = `${family}|${weight}`;
  if (cssLoads.has(key)) return cssLoads.get(key);
  const q = family.trim().replace(/\s+/g, '+');
  const p = new Promise(resolve => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `https://fonts.googleapis.com/css2?family=${q}${weight === 700 ? ':wght@700' : ''}&display=swap`;
    link.onload = () => resolve(true);
    link.onerror = () => { link.remove(); cssLoads.delete(key); resolve(false); };
    document.head.appendChild(link);
  });
  cssLoads.set(key, p);
  return p;
}

// is a font with this name installed on this machine? (compare against fallback widths)
function isInstalled(family) {
  const c = document.createElement('canvas').getContext('2d');
  const w = (f, t) => { c.font = `100px ${f}`; return c.measureText(t).width; };
  return ['AaWiQ', 'mmmmmm', 'Il1|'].some(t =>
    w(`"${family}", monospace`, t) !== w('monospace', t) || w(`"${family}", serif`, t) !== w('serif', t));
}

const withTimeout = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);

// Make `family` usable for canvas text. Returns { ok, weight, message }.
async function ensureFont(family, weight, tryLocalFirst) {
  const sample = ALPHABETS.both + ALPHABETS.digits;
  if (tryLocalFirst && isInstalled(family)) return { ok: true, weight: 400, message: `${family} (installed on this machine)` };
  let usedWeight = weight, note = '';
  let cssOk = await loadGoogleCss(family, weight);
  if (!cssOk && weight === 700) {              // no bold for this font: fall back to regular
    cssOk = await loadGoogleCss(family, 400);
    usedWeight = 400; note = ' (no bold available, using regular)';
  }
  if (cssOk) {
    await withTimeout(document.fonts.load(`${usedWeight} 64px "${family}"`, sample), 10000);
    if (document.fonts.check(`${usedWeight} 64px "${family}"`, sample)) return { ok: true, weight: usedWeight, message: `${family}${note}` };
  }
  if (!tryLocalFirst && isInstalled(family)) return { ok: true, weight: 400, message: `${family} (installed on this machine)` };
  return { ok: false, message: `Could not load "${family}". Check the spelling (it must match Google Fonts exactly) and your internet connection.` };
}

async function chooseFont(family, weight, local) {
  const token = ++loadToken;
  setFontMsg(`Loading ${family}…`);
  fontReady = false;
  const r = await ensureFont(family, weight, local);
  if (token !== loadToken) return;            // a newer choice replaced this one
  if (r.ok) {
    params.family = family; params.weight = r.weight; params.local = local;
    fontReady = true;
    setFontMsg(r.message, 'ok');
    syncControls();
    persist();
    newDrawing();
  } else {
    fontReady = true;                          // keep drawing with the previous font
    setFontMsg(r.message, 'error');
    syncControls();
  }
}

function setFontMsg(text, kind = '') { const e = $('fontmsg'); e.textContent = text; e.dataset.kind = kind; }

// ---- controls ----

function setup() {
  pixelDensity(1); // 1 canvas pixel = 1 printer dot
  const c = createCanvas(DOTS_W, lengthMM * DOTS_PER_MM);
  c.parent('paper');
  loadSaved();
  makeLayer();
  resetOcc();
  buildControls();

  $('length').addEventListener('change', e => { lengthMM = +e.target.value; persist(); newDrawing(true); });
  $('new').addEventListener('click', () => newDrawing());
  $('print').addEventListener('click', printDrawing);
  $('save').addEventListener('click', () => saveCanvas('letters', 'png'));
  refreshPrinterStatus();
  setInterval(refreshPrinterStatus, 5000);
  chooseFont(params.family, params.weight, params.local);
}

function buildControls() {
  const sel = $('font');
  const g1 = document.createElement('optgroup'); g1.label = 'Google Fonts (needs internet)';
  for (const [f, bold] of FONT_LIST) { const o = new Option(f + (bold ? '' : ''), 'g:' + f); g1.appendChild(o); }
  const g2 = document.createElement('optgroup'); g2.label = 'Installed on this machine';
  for (const f of LOCAL_FONTS) g2.appendChild(new Option(f, 'l:' + f));
  const g3 = document.createElement('optgroup'); g3.label = 'Your own';
  g3.appendChild(new Option('Typed below…', 'custom'));
  sel.append(g1, g2, g3);
  sel.addEventListener('change', () => {
    const v = sel.value;
    if (v === 'custom') { $('custom').focus(); return; }
    const local = v.startsWith('l:'), family = v.slice(2);
    const bold = local ? false : (FONT_LIST.find(f => f[0] === family) || [0, false])[1];
    chooseFont(family, bold ? params.weight : 400, local);
  });

  const loadCustom = () => {
    const name = $('custom').value.trim();
    if (name) chooseFont(name, params.weight === 700 ? 700 : 400, false);
  };
  $('loadcustom').addEventListener('click', loadCustom);
  $('custom').addEventListener('keydown', e => { if (e.key === 'Enter') loadCustom(); });

  $('weight').addEventListener('change', e => chooseFont(params.family, +e.target.value, params.local));
  for (const k of Object.keys(ALPHABETS)) $('chars').appendChild(new Option(ALPHABET_LABELS[k], k));
  $('chars').addEventListener('change', e => { params.chars = e.target.value; persist(); newDrawing(); });

  const box = $('sliders');
  for (const s of SLIDERS) {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `<label for="s_${s.k}">${s.label}</label><output id="o_${s.k}"></output>
      <input type="range" id="s_${s.k}" min="${s.min}" max="${s.max}" step="${s.step}">`;
    box.appendChild(row);
    const input = row.querySelector('input');
    input.addEventListener('input', e => { params[s.k] = +e.target.value; keepSizesOrdered(s.k); syncControls(); });
    input.addEventListener('change', () => { persist(); newDrawing(); });   // redraw when released
  }
  $('reset').addEventListener('click', () => { for (const k of ['tilt', 'minFs', 'maxFs', 'gap']) params[k] = DEFAULTS[k]; syncControls(); persist(); newDrawing(); });
  syncControls();
}

function keepSizesOrdered(changed) {   // smallest letter must stay below the largest
  if (params.minFs > params.maxFs - 20) { if (changed === 'minFs') params.maxFs = min(260, params.minFs + 20); else params.minFs = max(18, params.maxFs - 20); }
}

function syncControls() {
  for (const s of SLIDERS) { $('s_' + s.k).value = params[s.k]; $('o_' + s.k).textContent = s.fmt(params[s.k]); }
  $('chars').value = params.chars;
  $('font').value = params.local ? 'l:' + params.family : FONT_LIST.some(f => f[0] === params.family) ? 'g:' + params.family : 'custom';
  const bold = params.local ? false : (FONT_LIST.find(f => f[0] === params.family) || [0, true])[1];
  $('weight').value = params.weight === 700 ? '700' : '400';
  $('weight').disabled = !bold;
}

function persist() { try { localStorage.setItem(STORE_KEY, JSON.stringify({ params, lengthMM })); } catch (e) { /* private mode: fine */ } }
function loadSaved() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (!s) return;
    for (const k of Object.keys(DEFAULTS)) if (s.params && s.params[k] !== undefined) params[k] = s.params[k];
    if ([80, 160, 240].includes(s.lengthMM)) { lengthMM = s.lengthMM; $('length').value = lengthMM; resizeCanvas(DOTS_W, lengthMM * DOTS_PER_MM); }
  } catch (e) { /* ignore a bad saved value */ }
}

function newDrawing(resize = false) {
  letters = [];
  full = false;
  pause = 0;
  bag = [];
  minStep = 0;
  if (resize) { resizeCanvas(DOTS_W, lengthMM * DOTS_PER_MM, true); makeLayer(); }   // true: no automatic redraw, which would spawn into the old occupancy map
  else layer.clear();
  resetOcc();
  $('ink').textContent = '';
  setStatus('');
}

// share of dots that will print black, shown once the paper is full
function showInk() {
  const d = layer.drawingContext.getImageData(0, 0, layer.width, layer.height).data;
  let on = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > INK_THRESHOLD) on++;
  $('ink').textContent = `Ink coverage ${Math.round(100 * on / (d.length / 4))}%`;
}

function draw() {
  background(PAPER);
  if (!fontReady) return;

  if (!full && !busy && pause-- <= 0) {
    if (!spawnLetter()) { full = true; showInk(); }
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
  ctx.font = fontCss(l.fs);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = `rgb(${INK[0]},${INK[1]},${INK[2]})`;
  ctx.fillText(l.ch, l.ox, l.oy);
  ctx.restore();
}

// Render a letter at a size/tilt and return the pixels it covers, relative to its
// centre (every 2nd pixel is enough, the params.gap buffer covers what that skips).
function buildMask(ch, fs, ang) {
  const S = 2 * Math.ceil(fs * 0.8); // wide enough for any tilted glyph, so we only read a small area
  mctx.clearRect(0, 0, S, S);
  mctx.font = fontCss(fs);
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
  if (px + mk.minx - params.gap < MARGIN || px + mk.maxx + params.gap > w - MARGIN) return false;
  if (py + mk.miny - params.gap < MARGIN || py + mk.maxy + params.gap > h - MARGIN) return false;
  const ix = Math.round(px), iy = Math.round(py);
  for (let i = 0; i < mk.dx.length; i++) {
    if (occ[(iy + mk.dy[i]) * w + ix + mk.dx[i]]) return false;
  }
  return true;
}

function stamp(mk, px, py) { // mark the letter, grown by params.gap, as occupied
  const w = width, ix = Math.round(px), iy = Math.round(py), g = params.gap + 1;
  for (let i = 0; i < mk.dx.length; i++) {
    const cx = ix + mk.dx[i], cy = iy + mk.dy[i];
    for (let yy = -g; yy <= g; yy++) {
      const row = (cy + yy) * w + cx;
      for (let xx = -g; xx <= g; xx++) occ[row + xx] = 1;
    }
  }
}

function nextBagLetter() {
  if (!bag.length) bag = shuffle(alphabet().split(''));
  return bag[bag.length - 1];
}

// Try big letters first; the longer a search fails, the smaller the letters get.
// Full means even the smallest size won't fit anywhere.
function spawnLetter() {
  const chars = alphabet();
  for (let step = max(0, minStep - 3); step < SIZE_STEPS; step++) {
    const top = map(step, 0, SIZE_STEPS - 1, params.maxFs, params.minFs);
    for (let c = 0; c < 3; c++) {
      const ch = c === 0 ? nextBagLetter() : chars[floor(random(chars.length))];
      const fs = max(params.minFs, random(top * 0.7, top));
      const mk = buildMask(ch, fs, random(-radians(params.tilt), radians(params.tilt)));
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
      body: JSON.stringify({ width: layer.width, height: layer.height, data: toBase64(packRaster()), cutMarginMm: CUT_MARGIN_MM, cutMarginMm: CUT_MARGIN_MM }),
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
  if (key === 'r' && !busy && document.activeElement.tagName !== 'INPUT') newDrawing();
}
