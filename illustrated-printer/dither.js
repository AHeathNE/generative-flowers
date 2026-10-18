// Turns a photo into the 1-bit strip the printer prints: scale, brightness/contrast, dither.
const PHOTO_PAD = 8;                 // blank dots above and below a photo
const DITHERS = { floyd: 'Floyd–Steinberg', atkinson: 'Atkinson', ordered: 'Ordered (halftone)', threshold: 'Threshold' };

const BAYER8 = (() => {
  let m = [[0]];
  while (m.length < 8) {
    const n = m.length, out = Array.from({ length: n * 2 }, () => new Array(n * 2));
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      out[y][x] = 4 * m[y][x]; out[y][x + n] = 4 * m[y][x] + 2;
      out[y + n][x] = 4 * m[y][x] + 3; out[y + n][x + n] = 4 * m[y][x] + 1;
    }
    m = out;
  }
  return m;
})();

const FS = [[1, 0, 7], [-1, 1, 3], [0, 1, 5], [1, 1, 1]];                                  // /16
const ATKINSON = [[1, 0, 1], [2, 0, 1], [-1, 1, 1], [0, 1, 1], [1, 1, 1], [0, 2, 1]];     // /8, spreads 6/8 of the error

// gray: Float32Array (0 black … 255 white) -> Uint8Array, 1 = black dot
function ditherGray(gray, w, h, type) {
  const bits = new Uint8Array(w * h);
  if (type === 'ordered') {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) bits[y * w + x] = gray[y * w + x] > (BAYER8[y & 7][x & 7] + 0.5) / 64 * 255 ? 0 : 1;
    return bits;
  }
  if (type === 'threshold') {
    for (let i = 0; i < gray.length; i++) bits[i] = gray[i] >= 128 ? 0 : 1;
    return bits;
  }
  const kernel = type === 'atkinson' ? ATKINSON : FS, div = type === 'atkinson' ? 8 : 16;
  const g = Float32Array.from(gray);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const old = g[y * w + x], nv = old >= 128 ? 255 : 0, err = old - nv;
    bits[y * w + x] = nv ? 0 : 1;
    for (const [dx, dy, k] of kernel) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && xx < w && yy < h) g[yy * w + xx] += err * k / div;
    }
  }
  return bits;
}

