// Splitting a long text into books and roll-sized parts. Needs layout.js (../text-printer/).
const BOOK_GAP_LINES = 2;      // blank lines between books (matches the "\n\n\n" joiner)
const CUT_ALLOWANCE = 32;      // top + bottom pad dots per job (PAD * 2)

function titleCase(s) {
  return s.toLowerCase().replace(/[a-z]+/g, (w) => (/^[ivx]+$/.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)));
}

// A book starts at an ALL-CAPS line directly followed by "Chapter N" / "Caput N".
// -> { title, books: [{ name, text }] }; with no such headings the whole text is one book.
function parseBooks(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const heads = [];
  for (let i = 0; i < lines.length - 1; i++) {
    const s = lines[i].trim();
    if (/^[A-Z0-9][A-Z0-9 ()'.,-]*$/.test(s) && /[A-Z]{2}/.test(s) && /^(Chapter|Caput) \d+\s*$/.test(lines[i + 1])) heads.push(i);
  }
  if (!heads.length) return { title: '', books: [{ name: 'Whole text', text: text.trim() }] };
  const books = heads.map((h, k) => ({
    name: titleCase(lines[h].trim()),
    text: lines.slice(h, heads[k + 1] ?? lines.length).join('\n').trim(),
  }));
  return { title: lines.slice(0, heads[0]).join('\n').trim(), books };
}

const metersFor = (lines, pitch) => (lines * pitch + CUT_ALLOWANCE) / 8 / 1000;

// Wrapped line count of each book at this font/size.
function measureBooks(books, font, size) {
  return books.map((b) => layout(b.text, { font, size, mode: 'continuous' }).pages[0]?.lines.length || 0);
}

// Greedy: consecutive books per part, each part at most `maxMeters` of paper (a book longer
// than that gets a part of its own). -> [{ books: [indexes], lines, meters }]
function groupParts(lineCounts, pitch, maxMeters, titleLines) {
  const parts = [];
  let cur = null;
  lineCounts.forEach((n, i) => {
    if (cur) {
      const lines = cur.lines + BOOK_GAP_LINES + n;
      if (metersFor(lines, pitch) <= maxMeters) { cur.books.push(i); cur.lines = lines; return; }
    }
    cur = { books: [i], lines: titleLines + n };
    parts.push(cur);
  });
  parts.forEach((p) => { p.meters = metersFor(p.lines, pitch); });
  return parts;
}

// Fewest parts that fit in `maxMeters`, then the smallest limit that still gives that many,
// so the parts come out about the same size instead of one long and one stub.
function groupBalanced(lineCounts, pitch, maxMeters, titleLines) {
  const best = groupParts(lineCounts, pitch, maxMeters, titleLines);
  let lo = 0, hi = maxMeters;
  for (let i = 0; i < 25; i++) {
    const mid = (lo + hi) / 2;
    if (groupParts(lineCounts, pitch, mid, titleLines).length <= best.length) hi = mid; else lo = mid;
  }
  const out = groupParts(lineCounts, pitch, hi, titleLines);
  return out.length === best.length ? out : best;
}

// Part numbering styles for a title that is split over several parts, e.g. "Old Testament Pt 1".
const PART_LABELS = { pt: (n) => `Pt ${n}`, part: (n) => `Part ${n}`, partof: (n, t) => `Part ${n} of ${t}`, none: () => '' };

// The heading printed at the top of a part: a title (with the part number added only when the text is split into several parts),
// an optional subtitle (for example the translator) and an optional "Genesis to Judges" line.
// o: { title, subtitle, label ('pt'|'part'|'partof'|'none'), listBooks, center, cols, names, n, total } -> text ('' when there is nothing to print)
function partHeading(o) {
  const label = o.total > 1 ? (PART_LABELS[o.label] || PART_LABELS.pt)(o.n, o.total) : '';
  const title = (o.title || '').trim();
  const head = title ? [title, label].filter(Boolean).join(' ') : '';          // the part number belongs to a title: no title, no number
  const wrap = (t) => (typeof wrapLine === 'function' ? wrapLine(t, o.cols || 64) : [t]);
  let lines = [];
  if (head) lines.push(...wrap(head));
  if ((o.subtitle || '').trim()) lines.push(...wrap(o.subtitle.trim()));
  if (o.listBooks && o.names && o.names.length) lines.push(...wrap(o.names.length > 1 ? `${o.names[0]} to ${o.names[o.names.length - 1]}` : o.names[0]));
  if (o.center) lines = lines.map((l) => ' '.repeat(Math.max(0, Math.floor(((o.cols || 64) - l.length) / 2))) + l);
  return lines.join('\n');
}
function partText(books, title) {
  return (title ? title + '\n\n\n' : '') + books.map((b) => b.text).join('\n\n\n') + '\n';
}

if (typeof module !== 'undefined') module.exports = { parseBooks, measureBooks, groupParts, groupBalanced, partHeading, PART_LABELS, partText, metersFor, BOOK_GAP_LINES };
