// Type-specimen slip layout for the 80 mm Epson (576 dots, 8 dots/mm).
// layoutSpecimen() draws foundry, font name, a glyph showcase, an alphabet, Moby-Dick phrases set in the font,
// and a QR code with its link. Drawn black on white, then forced to pure 1-bit so the preview is what prints.

(function () {
  const DPM = 8;
  const PAPER_DOTS = 576;
  const UI = 'Helvetica, Arial, "Liberation Sans", sans-serif';

  function rngFrom(seed) {             // mulberry32
    let a = seed | 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const scratch = document.createElement('canvas').getContext('2d');

  function wrap(text, maxW) {
    const out = [];
    let line = '';
    for (const w of text.split(/\s+/).filter(Boolean)) {
      const t = line ? line + ' ' + w : w;
      if (line && scratch.measureText(t).width > maxW) { out.push(line); line = w; } else line = t;
    }
    if (line) out.push(line);
    return out;
  }

  // Largest size (<= max) at which `text` fits on one line of width w.
  function fitSize(text, family, w, max, min) {
    let size = max;
    for (; size > min; size -= 2) {
      scratch.font = `${size}px ${family}`;
      if (scratch.measureText(text).width <= w) break;
    }
    return size;
  }

  // Characters the font lacks are replaced where a close stand-in exists, otherwise dropped.
  const SWAPS = { '\u2018': "'", '\u2019': "'", '\u201C': '"', '\u201D': '"', '\u2013': '-', '\u2014': '-', '\u2026': '...', '\u00A0': ' ' };
  function makeSanitizer(has) {
    if (!has) return t => t;
    const ok = ch => ch === ' ' || has(ch.codePointAt(0));
    function sub(ch) {
      if (ok(ch)) return ch;
      const cands = [SWAPS[ch], ch.toLowerCase(), ch.toUpperCase(), ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '')];
      for (const c of cands) if (c && c !== ch && [...c].every(ok)) return c;
      return '';
    }
    return t => [...t].map(sub).join('').replace(/\s+/g, ' ').trim();
  }

  // pick n phrases at random without repeats (seeded)
  function pickPhrases(all, n, rng) {
    const pool = all.slice(), out = [];
    while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
    return out;
  }

  function drawQR(ctx, text, x, y, size) {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    const mod = Math.max(2, Math.floor(size / (n + 4)));
    const total = (n + 4) * mod;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) ctx.fillRect(x + (c + 2) * mod, y + (r + 2) * mod, mod, mod);
    }
    return total;
  }

  // st: {family, fontName, foundry, url, phrases[], count, base, alphabet, showGlyph, tailMm}
  function layoutSpecimen(st, seed) {
    const M = 28;                                   // side margin in dots
    const W = PAPER_DOTS, IW = W - 2 * M;
    const rng = rngFrom(seed);
    const fam = `"${st.family}", ${UI}`;
    const clean = makeSanitizer(st.has);
    const ops = [];                                 // drawing instructions, resolved once height is known
    let y = 24;

    // foundry line
    const fSize = 26;
    ops.push({ t: 'text', y, font: `700 ${fSize}px ${UI}`, text: st.foundry.toUpperCase(), x: M, spacing: 5 });
    y += fSize + 14;
    ops.push({ t: 'rule', y, w: 3 });
    y += 26;

    // font name, fitted to one line, wrapped to two when it would be tiny
    const name = clean(st.fontName) || st.fontName;   // if the font has none of its own letters, the title falls back to the UI face
    let nsize = fitSize(name, fam, IW, 120, 20);
    if (nsize < 64 && name.includes(' ')) {
      const words = name.split(' ');
      const half = Math.ceil(words.length / 2);
      const lines = [words.slice(0, half).join(' '), words.slice(half).join(' ')];
      nsize = Math.min(...lines.map(l => fitSize(l, fam, IW, 120, 20)));
      for (const l of lines) { ops.push({ t: 'text', y, font: `${nsize}px ${fam}`, text: l, x: M }); y += Math.round(nsize * 1.15); }
    } else {
      ops.push({ t: 'text', y, font: `${nsize}px ${fam}`, text: name, x: M });
      y += Math.round(nsize * 1.15);
    }
    y += 14;

    // glyph showcase
    if (st.showGlyph && clean('Aa Gg Rr &?')) {
      const g = clean('Aa Gg Rr &?');
      const gs = fitSize(g, fam, IW, 150, 40);
      ops.push({ t: 'text', y, font: `${gs}px ${fam}`, text: g, x: M });
      y += Math.round(gs * 1.2) + 10;
    }

    ops.push({ t: 'rule', y, w: 1 });
    y += 22;

    // alphabet + figures
    if (st.alphabet && clean('ABCabc')) {
      const asz = 38;
      scratch.font = `${asz}px ${fam}`;
      const lines = wrap(clean('ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz 0123456789 .,;:!?&@()'), IW);
      for (const l of lines) { ops.push({ t: 'text', y, font: `${asz}px ${fam}`, text: l, x: M }); y += Math.round(asz * 1.2); }
      y += 12;
      ops.push({ t: 'rule', y, w: 1 });
      y += 22;
    }

    // Moby-Dick phrases, biggest first
    const phrases = pickPhrases(st.phrases.map(clean).filter(p => /\p{L}/u.test(p)), st.count, rng);
    const steps = [1, 0.7, 0.52, 0.4];
    phrases.forEach((p, i) => {
      const size = Math.max(20, Math.round(st.base * steps[Math.min(i, 3)]));
      scratch.font = `${size}px ${fam}`;
      const lh = Math.round(size * 1.18);
      for (const l of wrap(p, IW)) { ops.push({ t: 'text', y, font: `${size}px ${fam}`, text: l, x: M }); y += lh; }
      y += Math.round(size * 0.45);
    });
    ops.push({ t: 'text', y, font: `italic 22px ${UI}`, text: '— Herman Melville, Moby-Dick (1851)', x: M });
    y += 22 + 22;

    ops.push({ t: 'rule', y, w: 3 });
    y += 24;

    // QR + link
    const qrSize = 210;
    ops.push({ t: 'qr', y, x: M, size: qrSize });
    const tx = M + qrSize + 22, tw = W - M - tx;
    let ty = y + 30;
    for (const [txt, font, lh] of [['Download', `700 30px ${UI}`, 36], ['& more info', `30px ${UI}`, 36]]) {
      ops.push({ t: 'text', y: ty, font: txt === 'Download' ? font : font, text: txt, x: tx }); ty += lh;
    }
    ty += 8;
    scratch.font = `22px ${UI}`;
    const shown = st.url.replace(/^https?:\/\//, '');
    const urlLines = [];
    let cur = '';
    for (const part of shown.match(/[^\/]+\/?|\//g) || []) {   // URLs have no spaces: break after slashes, by width
      if (scratch.measureText(cur + part).width > tw && cur) { urlLines.push(cur); cur = part; } else cur += part;
    }
    if (cur) urlLines.push(cur);
    for (const l of urlLines.slice(0, 5)) { ops.push({ t: 'text', y: ty, font: `22px ${UI}`, text: l, x: tx }); ty += 27; }
    y += qrSize + 20;

    const H = y;
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#000'; ctx.textBaseline = 'top';
    for (const o of ops) {
      if (o.t === 'rule') ctx.fillRect(M, o.y, IW, o.w);
      else if (o.t === 'qr') drawQR(ctx, st.url, o.x, o.y, o.size);
      else {
        ctx.font = o.font;
        if (o.spacing && 'letterSpacing' in ctx) ctx.letterSpacing = o.spacing + 'px';
        ctx.fillText(o.text, o.x, o.y);
        if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
      }
    }
    binarize(canvas);
    return { canvas, rows: H, phrases };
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

  // canvas -> 576-wide 1-bit raster (MSB = leftmost dot), with a blank tail so the cut stays clear of the print
  function toRaster(src, tailDots) {
    const out = document.createElement('canvas');
    out.width = PAPER_DOTS; out.height = src.height + tailDots;
    const oc = out.getContext('2d');
    oc.fillStyle = '#fff'; oc.fillRect(0, 0, out.width, out.height);
    oc.drawImage(src, 0, 0);
    const px = oc.getImageData(0, 0, out.width, out.height).data;
    const bpr = PAPER_DOTS / 8, bytes = new Uint8Array(bpr * out.height);
    for (let y = 0; y < out.height; y++) for (let x = 0; x < PAPER_DOTS; x++) {
      if (px[(y * PAPER_DOTS + x) * 4] < 128) bytes[y * bpr + (x >> 3)] |= 0x80 >> (x & 7);
    }
    return { width: PAPER_DOTS, height: out.height, bytes };
  }

  window.SpecimenEngine = { DPM, PAPER_DOTS, layoutSpecimen, toRaster };
})();
