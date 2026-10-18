// Business-card layout engine for the 80 mm Epson (576 dots, 8 dots/mm).
// layoutCard() scatters the items over the card at random, bigger levels first, without overlap.
// Everything is drawn black on white and then forced to pure 1-bit so the preview is what prints.

(function () {
  const DPM = 8;                       // dots per mm
  const PAPER_DOTS = 576;              // printable width of 80 mm paper
  const MIN_TEXT = 20;                 // smallest legible text height on thermal paper, in dots
  const LEVEL_WEIGHT = { 1: 800, 2: 600, 3: 500, 4: 400 };
  const QR_FRACTION = { 1: 0.62, 2: 0.48, 3: 0.36, 4: 0.26 };   // of the card's short side
  const IMG_FRACTION = { 1: 0.62, 2: 0.48, 3: 0.36, 4: 0.26 };
  const FONTS = {
    sans: 'Helvetica, Arial, "Liberation Sans", sans-serif',
    serif: 'Georgia, "Times New Roman", "Liberation Serif", serif',
    mono: '"Courier New", "Liberation Mono", monospace',
    narrow: '"Arial Narrow", "Liberation Sans Narrow", "Helvetica Neue", sans-serif',
  };

  function rngFrom(seed) {             // mulberry32
    let a = seed | 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const qrCache = new Map();
  const ditherCache = new Map();
  const scratch = document.createElement('canvas').getContext('2d');

  function textSize(level, st, scale) {
    const base = st.baseMm * DPM * scale;
    return Math.max(MIN_TEXT, Math.round(base / Math.pow(st.ratio, level - 1)));
  }

  function fontOf(st, level, size) {
    return `${LEVEL_WEIGHT[level] || 400} ${size}px ${FONTS[st.font] || FONTS.sans}`;
  }

  function wrap(text, maxW) {
    const out = [];
    for (const para of text.split('\n')) {
      const words = para.split(/\s+/).filter(Boolean);
      if (!words.length) { out.push(''); continue; }
      let line = '';
      for (const w of words) {
        const t = line ? line + ' ' + w : w;
        if (line && scratch.measureText(t).width > maxW) { out.push(line); line = w; } else line = t;
      }
      out.push(line);
    }
    return out;
  }

  // ---- block builders: each returns {kind, w, h, ...} sized in dots ----

  function textBlock(item, st, scale, wrapW, rotated, align) {
    const size = textSize(item.level, st, scale);
    scratch.font = fontOf(st, item.level, size);
    const lines = wrap(item.text, wrapW);
    const lh = Math.round(size * 1.12);
    const widths = lines.map(l => scratch.measureText(l).width);
    const w = Math.ceil(Math.max(...widths));
    const h = lines.length * lh;
    return {
      kind: 'text', item, lines, widths, size, lh, align, rotated,
      font: fontOf(st, item.level, size), tw: w, th: h,
      w: rotated ? h : w, h: rotated ? w : h,
    };
  }

  function qrBlock(item, st, scale, limit) {
    let qr = qrCache.get(item.text);
    if (!qr) {
      qr = qrcode(0, 'M');
      qr.addData(item.text);
      qr.make();
      if (qrCache.size > 20) qrCache.clear();
      qrCache.set(item.text, qr);
    }
    const n = qr.getModuleCount() + 4;                     // 2-module quiet zone each side
    const want = QR_FRACTION[item.level] * limit * scale;
    const mod = Math.max(2, Math.floor(Math.min(want, limit) / n));
    return { kind: 'qr', item, qr, n, mod, w: n * mod, h: n * mod };
  }

  function imageBlock(item, st, scale, limit, getImage) {
    const img = getImage(item.id);
    if (!img || !img.naturalWidth) return null;
    const want = IMG_FRACTION[item.level] * limit * scale;
    const k = Math.min(want / img.naturalWidth, want / img.naturalHeight);
    return { kind: 'image', item, img, w: Math.max(8, Math.round(img.naturalWidth * k)), h: Math.max(8, Math.round(img.naturalHeight * k)) };
  }

  function overlaps(a, b, gap) {
    return a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
  }

  // One attempt at a given text scale. Returns placed blocks or null if something can't fit.
  function attempt(items, st, scale, rng, getImage) {
    const W = Math.round(st.wMm * DPM), H = Math.round(st.hMm * DPM);
    const m = Math.round(st.marginMm * DPM);
    const innerW = W - 2 * m, innerH = H - 2 * m;
    const limit = Math.min(innerW, innerH);
    const gap = Math.round(st.gapMm * DPM);
    const c = st.chaos;

    // Reading-order stack (what chaos = 0 gives): full width, left aligned, top to bottom.
    const stack = [];
    let sy = 0;
    for (const item of items) {
      const b = makeBlock(item, st, scale, innerW, innerH, limit, getImage, innerW, false, 'left');
      if (!b) continue;
      b.sx = 0; b.sy = sy; sy += b.h + gap;
      stack.push(b);
    }

    const order = stack.map(b => b.item).sort((a, b) => a.level - b.level || rng() - 0.5);
    const placed = [];

    for (const item of order) {
      let found = null;
      for (let t = 0; t < 120 && !found; t++) {
        const rotated = st.rotate && item.type === 'text' && item.level >= 3 && rng() < 0.4 * c;
        const wrapW = (rotated ? innerH : innerW) * (1 - c * (0.55 * rng()));
        const align = c > 0 ? ['left', 'center', 'right'][Math.floor(rng() * 3)] : 'left';
        const b = makeBlock(item, st, scale, innerW, innerH, limit, getImage, wrapW, rotated, align);
        if (!b || b.w > innerW || b.h > innerH) continue;
        const home = stack.find(s => s.item === item);
        const rx = rng() * (innerW - b.w), ry = rng() * (innerH - b.h);
        b.x = Math.round(Math.min(innerW - b.w, Math.max(0, home.sx + (rx - home.sx) * c)));
        b.y = Math.round(Math.min(innerH - b.h, Math.max(0, home.sy + (ry - home.sy) * c)));
        if (!placed.some(p => overlaps(b, p, gap))) found = b;
      }
      if (!found) {                                         // greedy scan for any free spot
        const b = makeBlock(item, st, scale, innerW, innerH, limit, getImage, innerW, false, 'left');
        if (!b || b.w > innerW || b.h > innerH) return null;
        for (let y = 0; y <= innerH - b.h && !found; y += 4) {
          for (let x = 0; x <= innerW - b.w; x += 4) {
            b.x = x; b.y = y;
            if (!placed.some(p => overlaps(b, p, gap))) { found = b; break; }
          }
        }
      }
      if (!found) return null;
      placed.push(found);
    }
    for (const b of placed) { b.x += m; b.y += m; }
    return placed;
  }

  function makeBlock(item, st, scale, innerW, innerH, limit, getImage, wrapW, rotated, align) {
    if (item.type === 'text') return item.text.trim() ? textBlock(item, st, scale, wrapW, rotated, align) : null;
    if (item.type === 'qr') return item.text.trim() ? qrBlock(item, st, scale, limit) : null;
    if (item.type === 'image') return imageBlock(item, st, scale, limit, getImage);
    return null;
  }

  // ---- drawing ----

  function ditherInto(ctx, img, w, h, mode) {
    const key = `${img.src.length}:${img.src.slice(-40)}:${w}:${h}:${mode}`;
    const hit = ditherCache.get(key);
    if (hit) { ctx.drawImage(hit, 0, 0); return; }
    const t = document.createElement('canvas');
    t.width = w; t.height = h;
    const tc = t.getContext('2d');
    tc.fillStyle = '#fff'; tc.fillRect(0, 0, w, h);
    tc.drawImage(img, 0, 0, w, h);
    const d = tc.getImageData(0, 0, w, h), px = d.data;
    const g = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) g[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x, old = g[i], nw = old < 128 ? 0 : 255;
        g[i] = nw;
        if (mode !== 'dither') continue;
        const e = old - nw;
        if (x + 1 < w) g[i + 1] += e * 7 / 16;
        if (y + 1 < h) {
          if (x > 0) g[i + w - 1] += e * 3 / 16;
          g[i + w] += e * 5 / 16;
          if (x + 1 < w) g[i + w + 1] += e * 1 / 16;
        }
      }
    }
    for (let i = 0; i < w * h; i++) { px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = g[i]; px[i * 4 + 3] = 255; }
    tc.putImageData(d, 0, 0);
    if (ditherCache.size > 10) ditherCache.clear();
    ditherCache.set(key, t);
    ctx.drawImage(t, 0, 0);
  }

  function drawBlock(ctx, b, st) {
    ctx.save();
    ctx.translate(b.x, b.y);
    if (b.kind === 'qr') {
      for (let r = 0; r < b.n - 4; r++) for (let c = 0; c < b.n - 4; c++) {
        if (b.qr.isDark(r, c)) ctx.fillRect((c + 2) * b.mod, (r + 2) * b.mod, b.mod, b.mod);
      }
    } else if (b.kind === 'image') {
      ctx.translate(0, 0);
      ditherInto(ctx, b.img, b.w, b.h, st.imageMode);
    } else {
      ctx.font = b.font;
      ctx.textBaseline = 'top';
      if (b.rotated) { ctx.translate(0, b.h); ctx.rotate(-Math.PI / 2); }   // reads bottom to top
      b.lines.forEach((line, i) => {
        const free = b.tw - b.widths[i];
        const dx = b.align === 'center' ? free / 2 : b.align === 'right' ? free : 0;
        ctx.fillText(line, dx, i * b.lh + (b.lh - b.size) / 2);
      });
    }
    ctx.restore();
  }

  function binarize(canvas) {
    const ctx = canvas.getContext('2d');
    const d = ctx.getImageData(0, 0, canvas.width, canvas.height), p = d.data;
    for (let i = 0; i < p.length; i += 4) {
      const lum = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
      const v = p[i + 3] < 128 || lum >= 140 ? 255 : 0;
      p[i] = p[i + 1] = p[i + 2] = v; p[i + 3] = 255;
    }
    ctx.putImageData(d, 0, 0);
  }

  // Returns {canvas, fit, scale}. fit=false means even the smallest sizes did not fit.
  function layoutCard(items, st, seed, getImage) {
    const W = Math.round(st.wMm * DPM), H = Math.round(st.hMm * DPM);
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#000'; ctx.strokeStyle = '#000';

    let placed = null, scale = 1;
    for (; scale > 0.3; scale *= 0.92) {
      placed = attempt(items, st, scale, rngFrom(seed), getImage);
      if (placed) break;
    }
    if (placed) placed.forEach(b => drawBlock(ctx, b, st));
    if (st.border) {
      ctx.lineWidth = 2;
      ctx.setLineDash([10, 8]);
      ctx.strokeRect(1, 1, W - 2, H - 2);
    }
    binarize(canvas);
    return { canvas, fit: !!placed, scale: placed ? scale : 0 };
  }

  // card canvas -> 576-wide 1-bit raster (MSB = leftmost dot). Rotates when the card is wider than the paper.
  function toRaster(card, tailDots = 0) {
    let src = card, rotated = false;
    if (src.width > PAPER_DOTS) {
      if (src.height > PAPER_DOTS) throw new Error(`Card is ${(card.width / DPM).toFixed(0)} × ${(card.height / DPM).toFixed(0)} mm; the paper only prints 72 mm across.`);
      const r = document.createElement('canvas');
      r.width = src.height; r.height = src.width;
      const rc = r.getContext('2d');
      rc.fillStyle = '#fff'; rc.fillRect(0, 0, r.width, r.height);
      rc.translate(r.width, 0); rc.rotate(Math.PI / 2);
      rc.drawImage(src, 0, 0);
      src = r; rotated = true;
    }
    const out = document.createElement('canvas');
    out.width = PAPER_DOTS; out.height = src.height + tailDots;   // blank tail keeps the cut a margin away from the card
    const oc = out.getContext('2d');
    oc.fillStyle = '#fff'; oc.fillRect(0, 0, out.width, out.height);
    oc.drawImage(src, Math.floor((PAPER_DOTS - src.width) / 2), 0);
    const px = oc.getImageData(0, 0, out.width, out.height).data;
    const bpr = PAPER_DOTS / 8, bytes = new Uint8Array(bpr * out.height);
    for (let y = 0; y < out.height; y++) for (let x = 0; x < PAPER_DOTS; x++) {
      if (px[(y * PAPER_DOTS + x) * 4] < 128) bytes[y * bpr + (x >> 3)] |= 0x80 >> (x & 7);
    }
    return { width: PAPER_DOTS, height: out.height, bytes, rotated };
  }

  window.CardEngine = { DPM, PAPER_DOTS, layoutCard, toRaster, FONTS };
})();
