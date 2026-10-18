// Text + photo layout. Needs ../text-printer/layout.js (FONTS, DOTS, PAD, FOOTER_PITCH, toParagraphs, normalize).
// A photo is written [[image 3]] on its own line; a short paragraph right after it is its caption,
// and the two are kept together on one page.
const PHOTO_MARK = /^\s*\[\[image\s+(\d+)\]\]\s*$/i;
const SENTINEL = '';
const MAX_CAPTION_LINES = 4;

const weightOf = (l) => (typeof l === 'object' ? l.slots : 1);

// Tallest photo (dots) that still leaves room for a caption on a page of L lines.
function maxPhotoRows(L, pitch, continuous) {
  if (continuous) return 2300;
  return Math.max(pitch, (L - 1 - MAX_CAPTION_LINES) * pitch - 2 * PHOTO_PAD);
}

function paginateUnits(units, L, avoid) {
  const pages = [{ lines: [], w: 0 }];
  const page = () => pages[pages.length - 1];
  const newPage = () => pages.push({ lines: [], w: 0 });
  const blanks = (n) => Array(n).fill('');
  for (const u of units) {
    let rest = u.lines.slice(), gap = u.gap;
    if (u.keep) {
      const total = rest.reduce((s, l) => s + weightOf(l), 0);
      if (page().lines.length && page().w + gap + total > L) { newPage(); gap = 0; }
      if (!page().lines.length) gap = 0;
      page().lines.push(...blanks(gap), ...rest); page().w += gap + total;
      continue;
    }
    while (rest.length) {
      const empty = page().lines.length === 0;
      if (empty) gap = 0;
      const room = L - page().w - gap;
      if (rest.length <= room) { page().lines.push(...blanks(gap), ...rest); page().w += gap + rest.length; break; }
      let k = Math.max(room, 0);
      if (avoid && !empty) {
        if (k < 2) { newPage(); continue; }
        if (rest.length - k === 1) k--;
        if (k < 2) { newPage(); continue; }
      } else if (avoid && rest.length - k === 1 && k > 2) k--;
      if (k < 1) { if (empty) k = 1; else { newPage(); continue; } }
      page().lines.push(...blanks(gap), ...rest.slice(0, k)); page().w += gap + k;
      rest = rest.slice(k); gap = 0; newPage();
    }
  }
  while (pages.length > 1 && !pages[pages.length - 1].lines.length) pages.pop();
  return pages.map((p) => p.lines);
}

// opts: { font, size, mode, pageMm, numbers, format, avoid }
// getPhoto(id, maxRows) -> { rows, slots, canvas } or null. -> { cols, pitch, linesPerPage, pages, error, missing }
function layoutIllustrated(text, opts, getPhoto) {
  const f = FONTS[opts.font], cols = Math.floor(DOTS / (f.w * opts.size)), pitch = f.pitch * opts.size;
  const continuous = opts.mode === 'continuous';
  const rows = Math.round(opts.pageMm * DOTS_PER_MM);
  const reserve = 2 * PAD + (opts.numbers ? FOOTER_PITCH : 0);
  const L = continuous ? Infinity : Math.floor((rows - reserve) / pitch);
  if (!continuous && L < 1) return { cols, pitch, linesPerPage: 0, pages: [], error: 'Page is too short for this text size.', missing: 0 };

  // marker lines become their own one-line paragraphs
  const marked = normalize(text).split('\n').map((l) => { const m = l.match(PHOTO_MARK); return m ? `\n${SENTINEL}${m[1]}\n` : l; }).join('\n');
  const paras = toParagraphs(marked, cols);
  const units = [];
  let missing = 0;
  for (let i = 0; i < paras.length; i++) {
    const p = paras[i];
    if (p.lines.length === 1 && p.lines[0].startsWith(SENTINEL)) {
      const photo = getPhoto(+p.lines[0].slice(1), maxPhotoRows(L, pitch, continuous));
      if (!photo) { missing++; continue; }
      const unit = { lines: [{ img: +p.lines[0].slice(1), rows: photo.rows, slots: photo.slots, canvas: photo.canvas }], gap: Math.min(p.gap, 1), keep: true };
      const nxt = paras[i + 1];
      if (nxt && nxt.lines.length <= MAX_CAPTION_LINES && !(nxt.lines.length === 1 && nxt.lines[0].startsWith(SENTINEL))) {
        unit.lines.push(...nxt.lines); i++;                       // caption stays with its photo
      }
      units.push(unit);
    } else units.push({ lines: p.lines, gap: p.gap, keep: false });
  }
  if (!units.length) return { cols, pitch, linesPerPage: continuous ? 0 : L, pages: [], error: null, missing };
  if (continuous) {
    const lines = [];
    units.forEach((u, i) => { if (i) lines.push(...Array(u.gap).fill('')); lines.push(...u.lines); });
    return { cols, pitch, linesPerPage: 0, pages: [{ lines, footer: null, rows: null }], error: null, missing };
  }
  const fmt = (FOOTER_FORMATS[opts.format] || FOOTER_FORMATS.slash);
  const pages = paginateUnits(units, L, opts.avoid);
  return {
    cols, pitch, linesPerPage: L, error: null, missing,
    pages: pages.map((lines, i) => ({ lines, rows, footer: opts.numbers ? fmt(i + 1, pages.length) : null })),
  };
}
