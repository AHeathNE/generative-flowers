// Haiku engine for Moby-Dick, built on RiTa (rita.min.js, GPL-3.0).
//   HaikuEngine.load(onStatus)            reads moby.txt, counts every word's syllables
//   HaikuEngine.found(seed, {sea})        three runs of consecutive words from the book: 5 / 7 / 5 syllables
//   await HaikuEngine.remix(seed, {sea})  new 5 / 7 / 5 lines from a RiTa Markov chain trained on the book
//   HaikuEngine.count(text)               syllables in any line
// Both return { lines: [3 strings], meta: { mode, credit, chapter } }.
const HaikuEngine = (() => {
  const TARGETS = [5, 7, 5];
  const SEA = new Set(('whale whales sea seas ocean oceans ship ships wave waves white water waters deep boat boats harpoon ' +
    'harpoons spout spouting blood sail sails sailor sailors mast ahab ishmael queequeg pequod leviathan fish foam gale storm ' +
    'tide shore surf spray shark sharks keel deck bow stern lance oar oars captain moon night wind winds sky horizon island ' +
    'whaleman whalemen sperm cachalot squid').split(' '));
  // a line that stops on one of these feels cut off
  const WEAK = new Set(('a an the of to in on at by for with from and or but nor so yet that which who whom whose as if than his ' +
    'her their its my our your this these those is are was were be been am it he she they we i me him them us not no there then ' +
    'when while where what how like upon into over under through about between against would could should will shall might may ' +
    'can do did does have has had had very all some any each every one such more most').split(' '));
  const NOT_END = new Set(['mr', 'mrs', 'st', 'dr', 'messrs']);

  let toks = null, model = null, sylCache = new Map();

  function setSilent() { try { RiTa.SILENT = true; RiTa.SILENCE_LTS = true; } catch (_) {} }

  // syllables in one word (core: lower-case letters, apostrophes, hyphens)
  function syl(core) {
    let n = sylCache.get(core);
    if (n !== undefined) return n;
    n = 0;
    for (const part of core.split('-')) {
      if (!part) continue;
      let s = '';
      try { s = RiTa.syllables(part); } catch (_) {}
      n += s ? s.split(/[\/ ]/).filter(Boolean).length : 1;
    }
    if (n < 1) n = 1;
    sylCache.set(core, n);
    return n;
  }

  // one raw whitespace-separated piece -> token, or null when it is only punctuation
  function mkTok(raw) {
    let t = raw.replace(/^[‘'"(\[]+/, '').replace(/([.,;:!?])[’'")\]]+$/, '$1').replace(/[)\]]+$/, '');
    if (!/[A-Za-z]/.test(t)) return null;
    const core = t.toLowerCase().replace(/[^a-z'’\-]/g, '').replace(/^[-'’]+|[-'’]+$/g, '');
    if (!core) return null;
    const bad = /\d/.test(t);                                      // numerals: no syllable count we can trust
    let e = 0;
    if (/[.!?]$/.test(t)) e = NOT_END.has(core) ? 0 : 2;
    else if (/[,;:—\-]$/.test(t)) e = 1;
    return { text: t, core: core.replace(/’/g, "'"), e, s: bad ? -1 : 0 };
  }

  // a run of text -> tokens; a lone dash or quote mark joins the word before it
  function tokenize(str) {
    const out = [];
    for (const raw of str.replace(/[“”]/g, '').replace(/—/g, '— ').split(/\s+/)) {
      if (!raw) continue;
      const t = mkTok(raw);
      if (t) out.push(t);
      else if (out.length) { const p = out[out.length - 1]; p.text += raw; if (/[—\-,;:]/.test(raw) && !p.e) p.e = 1; }
    }
    return out;
  }

  const lineText = (ts) => ts.map(t => t.text).join(' ').replace(/—\s+(?=\S)/g, '—');

  function fillSyl(t) { if (t.s === 0) t.s = syl(t.core); return t.s; }

  function rngFor(seed) {                                           // mulberry32
    let a = (seed >>> 0) || 1;
    return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  const seaBonus = (ts, on) => on ? Math.min(3, ts.reduce((n, t) => n + (SEA.has(t.core) ? 0.8 : 0), 0)) : 0;

  // shouting (stage directions, headings) and half-open brackets read badly as poetry
  function oddities(ts) {
    let pen = 0;
    for (const t of ts) if (t.core.length > 2 && t.text.replace(/[^A-Za-z]/g, '') === t.text.replace(/[^A-Za-z]/g, '').toUpperCase()) pen += 3;
    const txt = ts.map(t => t.text).join(' ');
    if ((txt.match(/\(/g) || []).length !== (txt.match(/\)/g) || []).length) pen += 2;
    return pen;
  }

  // how natural it is for a line to end on this token (idx 0 = line 1, 1 = line 2, 2 = line 3)
  function endScore(t, idx, boundary) {
    const e = boundary ? 2 : t.e, weak = WEAK.has(t.core);
    if (idx === 2) return (e === 2 ? 4 : e === 1 ? 1 : -3) - (weak ? 3 : 0);
    return (e === 2 ? 3 : e === 1 ? 2 : 0) - (weak ? 3 : 0);
  }

  async function load(onStatus) {
    setSilent();
    const say = (m) => { if (onStatus) onStatus(m); };
    say('Loading Moby-Dick…');
    const raw = (await (await fetch('moby.txt')).text()).replace(/\r/g, '');
    const starts = [...raw.matchAll(/^CHAPTER 1\. Loomings\./gm)];   // the second one is the chapter itself (the first is the contents)
    const from = starts.length > 1 ? starts[1].index : starts[0].index;
    const to = raw.indexOf('*** END OF THE PROJECT GUTENBERG');
    const body = raw.slice(from, to < 0 ? undefined : to).replace(/_/g, '');
    toks = [];
    const paras = [];
    let chapter = { n: 1, title: 'Loomings' };
    for (const p of body.split(/\n\s*\n/)) {
      const para = p.replace(/\s+/g, ' ').trim();
      if (!para) continue;
      let m = para.match(/^CHAPTER (\d+)\. (.+?)\.?$/);
      if (m) { chapter = { n: +m[1], title: m[2].replace(/\.$/, '') }; continue; }
      if (/^Epilogue$/i.test(para)) { chapter = { n: 0, title: 'Epilogue' }; continue; }
      const ts = tokenize(para);
      if (!ts.length) continue;
      ts[0].para = true;
      for (const t of ts) t.ch = chapter;
      toks.push(...ts);
      paras.push(para.replace(/[“”]/g, ''));
    }
    // syllable counts, a slice at a time so the page stays alive
    const uniq = [...new Set(toks.filter(t => t.s === 0).map(t => t.core))];
    for (let i = 0; i < uniq.length; i++) {
      syl(uniq[i]);
      if (i % 1500 === 0) { say(`Counting syllables… ${Math.round(i / uniq.length * 100)}%`); await new Promise(r => setTimeout(r)); }
    }
    for (const t of toks) fillSyl(t);
    HaikuEngine._text = paras.join(' ');
    say(`${toks.length.toLocaleString()} words ready`);
    return toks.length;
  }

  function found(seed, o = {}) {
    if (!toks) throw new Error('book not loaded');
    const rnd = rngFor(seed), n = toks.length, cands = [];
    for (let tries = 0; tries < 6000 && cands.length < 400; tries++) {
      let pos = Math.floor(rnd() * (n - 40));
      let score = 0;
      const prev = toks[pos - 1];
      if (toks[pos].para || (prev && prev.e === 2)) score += 3; else if (prev && prev.e === 1) score += 1;
      const lines = [];
      let ok = true;
      for (let li = 0; li < 3 && ok; li++) {
        let acc = 0, j = pos;
        while (acc < TARGETS[li] && j < n) { if (toks[j].s < 0 || toks[j].ch !== toks[pos].ch) { ok = false; break; } acc += toks[j].s; j++; }
        if (!ok || acc !== TARGETS[li]) { ok = false; break; }
        const ts = toks.slice(pos, j);
        for (let k = 1; k < ts.length; k++) { if (ts[k].para) score -= 4; else if (ts[k - 1].e === 2) score -= 2; }
        const next = toks[j];
        score += endScore(ts[ts.length - 1], li, next && next.para) + seaBonus(ts, o.sea) - oddities(ts);
        lines.push(ts);
        pos = j;
      }
      if (ok) cands.push({ score, lines });
    }
    if (!cands.length) throw new Error('no haiku found');
    cands.sort((a, b) => b.score - a.score);
    const pick = cands[Math.floor(rnd() * Math.min(8, cands.length))];
    const ch = pick.lines[0][0].ch;
    const where = ch.n ? `ch. ${ch.n}, “${ch.title}”` : 'the Epilogue';
    return { lines: pick.lines.map(lineText), meta: { mode: 'found', chapter: ch, credit: `Haiku found in Moby-Dick, ${where}` } };
  }

  async function train() {
    if (model) return;
    model = RiTa.markov(3);
    model.addText(HaikuEngine._text);
  }

  // Best 5 / 7 / 5 line that is the start of one of the Markov sentences. dropSeed: the two words that
  // were passed as seed (RiTa repeats them at the start of its output).
  function bestPrefix(sentences, idx, o, dropSeed) {
    let best = null;
    for (const s of sentences) {
      let ts = tokenize(s);
      if (dropSeed && ts.length > 2 && ts[0].core === dropSeed[0] && ts[1].core === dropSeed[1]) ts = ts.slice(2);
      let acc = 0, j = 0;
      while (j < ts.length && acc < TARGETS[idx]) { if (fillSyl(ts[j]) < 0) { acc = -1; break; } acc += ts[j].s; j++; }
      if (acc !== TARGETS[idx]) continue;
      const line = ts.slice(0, j);
      const score = endScore(line[j - 1], idx, j === ts.length) + seaBonus(line, o.sea) - oddities(line) + Math.random() * 0.01;
      if (!best || score > best.score) best = { score, line };
    }
    return best;
  }

  // up to k Markov sentences, optionally continuing from a two-word seed; RiTa throws when it cannot
  // satisfy the options, so each one is its own attempt
  function gen(k, seedText) {
    const out = [];
    for (let i = 0; i < k * 2 && out.length < k; i++) {
      try {
        const opts = { minLength: 4, maxLength: 22 };
        if (seedText) opts.seed = seedText;
        out.push(model.generate(opts));
      } catch (_) { if (seedText && i > 3) break; }
    }
    return out;
  }

  async function remix(seed, o = {}) {
    if (!toks) throw new Error('book not loaded');
    await train();
    RiTa.randomSeed(seed);
    const lines = [];
    let seedWords = null;
    for (let idx = 0; idx < 3; idx++) {
      let best = null;
      for (let attempt = 0; attempt < 6 && !best; attempt++) {
        const useSeed = seedWords && attempt < 4;
        const sentences = gen(24, useSeed ? seedWords.join(' ') : null);
        if (useSeed && !sentences.length) seedWords = null;
        best = bestPrefix(sentences, idx, o, useSeed && seedWords ? seedWords : null);
      }
      if (!best) throw new Error('could not build a line');
      lines.push(lineText(best.line));
      const last = best.line.slice(-2).map(t => t.core);
      seedWords = last.length === 2 ? last : null;
      await new Promise(r => setTimeout(r));
    }
    return { lines, meta: { mode: 'remix', credit: 'Haiku remixed from Moby-Dick (RiTa Markov chain)' } };
  }

  function count(text) {
    return tokenize(text).reduce((a, t) => a + (t.s < 0 ? 0 : fillSyl(t)), 0);
  }

  return { load, found, remix, count };
})();
