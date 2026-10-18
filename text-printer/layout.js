// Text layout for the Epson TM-T20III (80 mm, 203 dpi, 576 dots across).
// Metrics must match FONTS / PAGE_PAD / FOOTER_PITCH in ../server.py.
const FONTS = { A: { w: 12, h: 24, pitch: 30 }, B: { w: 9, h: 17, pitch: 22 } };
const DOTS = 576, PAD = 16, FOOTER_PITCH = 30, DOTS_PER_MM = 8;

function normalize(text) {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[–—―]/g, '-')
    .replace(/…/g, '...')
    .replace(/[   ]/g, ' ')
    .replace(/\t/g, '    ');
}

// Wrap one source line to `cols` characters, breaking on spaces and hard-splitting long words.
function wrapLine(line, cols) {
  line = line.replace(/\s+$/, '');
  if (line.length <= cols) return [line];
  const indent = (line.match(/^ */)[0]).slice(0, Math.max(0, cols - 1));
  const out = [];
  let cur = indent;
  for (let word of line.trim().split(/ +/)) {
    while (word.length > cols - indent.length) {           // word longer than a line
      if (cur.trim()) { out.push(cur); cur = indent; }
      const room = cols - indent.length;
      out.push(indent + word.slice(0, room));
      word = word.slice(room);
    }
    if (!cur.trim()) cur = indent + word;
    else if (cur.length + 1 + word.length <= cols) cur += ' ' + word;
    else { out.push(cur); cur = indent + word; }
  }
  if (cur.trim()) out.push(cur);
  return out.length ? out : [''];
}

// -> [{ lines: [...wrapped lines], gap: blank source lines before it }]
function toParagraphs(text, cols) {
  const paras = [];
  let gap = 0, cur = null;
  for (const src of normalize(text).split('\n')) {
    if (!src.trim()) {
      cur = null;
      gap++;
    } else {
      if (!cur) { cur = { lines: [], gap: paras.length ? gap : 0 }; paras.push(cur); gap = 0; }
      cur.lines.push(...wrapLine(src, cols));
    }
  }
  return paras;
}

// Fill pages of `L` lines. With `avoid`, never leave a paragraph's first line alone at the
// bottom of a page (orphan) or its last line alone at the top of the next (widow).
function paginate(paras, L, avoid) {
  const pages = [[]];
  const page = () => pages[pages.length - 1];
  const newPage = () => pages.push([]);
  for (const p of paras) {
    let rest = p.lines.slice();
    let gap = p.gap;
    while (rest.length) {
      const empty = page().length === 0;
      if (empty) gap = 0;
      const room = L - page().length - gap;
      if (rest.length <= room) {
        page().push(...Array(gap).fill(''), ...rest);
        break;
      }
      let k = Math.max(room, 0);
      if (avoid && !empty) {
        if (k < 2) { newPage(); continue; }                 // orphan: move whole paragraph
        if (rest.length - k === 1) k--;                      // widow: pull one more line over
        if (k < 2) { newPage(); continue; }
      } else if (avoid && rest.length - k === 1 && k > 2) {
        k--;                                                 // widow on an otherwise empty page
      }
      if (k < 1) { if (empty) k = 1; else { newPage(); continue; } }
      page().push(...Array(gap).fill(''), ...rest.slice(0, k));
      rest = rest.slice(k);
      gap = 0;
      newPage();
    }
  }
  while (pages.length > 1 && !pages[pages.length - 1].length) pages.pop();
  return pages;
}

const FOOTER_FORMATS = {
  dash: (n) => `- ${n} -`,
  slash: (n, t) => `${n} / ${t}`,
  word: (n, t) => `Page ${n} of ${t}`,
};

// opts: { font: 'A'|'B', size: 1-8, mode: 'continuous'|'pages', pageMm, numbers, format, avoid }
// -> { cols, pitch, linesPerPage, pages: [{ lines, footer, rows }], error }
function layout(text, opts) {
  const f = FONTS[opts.font];
  const cols = Math.floor(DOTS / (f.w * opts.size));
  const pitch = f.pitch * opts.size;
  const paras = toParagraphs(text, cols);
  if (!paras.length) return { cols, pitch, linesPerPage: 0, pages: [], error: null };
  if (opts.mode === 'continuous') {
    const lines = [];
    paras.forEach((p, i) => { if (i) lines.push(...Array(p.gap).fill('')); lines.push(...p.lines); });
    return { cols, pitch, linesPerPage: lines.length, pages: [{ lines, footer: null, rows: null }], error: null };
  }
  const rows = Math.round(opts.pageMm * DOTS_PER_MM);
  const reserve = 2 * PAD + (opts.numbers ? FOOTER_PITCH : 0);
  const L = Math.floor((rows - reserve) / pitch);
  if (L < 1) return { cols, pitch, linesPerPage: 0, pages: [], error: 'Page is too short for this text size.' };
  const pages = paginate(paras, L, opts.avoid);
  const fmt = FOOTER_FORMATS[opts.format] || FOOTER_FORMATS.slash;
  return {
    cols, pitch, linesPerPage: L, error: null,
    pages: pages.map((lines, i) => ({ lines, rows, footer: opts.numbers ? fmt(i + 1, pages.length) : null })),
  };
}

if (typeof module !== 'undefined') module.exports = { layout, paginate, toParagraphs, wrapLine, FONTS, DOTS, PAD, FOOTER_PITCH };
