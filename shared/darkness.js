// "Print darkness" control shared by all the printer apps: set once, remembered everywhere (one browser storage key).
// Slower print speed gives the thermal head longer on each dot, so strokes come out heavier (ESC/POS GS ( K 2 0 50 m;
// level 1 is the slowest, 0 the printer's default). On the new phenol-free paper a repeat test (each level printed 3 times in random
// order, scanned) measured the share of dark text pixels: default 10.9%, level 8 +7%, levels 2-6 all about +20%, level 1 +35%.
// So darkness stops improving below level 6 and only level 1 goes further; the menu offers the fastest level of each step.
// Solid black fills did not change, so this makes text and line work heavier, not blacks blacker. The older density steps
// (GS ( K 49) had no measurable effect on this paper. Bold text (ESC E 1) roughly doubles the dark pixels; use sparingly.
const DARKNESS_KEY = 'printer-darkness-v2';
const DARKNESS_STEPS = [['0', 'Normal'], ['8', 'A bit darker'], ['6', 'Darker'], ['1', 'Darkest']];   // value = speed level (1 is the slowest)
const DARKNESS_INK = { 0: 0, 8: 7, 6: 20, 1: 35 };            // measured % more dark text pixels than Normal

const DARKNESS_DEFAULT = '6';

// How fast the TM-T20III prints at each speed level, in mm of paper per second, measured by timing long runs of lines (the first
// ~100 lines (~6 KB) only fill the printer's input buffer, so only the settled rate counts; flat to within 1.5% over minutes):
//   text:  0 229.6 | 1 22.5 | 2 36.1 | 3 55.6 | 4 68.8 | 5 81.2 | 6 101.2 | 7 127.8 | 8 153.1
//   photo: 0 71.3  | 1 22.5 | 2 45.8 | 4 72.8 | 6 73.3 | 8 73.2   (images cap at about 73 mm/s; unmeasured levels use min(text, 73))
// Check: a 44 m New Testament at level 1 was predicted at 32.6 min and took 33.4 (the printer paused briefly to cool near the end),
// so very long prints get a 3% allowance. Blank paper (empty lines, margins) feeds at about the default text speed; cutting takes ~2 s.
const PRINT_SPEEDS = {
  text: { 0: 229.6, 1: 22.5, 2: 36.1, 3: 55.6, 4: 68.8, 5: 81.2, 6: 101.2, 7: 127.8, 8: 153.1 },
  photo: { 0: 71.3, 1: 22.5, 2: 45.8, 4: 72.8, 6: 73.3, 8: 73.2 },
};
const PHOTO_CAP_MM_S = 73;
const FEED_MM_S = 229.6, CUT_SECONDS = 2, COOLING_ALLOWANCE = 1.03, COOLING_AFTER_SECONDS = 600;
const textSpeed = (level) => PRINT_SPEEDS.text[level] ?? PRINT_SPEEDS.text[0];
const photoSpeed = (level) => PRINT_SPEEDS.photo[level] ?? Math.min(textSpeed(level), PHOTO_CAP_MM_S);

// job = { textMm, photoMm, feedMm, cuts } -> seconds
function estimateSeconds(job, level) {
  const sec = (job.textMm || 0) / textSpeed(level) + (job.photoMm || 0) / photoSpeed(level) + (job.feedMm || 0) / FEED_MM_S + (job.cuts ?? 1) * CUT_SECONDS;
  return sec > COOLING_AFTER_SECONDS ? sec * COOLING_ALLOWANCE : sec;      // long prints pause now and then to cool the head
}

// pages from the layout ({ lines: [string | { rows }], rows }) -> sizes in mm of paper by kind
function describeJob(pages, pitch) {
  let text = 0, photo = 0, feed = 0;
  for (const p of pages) {
    let pageText = 0, pagePhoto = 0, pageBlank = 0;
    for (const l of p.lines) {
      if (typeof l === 'object') pagePhoto += l.rows;
      else if (l.trim()) pageText += pitch;
      else pageBlank += pitch;
    }
    text += pageText; photo += pagePhoto;
    feed += p.rows ? Math.max(0, p.rows - pageText - pagePhoto) : pageBlank + 32;   // a page is padded to its full length; a continuous strip has 16-dot margins
  }
  return { textMm: text / 8, photoMm: photo / 8, feedMm: feed / 8, cuts: pages.length };
}

function formatDuration(sec) {
  if (sec < 45) return 'under a minute';
  const m = Math.round(sec / 60);
  if (m < 60) return 'about ' + m + ' min';
  const h = Math.floor(m / 60), r = m % 60;
  return 'about ' + h + ' h' + (r ? ' ' + r + ' min' : '');
}

function mountDarkness(host) {
  host.innerHTML = '<div class="row"><label>Print darkness <select class="darkness-speed"></select></label>'
    + '<label><input type="checkbox" class="darkness-bold"> Bold text</label></div>'
    + '<div class="stats">Slower printing makes text heavier on paper that prints light, but takes longer. Shared by all the printer apps. Bold text is far heavier, so use it sparingly.</div>'
    + '<div class="stats darkness-note"></div>';
  const sel = host.querySelector('.darkness-speed'), bold = host.querySelector('.darkness-bold'), note = host.querySelector('.darkness-note');
  const listeners = [];
  const refresh = () => { const ink = DARKNESS_INK[+sel.value]; note.textContent = `Text prints at about ${Math.round(textSpeed(+sel.value))} mm/s, photos at about ${Math.round(photoSpeed(+sel.value))} mm/s` + (ink ? `; text comes out about ${ink}% darker than Normal.` : '.'); };
  for (const [v, label] of DARKNESS_STEPS) { const o = document.createElement('option'); o.value = v; o.textContent = `${label} (${Math.round(textSpeed(+v))} mm/s)`; sel.appendChild(o); }
  const read = () => { try { return JSON.parse(localStorage.getItem(DARKNESS_KEY) || 'null'); } catch { return null; } };
  const apply = (d) => { sel.value = DARKNESS_STEPS.some(([v]) => v === String(d.speed)) ? String(d.speed) : DARKNESS_DEFAULT; bold.checked = !!d.emphasis; };
  apply(read() || { speed: DARKNESS_DEFAULT, emphasis: false });
  refresh();
  const changed = () => { refresh(); listeners.forEach((f) => f()); };
  const save = () => { try { localStorage.setItem(DARKNESS_KEY, JSON.stringify({ speed: sel.value, emphasis: bold.checked })); } catch {} changed(); };
  sel.addEventListener('change', save); bold.addEventListener('change', save);
  window.addEventListener('storage', (e) => { if (e.key === DARKNESS_KEY && e.newValue) { try { apply(JSON.parse(e.newValue)); changed(); } catch {} } });
  return { get: () => ({ speed: +sel.value, emphasis: bold.checked }), onChange: (f) => listeners.push(f) };
}
