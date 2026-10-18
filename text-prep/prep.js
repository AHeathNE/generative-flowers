// Cleanup passes for text that came from a PDF, OCR or the web. Pure functions, no DOM.
const PAGE_BREAK = '\u0001PB';
const CP437_HIGH = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■';

// Some PDFs (e.g. made with Prawn) label Mac Roman text as WinAnsi, so ’ comes out as Õ, — as Ñ, a
// space as Ê, ü as Ÿ… Turning each character back into its byte and reading it as Mac Roman repairs it.
const MAC_ROMAN_HIGH = 'ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»… ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ';
const CP1252_SPECIALS = '€�‚ƒ„…†‡ˆ‰Š‹Œ�Ž��‘’“”•–—˜™š›œ�žŸ';   // what bytes 0x80-0x9F look like when read as Windows-1252
function macFix(text) {
  let n = 0;
  const out = [...text].map((ch) => {
    const c = ch.codePointAt(0);
    let byte = -1;
    if (c >= 0x80 && c <= 0xff) byte = c;
    else { const i = CP1252_SPECIALS.indexOf(ch); if (i !== -1 && ch !== '\ufffd') byte = 0x80 + i; }
    if (byte < 0) return ch;
    n++;
    return MAC_ROMAN_HIGH[byte - 0x80];
  }).join('');
  return { text: out, count: n };
}
// "Looks Mac-encoded": many of the characters that curly quotes/dashes/NBSP turn into, and no real ones.
function looksMacEncoded(text) {
  const tell = (text.match(/[ÕÊÓÒÐÑ]/g) || []).length;
  const real = (text.match(/[\u2018\u2019\u201C\u201D\u2013\u2014\u00A0]/g) || []).length;
  return tell >= 5 && tell > real * 10;
}

const DEFAULTS = {
  macFix: 'auto',          // 'auto' | 'on' | 'off'
  pageNumbers: true,       // drop lines that are only a page number
  repeated: false,         // drop short lines repeated 3+ times (running headers/footers)
  footnotes: false,        // drop [12]-style markers
  dividers: true,          // ··· / *** / --- lines -> "* * *"
  join: 'smart',           // 'off' | 'join' | 'smart'
  mend: true,              // rejoin sentences broken by a page break or a photo
  ocr: false,              // text came from OCR: strip speck punctuation, fix "technol-~ ogy"
  sectionTitles: false,    // a short Title Case line on its own stays its own heading
  numberedHeadings: false, // "1. Title" inside a paragraph -> its own line
  dehyphenate: false,      // "exam-\nple" -> "example"
  whitespace: true,        // collapse spaces, trim, one blank line between paragraphs
  straighten: false,       // curly quotes, dashes, ellipsis -> plain
  printerSafe: false,      // convert characters the printer lacks
  rules: '',               // "find -> replace", one per line
  regex: false,
};

