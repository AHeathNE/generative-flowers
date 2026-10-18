// Censorship bars and glyph replacement, applied to the text before layout so the preview
// and the printed job match. A barred word is replaced by block characters here, so the
// original letters are never sent to the printer.
const CP437_HIGH = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■';
const BAR_CHARS = ['█', '▓', '▒', '░'];
const MARK = '';                       // private-use placeholder for a barred character
const WORD_RE = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;

// Same fallback the server uses: keep PC437 glyphs, strip accents, else '?'.
function printable(ch) {
  const c = ch.codePointAt(0);
  if (ch === '\n' || (c >= 0x20 && c <= 0x7e) || CP437_HIGH.includes(ch)) return ch;
  const base = ch.normalize('NFKD').replace(/[^\x20-\x7e]/g, '');
  return base || '?';
}

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// "a -> @", "e → 3", "ph => f" (one per line). A line that is only "x" maps nothing.
function parseRules(src) {
  const rules = [];
  for (const line of src.split('\n')) {
    const m = line.match(/^(.*?)\s*(?:->|→|=>)\s*(.*)$/);
    if (!m || !m[1]) continue;
    const from = m[1].replace(/\\s/g, ' ');
    if (from.includes(MARK)) continue;
    rules.push([from, m[2].replace(/\\s/g, ' ')]);
  }
  return rules;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function applyRules(text, rules, caseSensitive) {
  if (!rules.length) return text;
  const map = new Map(rules.map(([f, t]) => [caseSensitive ? f : f.toLowerCase(), t]));
  const keys = [...map.keys()].sort((a, b) => b.length - a.length);
  const re = new RegExp(keys.map(escapeRe).join('|'), caseSensitive ? 'gu' : 'giu');
  return text.replace(re, (m) => map.get(caseSensitive ? m : m.toLowerCase()));
}

let tagCache = { text: null, terms: [] };
function tagTerms(text, nlpLib) {
  if (tagCache.text === text) return tagCache.terms;
  const lib = nlpLib || (typeof nlp !== 'undefined' ? nlp : null);
  const terms = [];
  // A bare number ("2 And the earth…", a verse number) hides the sentence start, so "And" looks
  // like a proper noun. Turn it into a full stop of the same length so offsets stay valid.
  const tagText = text.replace(/(^|\s)(\d+)(?=\s)/g, (m, a, d) => a + '.' + ' '.repeat(d.length - 1));
  if (lib) for (const sent of lib(tagText).json({ offset: true })) for (const w of sent.terms) terms.push({ start: w.offset.start, length: w.offset.length, tags: w.tags });
  tagCache = { text, terms };
  return terms;
}

// cfg: { words, never, randomPct, seed, join, bar, rules, caseSensitive, pos: { verbs, proper, nouns, adjectives, aux } }
// -> { text, barred (word count), replaced (rule count) }
function transform(raw, cfg) {
  const norm = typeof normalize === 'function' ? normalize(raw) : raw.replace(/\r\n?/g, '\n');
  // 1. explicit [[ ... ]] marks -> clean text + flags
  let clean = '';
  const flags = [];
  let inside = false;
  for (let i = 0; i < norm.length; i++) {
    if (norm.startsWith('[[', i) && !inside && norm.indexOf(']]', i + 2) !== -1) { inside = true; i++; continue; }
    if (norm.startsWith(']]', i) && inside) { inside = false; i++; continue; }
    clean += norm[i]; flags.push(inside && norm[i] !== '\n');
  }
  const manual = flags.slice();                    // explicit [[ ]] marks always stay
  const mark = (a, b) => { for (let i = a; i < b; i++) if (clean[i] !== '\n') flags[i] = true; };
  // 2. word / phrase list
  const terms = (cfg.words || '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const t of terms) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(t).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'giu');
    for (const m of clean.matchAll(re)) mark(m.index, m.index + m[0].length);
  }
  // 3. random words
  if (cfg.randomPct > 0) {
    const rnd = mulberry32(cfg.seed | 0);
    for (const m of clean.matchAll(WORD_RE)) if (rnd() * 100 < cfg.randomPct) mark(m.index, m.index + m[0].length);
  }
  // 3b. part of speech (compromise): verbs, proper nouns, adjectives
  const pos = cfg.pos || {};
  if (pos.verbs || pos.proper || pos.adjectives || pos.nouns) {
    for (const t of tagTerms(clean, cfg.nlp)) {
      const tags = t.tags;
      const hit = (pos.verbs && tags.includes('Verb') && (pos.aux || !(tags.includes('Auxiliary') || tags.includes('Copula'))))
        || (pos.proper && tags.includes('ProperNoun'))
        || (pos.nouns && tags.includes('Noun') && !tags.includes('ProperNoun'))
        || (pos.adjectives && tags.includes('Adjective'));
      if (hit) mark(t.start, t.start + t.length);
    }
  }
  // 3c. never-bar list: keeps words visible unless they were marked by hand with [[ ]]
  for (const t of (cfg.never || '').split(',').map((x) => x.trim()).filter(Boolean)) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(t).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'giu');
    for (const m of clean.matchAll(re)) for (let i = m.index; i < m.index + m[0].length; i++) if (!manual[i]) flags[i] = false;
  }
  // 4. join neighbouring barred words into one bar, or keep the gaps open
  for (let i = 0; i < clean.length; i++) {
    if (clean[i] !== ' ') continue;
    if (!cfg.join) { flags[i] = false; continue; }
    let j = i; while (clean[j] === ' ') j++;
    if (i > 0 && flags[i - 1] && flags[j]) for (let k = i; k < j; k++) flags[k] = true;
    i = j - 1;
  }
  // 5. rules on unbarred text only, then bars
  let marked = '';
  for (let i = 0; i < clean.length; i++) marked += flags[i] ? MARK : clean[i];
  const rules = parseRules(cfg.rules || '');
  const parts = marked.split(new RegExp(`(${MARK}+)`));
  let replaced = 0;
  const out = parts.map((p, i) => {
    if (i % 2) return p;
    const r = applyRules(p, rules, cfg.caseSensitive);
    if (r !== p) replaced++;
    return r;
  }).join('');
  const bar = cfg.bar || '█';
  const barredWords = [...marked.replace(new RegExp(MARK, 'g'), 'X').matchAll(/X+/g)].length;
  const text = [...out].map((ch) => (ch === MARK ? bar : printable(ch))).join('');
  return { text, barred: barredWords, replaced };
}

if (typeof module !== 'undefined') module.exports = { transform, parseRules, printable, CP437_HIGH, BAR_CHARS };