// img: loaded HTMLImageElement. o: { sizePct, maxH, dither, autoLevels, autoTone, targetInk, midtones, brightness, contrast, align, pitch }
// -> { canvas (576 x rows, rows = slots * pitch), rows, slots, w, h }
function processPhoto(img, o) {
  let tw = Math.max(8, Math.round(DOTS * o.sizePct / 100));
  let th = Math.max(8, Math.round(img.naturalHeight * tw / img.naturalWidth));
  if (o.maxH && th > o.maxH) { tw = Math.max(8, Math.round(tw * o.maxH / th)); th = o.maxH; }
  const tmp = document.createElement('canvas'); tmp.width = tw; tmp.height = th;
  const tg = tmp.getContext('2d', { willReadFrequently: true });
  tg.fillStyle = '#fff'; tg.fillRect(0, 0, tw, th);
  tg.imageSmoothingQuality = 'high';
  tg.drawImage(img, 0, 0, tw, th);
  const px = tg.getImageData(0, 0, tw, th).data;
  const gray = new Float32Array(tw * th);
  for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  // Auto levels: stretch the tones so the darkest 1% is black and the brightest 1% is white, then move the
  // median toward mid-grey so very dark or very pale photos don't print as a black or white slab.
  let base = Float32Array.from({ length: 256 }, (_, v) => v);
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[Math.round(gray[i])]++;
  const pct = (p) => { let acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= p * gray.length) return v; } return 255; };
  if (o.autoLevels) {
    const lo = pct(0.01), hi = pct(0.99), span = Math.max(1, hi - lo);
    const stretch = (v) => Math.min(255, Math.max(0, (v - lo) / span * 255));
    const med = Math.min(235, Math.max(20, stretch(pct(0.5))));
    const gamma = Math.min(2.2, Math.max(0.45, Math.log(128 / 255) / Math.log(med / 255)));
    for (let v = 0; v < 256; v++) base[v] = 255 * Math.pow(stretch(v) / 255, gamma);
  }
  const c = o.contrast || 0, f = (259 * (c + 255)) / (255 * (259 - c)), b = (o.brightness || 0) * 1.28;
  // grey value v after the tone curve for a given midtone gamma (below 1 lightens): the thermal head spreads its
  // dots, so mid-greys print darker than the picture
  const curve = (v, g) => Math.min(255, Math.max(0, f * (255 * Math.pow(base[v] / 255, g) - 128) + 128 + b));
  let mid = o.midtones || 1;
  if (o.autoTone) {
    // Error-diffusion dithering prints about (1 - mean grey / 255) of its dots black, so pick the gamma that brings
    // the photo's average to the target ink: dark photos get lifted a lot, pale ones barely.
    const want = 255 * (1 - (o.targetInk || 34) / 100);
    const meanFor = (g) => { let sum = 0; for (let v = 0; v < 256; v++) sum += hist[v] * curve(v, g); return sum / gray.length; };
    let lo = 0.35, hi = 1.25;                                    // larger gamma = darker
    for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; if (meanFor(m) > want) lo = m; else hi = m; }
    mid = (lo + hi) / 2;
  }
  const lut = new Float32Array(256);
  for (let v = 0; v < 256; v++) lut[v] = curve(v, mid);
  for (let i = 0; i < gray.length; i++) gray[i] = lut[Math.round(gray[i])];
  const bits = ditherGray(gray, tw, th, o.dither);
  const slots = Math.ceil((th + 2 * PHOTO_PAD) / o.pitch), rows = slots * o.pitch;
  const canvas = document.createElement('canvas'); canvas.width = DOTS; canvas.height = rows;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, DOTS, rows);
  const out = g.getImageData(0, 0, DOTS, rows), d = out.data;
  const x0 = o.align === 'left' ? 0 : o.align === 'right' ? DOTS - tw : Math.floor((DOTS - tw) / 2);
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
    if (!bits[y * tw + x]) continue;
    const i = ((PHOTO_PAD + y) * DOTS + x0 + x) * 4;
    d[i] = d[i + 1] = d[i + 2] = 0;
  }
  g.putImageData(out, 0, 0);
  return { canvas, rows, slots, w: tw, h: th, midtones: mid };
}

// 576-wide canvas -> base64 of packed 1-bit rows (MSB first, 1 = black)
function canvasToRaster(canvas) {
  const w = canvas.width, h = canvas.height, bpr = w / 8;
  const d = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  const bytes = new Uint8Array(bpr * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4] < 128) bytes[y * bpr + (x >> 3)] |= 0x80 >> (x & 7);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// Photo presets: the thermal head makes mid-greys come out darker than the picture, so the lighter ones compensate.
// midtones is a slider value (-40..40, positive = lighter); gamma = 1 - midtones / 100.
const PHOTO_PRESETS = {
  auto: { label: 'Auto (even darkness)', dither: 'floyd', brightness: 0, contrast: 10, midtones: 0, auto: true },
  standard: { label: 'Standard', dither: 'floyd', brightness: 0, contrast: 0, midtones: 0 },
  lighter: { label: 'Lighter', dither: 'floyd', brightness: 10, contrast: 10, midtones: 15 },
  lightest: { label: 'Lightest', dither: 'floyd', brightness: 20, contrast: 15, midtones: 30 },
  crisp: { label: 'Crisp (Atkinson)', dither: 'atkinson', brightness: 10, contrast: 10, midtones: 10 },
  halftone: { label: 'Halftone (ordered)', dither: 'ordered', brightness: 10, contrast: 0, midtones: 15 },
};