const isSentenceEnd = (s) => /[.!?:;"”’'»)\]…]\d{0,3}$/.test(s.trim());      // a footnote number after the full stop still counts
const isCaps = (s) => { const t = s.trim(); return t.length > 1 && t.length < 70 && /[A-Z]{2}/.test(t) && t === t.toUpperCase() && !/[a-z]/.test(t); };
// A section title: a short Title Case line with no ending punctuation, e.g. "Mimicry and Enchantment".
const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or', 'the', 'to', 'with', 'vs', 'versus', 'between', 'against']);
function titleish(s) {
  const t = s.trim();
  if (t.length < 4 || t.length > 70 || /[.,;:!?…)\]”’"']$/.test(t)) return false;
  const w = t.split(/\s+/);
  if (w.length < 2 || w.length > 9) return false;
  const cap = (x) => /^[A-Z“‘"(\d]/.test(x);
  return cap(w[0]) && cap(w[w.length - 1]) && w.every((x) => cap(x) || SMALL_WORDS.has(x.toLowerCase()));
}
const DIVIDER = /^\s*([·•*\-–—_=~.•]\s*){3,}$/;

function printable(ch) {
  const c = ch.codePointAt(0);
  if (ch === '\n' || (c >= 0x20 && c <= 0x7e) || CP437_HIGH.includes(ch)) return ch;
  const base = ch.normalize('NFKD').replace(/[^\x20-\x7e]/g, '');
  return base || '?';
}

function parseRules(src, regex) {
  const rules = [];
  for (const line of src.split('\n')) {
    const m = line.match(/^(.*?)\s*(?:->|→|=>)\s*(.*)$/);
    if (!m || !m[1]) continue;
    try {
      rules.push([regex ? new RegExp(m[1], 'g') : new RegExp(m[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), m[2].replace(/\\n/g, '\n')]);
    } catch { /* ignore a bad pattern */ }
  }
  return rules;
}

// -> { text, stats: { pageNumbers, repeated, footnotes, dividers, joined, mended, rules, unprintable: [[ch, count]] } }
function prep(input, options) {
  const o = { ...DEFAULTS, ...options };
  const st = { macFixed: 0, suspects: [], pageNumbers: 0, repeated: 0, footnotes: 0, dividers: 0, joined: 0, mended: 0, rules: 0, unprintable: [] };
  let src = input;
  if (o.macFix === 'on' || (o.macFix === 'auto' && looksMacEncoded(src))) { const f = macFix(src); src = f.text; st.macFixed = f.count; }
  let lines = src.replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/ /g, ' ').split('\n');

  // form feeds mark page breaks; keep them as marker lines for the mend step
  lines = lines.flatMap((l) => (l.includes('\f') ? l.split('\f').flatMap((p, i, a) => (i < a.length - 1 ? [p, PAGE_BREAK] : [p])) : [l]));

  // Running headers/footers repeated on every page but misread slightly differently by OCR
  // ("Marxism-Leninism Currents Today, 2021" / "Markism-Leninism Currents Today, 2021"): compare by letter pairs.
  if (o.repeated) {
    const pagesOf = [];                                   // [{ idx: line index, text }] for the first 3 / last 2 text lines per page
    let seg = [], segStart = 0;
    const flush = (end) => {
      const t = seg.filter((x) => x.text.trim()).map((x) => x);
      pagesOf.push([...t.slice(0, 3), ...t.slice(-2)].filter((x, i, a) => a.indexOf(x) === i));
      seg = [];
    };
    lines.forEach((l, i) => { if (l === PAGE_BREAK) flush(i); else seg.push({ idx: i, text: l }); });
    flush(lines.length);
    const norm = (t) => t.toLowerCase().replace(/[^a-z0-9]/g, '');
    const bigrams = (t) => { const m = new Map(); for (let i = 0; i < t.length - 1; i++) { const g = t.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); } return m; };
    const dice = (a, b) => { const A = bigrams(a), B = bigrams(b); let inter = 0; for (const [g, n] of A) inter += Math.min(n, B.get(g) || 0); return (a.length + b.length - 2) ? 2 * inter / (a.length + b.length - 2) : 0; };
    const need = Math.max(2, Math.ceil(0.4 * (pagesOf.length - 1)));
    const drop = new Set();
    if (pagesOf.length >= 3) {
      pagesOf.forEach((cands, p) => cands.forEach((c) => {
        const n = norm(c.text);
        if (n.length < 6 || c.text.trim().length > 70) return;
        let hits = 0;
        pagesOf.forEach((others, q) => { if (q !== p && others.some((m) => norm(m.text).length >= 6 && dice(n, norm(m.text)) >= 0.7)) hits++; });
        if (hits >= need) drop.add(c.idx);
      }));
    }
    if (drop.size) { st.repeated += drop.size; lines = lines.filter((l, i) => !drop.has(i)); }
  }

  if (o.pageNumbers) {
    const tot = new Map();                       // "01/09" markers: keep the most common total
    for (const l of lines) { const m = l.match(/^\s*\d{1,3}\s*\/\s*(\d{1,3})\s*$/); if (m) tot.set(m[1], (tot.get(m[1]) || 0) + 1); }
    const best = [...tot].sort((a, b) => b[1] - a[1])[0];
    const marker = best && best[1] >= 2 ? new RegExp('^\\s*\\d{1,3}\\s*/\\s*' + best[0] + '\\s*$') : null;
    // A lone small number in the middle of a page is a footnote number, not a page number: only numbers
    // next to a page break (or three digits+, or written "Page 3" / "- 3 -") are removed.
    const breaks = []; lines.forEach((l, i) => { if (l === PAGE_BREAK) breaks.push(i); });
    const nearBreak = (i) => i <= 3 || i >= lines.length - 4 || breaks.some((b) => Math.abs(b - i) <= 3);
    // Small numbers next to a page break are page numbers if they count up page by page (5, 6, 7…);
    // if they restart or jump around they are footnote numbers and stay.
    const nb = []; lines.forEach((l, i) => { const m = l.match(/^\s*(\d{1,2})\s*$/); if (m && nearBreak(i)) nb.push(+m[1]); });
    const countsUp = nb.length >= 2 && nb.every((v, i) => i === 0 || v === nb[i - 1] + 1 || v === nb[i - 1] + 2);
    lines = lines.filter((l, i) => {
      if (marker && marker.test(l)) { st.pageNumbers++; return false; }
      const lone = l.match(/^\s*(\d{1,4})\s*$/);
      if (lone && (lone[1].length >= 3 || +lone[1] >= 100 || !breaks.length || (nearBreak(i) && (countsUp || lone[1].length > 2)))) { st.pageNumbers++; return false; }
      if (/^\s*page\s+\d{1,4}\s*$/i.test(l) || /^\s*[-–—]\s*\d{1,4}\s*[-–—]\s*$/.test(l)) { st.pageNumbers++; return false; }
      return true;
    });
  }
  if (o.repeated) {
    const counts = new Map();
    for (const l of lines) { const t = l.trim(); if (t && t.length <= 60 && l !== PAGE_BREAK) counts.set(t, (counts.get(t) || 0) + 1); }
    lines = lines.filter((l) => {
      const t = l.trim();
      if (t && l !== PAGE_BREAK && (counts.get(t) || 0) >= 3 && !DIVIDER.test(t)) { st.repeated++; return false; }
      return true;
    });
  }
  if (o.footnotes) lines = lines.map((l) => l.replace(/\[\d{1,3}\]/g, () => { st.footnotes++; return ''; }));
  if (o.dividers) lines = lines.map((l) => { if (DIVIDER.test(l) && l.trim().length >= 3 && l !== PAGE_BREAK) { st.dividers++; return '* * *'; } return l; });

  // ---- blocks: paragraphs and standalone lines ----
  const blocks = [];                 // { kind: 'p'|'s', lines: [], pageBreakBefore }
  let cur = null, brk = false, pageNo = 1;
  const close = () => { cur = null; };
  const open = (kind) => { cur = { kind, lines: [], pageBreakBefore: brk, page: pageNo }; brk = false; blocks.push(cur); };
  // Indents are measured against the usual left margin. An indent that repeats (4+ times) is a
  // paragraph first-line indent; only unusual wide indents count as centred titles.
  const nonBlank = lines.filter((l) => l.trim() && l !== PAGE_BREAK);
  const ind = (l) => l.match(/^\s*/)[0].length;
  const hist = new Map();
  for (const l of nonBlank) if (l.trim().length >= 30) hist.set(ind(l), (hist.get(ind(l)) || 0) + 1);
  const base = [...hist].sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
  const indentCount = new Map();
  for (const l of nonBlank) indentCount.set(ind(l), (indentCount.get(ind(l)) || 0) + 1);
  const paraIndents = new Set([...indentCount].filter(([w, n]) => w - base >= 2 && w - base <= 24 && n >= 4).map(([w]) => w));
  let prevLine = '';
  for (let li = 0; li < lines.length; li++) {
    const raw = lines[li];
    if (raw === PAGE_BREAK) { brk = true; pageNo++; continue; }
    if (!raw.trim()) {
      if (cur && cur.kind === 'p' && cur.lines.length === 1 && /^\d{1,3}$/.test(cur.lines[0])) continue;   // a note number waits for its text
      close(); continue;
    }
    const line = raw.replace(/\s+$/, '');
    const indent = line.match(/^\s*/)[0].length - base;
    const isParaIndent = paraIndents.has(indent + base);
    let nextLine = ''; for (let k = li + 1; k < lines.length; k++) if (lines[k] !== PAGE_BREAK) { nextLine = lines[k]; break; }
    const isTitle = o.sectionTitles && o.join !== 'off' && titleish(line) && (!cur || isSentenceEnd(prevLine)) && !(cur && cur.kind === 'p' && /^\d{1,3}(\s|$)/.test(cur.lines[0])) && /^\s*[A-Z“"(\d]/.test(nextLine);
    const standalone = isTitle || o.join === 'smart' && (isCaps(line) || (indent >= 6 && !isParaIndent) || (/^\s*[—–]\s/.test(line) && line.trim().length < 60 && !(lines[li - 1] || '').trim().length && !(lines[li + 1] || '').trim().length)) || line.trim() === '* * *';
    if (o.join === 'off') {
      if (!cur) open('s');
      cur.lines.push(line);
    } else if (standalone) {
      if (!cur || cur.kind !== 's') open('s');
      cur.lines.push(line.trim());
    } else {
      const newPara = o.join === 'smart' && indent >= 2 && cur && cur.kind === 'p' && (isParaIndent || isSentenceEnd(prevLine));
      const noteNumber = /^\d{1,3}$/.test(line.trim());                   // a footnote number starts a note
      if (!cur || cur.kind !== 'p' || newPara || noteNumber) open('p');
      cur.lines.push(line.trim());
    }
    prevLine = line;
  }

  // ---- join wrapped lines inside paragraphs ----
  // A web address broken at a line end ("…documenta.d" / "e/frontend/…") is glued back together.
  const URL_TAIL = /(?:https?:\/\/|www\.)\S*$/i;
  const continuesUrl = (out, next) => {
    if (!URL_TAIL.test(out)) return false;
    const tok = next.split(/\s+/)[0];
    return /[\/=&?_#]/.test(tok) || /[\/_=&-]$/.test(out);
  };
  const hyphenFix = (l) => (o.ocr ? l.replace(/([A-Za-z])(?:-[~»¬=_]+|[~»¬=_]+-?)$/, '$1-') : l);   // "technol-~" -> "technol-"
  for (const b of blocks) {
    if (b.kind !== 'p') continue;
    b.lines = b.lines.map(hyphenFix);
    let out = b.lines[0];
    for (let i = 1; i < b.lines.length; i++) {
      const next = b.lines[i];
      if (continuesUrl(out, next)) { out += next; st.urls = (st.urls || 0) + 1; }
      else if (/[A-Za-z]-$/.test(out)) {
        if (o.dehyphenate && /^[a-z]/.test(next)) out = out.slice(0, -1) + next;
        else out += next;            // "Author-" + "God": keep the hyphen, no space
      } else out += ' ' + next;
      st.joined++;
    }
    // a space inside a web address within one line ("…/journal/vi ew/75")
    b.text = out.replace(/((?:https?:\/\/|www\.)\S*) ([a-z]{1,4}\/[\w.\/?=&%-]*)/gi, (m, u, rest) => { st.urls = (st.urls || 0) + 1; return u + rest; });
  }
  blocks.forEach((b) => { if (b.kind === 's') b.text = b.lines.join('\n'); });

  // ---- OCR leftovers: specks read as punctuation before a paragraph, and blocks that are only specks ----
  if (o.ocr) {
    blocks.forEach((b) => {
      if (b.kind === 'p' && b.text) b.text = b.text.replace(/^[^A-Za-z0-9(“"'\[]+/, '').replace(/^["'‘’“”]+(?=\s)/, '').trim();
      if (b.kind === 'p' && b.text && (b.text.match(/[A-Za-z]/g) || []).length < 3) b.text = '';
    });
  }

  // ---- photo captions: cut each caption out of the running text (it was printed under its photo) ----
  const imgs = (o.images || []).map((im) => ({ ...im }));
  const escRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (imgs.length && o.join !== 'off') {
    for (const im of imgs) {
      if (!im.caption) continue;
      const cap = st.macFixed ? macFix(im.caption).text : im.caption;
      const re = new RegExp(cap.trim().split(/\s+/).map(escRe).join('\\s+'));
      for (const b of blocks) {
        if (!b.text) continue;
        const m = re.exec(b.text);
        if (!m) continue;
        im.captionText = m[0].replace(/\s+/g, ' ');
        b.text = [b.text.slice(0, m.index).trim(), b.text.slice(m.index + m[0].length).trim()].filter(Boolean).join(' ');
        break;
      }
    }
  }

  // ---- mend sentences broken by a page break, by a photo, or by footnotes at the foot of the page ----
  // Footnote paragraphs ("3 See P. Bourdieu…") sit between the two halves of a sentence, so the repair looks
  // past them: the sentence is joined up and its notes stay after it.
  const isNote = (b) => b.kind === 'p' && /^\d{1,3}\s+[A-Z“‘"]/.test(b.text);
  const merged = [];
  let lastBody = -1;                                                         // index in merged of the last non-note paragraph
  for (const b of blocks) {
    if (b.kind === 'p' && !b.text) continue;                                  // emptied by a caption cut
    const last = lastBody >= 0 ? merged[lastBody] : null;
    const bothPara = last && last.kind === 'p' && b.kind === 'p' && !isNote(b);
    const newSection = bothPara && /^\d{1,2}\.\s+[A-Z(]/.test(b.text);                  // "4. Imperfect Cinema…" starts afresh
    // OCR puts blank lines inside sentences, so there any paragraph that stops short of a full stop is joined on
    const midSentence = bothPara && !isSentenceEnd(last.text) && (/^[a-z]/.test(b.text) || (o.ocr && !newSection));
    const skipped = lastBody >= 0 && lastBody < merged.length - 1;           // notes sit between the halves
    if (o.mend && o.join !== 'off' && bothPara && !newSection && (midSentence || (b.pageBreakBefore && (!isSentenceEnd(last.text) || /^[a-z]/.test(b.text))))
        && (!skipped || midSentence)) {
      last.text += /[A-Za-z]-$/.test(last.text) ? b.text : ' ' + b.text;
      st.mended++;
    } else {
      merged.push({ ...b });
      if (b.kind === 'p' && !isNote(b)) lastBody = merged.length - 1; else if (b.kind !== 'p') lastBody = -1;
    }
  }
  while (merged.length && merged[merged.length - 1].kind === 'p' && /^\d{1,3}$/.test(merged[merged.length - 1].text)) merged.pop();   // a stray last page number

  // ---- numbered headings: "1. Low Resolutions In one of…" -> own line (off by default) ----
  if (o.numberedHeadings && o.join !== 'off') {
    const STARTERS = new Set(['The', 'In', 'But', 'That', 'This', 'It', 'A', 'An', 'As', 'We', 'He', 'She', 'They', 'Its', 'There', 'These', 'Those',
      'When', 'While', 'If', 'Although', 'Since', 'Not', 'One', 'Some', 'What', 'Why', 'How', 'And', 'So', 'Yet']);
    const cands = [];                                                         // { block, start, afterNum, end, num }
    merged.forEach((b, bi) => {
      if (b.kind !== 'p') return;
      const re = /(^|[.!?:"”’)\]\d]\s+)(\d{1,2})\.\s+(?=[A-Z(])/g;
      let m;
      while ((m = re.exec(b.text))) {
        const start = m.index + m[1].length, afterNum = m.index + m[0].length;
        let end = -1, count = 0;
        const tokRe = /\S+/g; tokRe.lastIndex = afterNum;
        let t;
        while ((t = tokRe.exec(b.text)) && count < 12) {
          const word = t[0].replace(/^[("“]+|[.,;:!?)"”]+$/g, '');
          if (count > 0 && STARTERS.has(word)) { end = t.index; break; }
          if (/[?!]$/.test(t[0])) { end = t.index + t[0].length; break; }
          count++;
        }
        if (end > afterNum) cands.push({ bi, start, afterNum, end, num: +m[2] });
      }
    });
    let expected = 1;
    const accepted = cands.filter((c) => (c.num === expected ? (expected++, true) : false));
    if (accepted.length >= 2) {
      const byBlock = new Map();
      accepted.forEach((c) => byBlock.set(c.bi, [...(byBlock.get(c.bi) || []), c]));
      const out = [];
      merged.forEach((b, bi) => {
        const list = byBlock.get(bi);
        if (!list) { out.push(b); return; }
        let pos = 0;
        for (const c of list) {
          const before = b.text.slice(pos, c.start).trim();
          if (before) out.push({ kind: 'p', text: before, page: b.page });
          out.push({ kind: 's', text: b.text.slice(c.start, c.end).trim(), page: b.page });
          pos = c.end;
        }
        const rest = b.text.slice(pos).trim();
        if (rest) out.push({ kind: 'p', text: rest, page: b.page });
        st.headings = (st.headings || 0) + list.length;
      });
      merged.splice(0, merged.length, ...out);
    }
  }

  // ---- photo markers: after the paragraph holding the last lines above the photo; the caption follows ----
  // o.images = [{ id, page, y (top of the photo on its page), caption, above }]
  if (imgs.length && o.join !== 'off') {
    const flat = (t) => t.toLowerCase().replace(/[^a-z0-9]/g, '');
    const units = [];                                                         // { idx, id, blocks }
    for (const im of imgs) {
      let idx = -1;
      const key = im.above ? flat(im.above) : '';
      if (key.length >= 8) { const i = merged.findIndex((b) => b.kind === 'p' && flat(b.text).includes(key)); if (i >= 0) idx = i + 1; }
      if (idx < 0) { idx = merged.findIndex((b) => b.page >= im.page && b.page > 0); if (idx < 0) idx = merged.length; }
      const blocksOut = [{ kind: 's', text: `[[image ${im.id}]]`, page: 0 }];
      if (im.captionText) blocksOut.push({ kind: 'p', text: im.captionText, page: 0 });
      units.push({ idx, id: im.id, page: im.page || 0, y: im.y || 0, blocks: blocksOut });
      st.placed = (st.placed || 0) + 1;
    }
    units.sort((a, b) => b.idx - a.idx || b.page - a.page || b.y - a.y || b.id - a.id);   // same spot: top-to-bottom order
    for (const u of units) merged.splice(u.idx, 0, ...u.blocks);
  }
  let text = merged.map((b) => b.text).join(o.whitespace ? '\n\n' : '\n\n');
  if (o.join === 'off' && !o.whitespace) text = lines.filter((l) => l !== PAGE_BREAK).join('\n');

  if (o.whitespace) text = text.split('\n').map((l) => l.replace(/[ \t]{2,}/g, ' ').replace(/\s+$/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';

  if (o.straighten) {
    text = text.replace(/[‘’‚′]/g, "'").replace(/[“”„″]/g, '"')
      .replace(/[–—―]/g, '-').replace(/…/g, '...');
  }
  for (const [re, rep] of parseRules(o.rules, o.regex)) text = text.replace(re, (...m) => { st.rules++; return typeof rep === 'string' ? rep.replace(/\$(\d)/g, (_, n) => (o.regex ? m[+n] ?? '' : '$' + n)) : rep; });

  const sus = new Map();
  for (const w of text.match(/[A-Za-z]*[a-z][A-Z][A-Za-z]*|[A-Za-z]+\?[A-Za-z]+|[A-Za-z]*\uFFFD[A-Za-z]*/g) || []) sus.set(w, (sus.get(w) || 0) + 1);
  st.suspects = [...sus].filter(([w]) => !/^(Mc|Mac)[A-Z]/.test(w)).sort((a, b) => b[1] - a[1]).slice(0, 20);
  if (o.printerSafe) text = [...text].map(printable).join('');
  const bad = new Map();
  // the print apps already turn curly quotes, dashes and ellipses into plain characters
  const printerSees = text.replace(/[\u2018\u2019\u201A\u2032\u201C\u201D\u201E\u2033\u2013\u2014\u2015\u2026\u00A0\u2007\u202F]/g, '');
  for (const ch of printerSees) if (printable(ch) !== ch) bad.set(ch, (bad.get(ch) || 0) + 1);
  st.unprintable = [...bad].sort((a, b) => b[1] - a[1]);
  return { text, stats: st };
}

if (typeof module !== 'undefined') module.exports = { prep, DEFAULTS, printable };
