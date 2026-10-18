// Snake fill v19: a snake like the one in the game Snake slithers around a grid, always
// growing, never crossing its own body, until the window is full. It steers by looking ahead
// (so it rarely traps itself) and wanders a little (the "squiggliness"). If it does get boxed
// in, a fresh snake starts in the leftover space. Drawn as a hand-drawn marker tube whose
// colour drifts pink <-> red along the body (or black).

const PAPER = [251, 246, 241];
const INK = [17, 17, 17];
const PINK = [255, 100, 160];
const RED = [225, 10, 30];
const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];

const SLIDERS = [
  { k: 'speed',  label: 'Speed',                min: 5,    max: 600, step: 5,    def: 90,   fmt: v => `${v} steps/s` },
  { k: 'cell',   label: 'Grid size',            min: 14,   max: 64,  step: 2,    def: 30,   fmt: v => `${v} px`, restart: true },
  { k: 'thick',  label: 'Thickness',            min: 0.25, max: 0.95, step: 0.01, def: 0.62, fmt: v => `${Math.round(v * 100)}%` },
  { k: 'squig',  label: 'Squiggliness',         min: 0,    max: 1,   step: 0.01, def: 0.3,  fmt: v => `${Math.round(v * 100)}%` },
  { k: 'wobble', label: 'Hand-drawn wobble',    min: 0,    max: 1,   step: 0.01, def: 0.35, fmt: v => `${Math.round(v * 100)}%` },
  { k: 'wave',   label: 'Colour change length', min: 10,   max: 200, step: 5,    def: 60,   fmt: v => `${v} cells` },
];
const params = { style: 'tube', palette: 'pink', respawn: true };
for (const s of SLIDERS) params[s.k] = s.def;

let cols, rows, ox, oy;      // grid size and the pixel offset that centres it
let occ;                     // 1 = a snake already covers this cell
let seen, stamp = 0;         // scratch space for flood fills
let snakes = [];
let full = false;
let acc = 0;                 // fractional steps carried between frames
let modeMix = 0;             // 0 = pink/red, 1 = black (eased)

const $ = id => document.getElementById(id);
const cell = () => params.cell;

function setup() {
  createCanvas(windowWidth, windowHeight);
  buildControls();
  restart();
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  restart();
}

function restart() {
  const c = cell();
  cols = Math.max(3, Math.floor(width / c));
  rows = Math.max(3, Math.floor(height / c));
  ox = Math.floor((width - cols * c) / 2);
  oy = Math.floor((height - rows * c) / 2);
  occ = new Uint8Array(cols * rows);
  seen = new Int32Array(cols * rows);
  snakes = [];
  full = false;
  acc = 0;
  spawn();
}

// ---- the snake ----

const free = (x, y) => x >= 0 && y >= 0 && x < cols && y < rows && !occ[y * cols + x];
const freeNeighbours = (x, y) => { let n = 0; for (const [dx, dy] of DIRS) if (free(x + dx, y + dy)) n++; return n; };

// size of the free area reachable from (x, y), which must itself be free. Counting stops at ROOM_CAP:
// any area that big is "plenty of room", and only small pockets are worth steering away from.
const ROOM_CAP = 400;
function areaFrom(x, y) {
  stamp++;
  const stack = [x + y * cols];
  seen[stack[0]] = stamp;
  let n = 0;
  while (stack.length) {
    const i = stack.pop(); n++;
    if (n >= ROOM_CAP) return n;
    const cx = i % cols, cy = (i - cx) / cols;
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (!free(nx, ny)) continue;
      const j = nx + ny * cols;
      if (seen[j] !== stamp) { seen[j] = stamp; stack.push(j); }
    }
  }
  return n;
}

function spawn() {
  const empties = [];
  for (let i = 0; i < occ.length; i++) if (!occ[i]) empties.push(i);
  if (!empties.length) { full = true; return false; }
  const i = empties[Math.floor(random(empties.length))];
  const x = i % cols, y = (i - x) / cols;
  occ[i] = 1;
  snakes.push({ cells: [[x, y]], jx: [random(-1, 1)], jy: [random(-1, 1)], phase: random(1000), dir: floor(random(4)), done: false });
  return true;
}

// pick the next cell for the head, or null if boxed in
function chooseMove(sn) {
  const [hx, hy] = sn.cells[sn.cells.length - 1];
  const options = [];
  for (let d = 0; d < 4; d++) {
    const nx = hx + DIRS[d][0], ny = hy + DIRS[d][1];
    if (!free(nx, ny)) continue;
    // look ahead: if we step here, how much free room can we still reach from it?
    occ[nx + ny * cols] = 1;
    let best = 0;
    for (const [dx, dy] of DIRS) if (free(nx + dx, ny + dy)) best = Math.max(best, areaFrom(nx + dx, ny + dy));
    const onward = freeNeighbours(nx, ny);
    // a free cell left with no free neighbour can never be visited by this snake: it would end up a lone dot
    let stranded = 0;
    for (const [dx, dy] of DIRS) if (free(nx + dx, ny + dy) && freeNeighbours(nx + dx, ny + dy) === 0) stranded++;
    const waste = stranded === onward ? Math.max(0, stranded - 1) : stranded;      // if it's the only way on, we step into it
    occ[nx + ny * cols] = 0;
    options.push({ d, nx, ny, room: best, onward, waste });
  }
  if (!options.length) return null;
  const bestRoom = Math.max(...options.map(o => o.room));
  // never step into a pocket if a roomier way exists; among the roomy ones...
  const roomy = options.filter(o => o.room >= bestRoom * 0.95);
  const minWaste = Math.min(...roomy.map(o => o.waste));
  const safe = roomy.filter(o => o.waste === minWaste);                                 // and don't strand cells
  if (random() < params.squig * 0.6) return safe[Math.floor(random(safe.length))];     // wander
  // ...hug what's already drawn: take the move with the fewest onward exits, preferring straight on
  safe.sort((a, b) => a.onward - b.onward || (b.d === sn.dir) - (a.d === sn.dir));
  return safe[0];
}

// advance the active snake one cell; returns false when the whole window is full
function tick() {
  if (full) return false;
  let sn = snakes[snakes.length - 1];
  if (!sn || sn.done) { if (!params.respawn || !spawn()) { full = true; return false; } sn = snakes[snakes.length - 1]; }
  const m = chooseMove(sn);
  if (!m) { sn.done = true; if (!params.respawn) full = true; return !full; }
  occ[m.nx + m.ny * cols] = 1;
  sn.cells.push([m.nx, m.ny]); sn.jx.push(random(-1, 1)); sn.jy.push(random(-1, 1));
  sn.dir = m.d;
  return true;
}

const filledShare = () => { let n = 0; for (let i = 0; i < occ.length; i++) n += occ[i]; return n / occ.length; };

// ---- drawing ----

function draw() {
  modeMix = lerp(modeMix, params.palette === 'black' ? 1 : 0, 0.08);
  if (!full) {
    acc = Math.min(acc + (params.speed * deltaTime) / 1000, 60);
    const deadline = performance.now() + 10;                       // at most ~10 ms of thinking per frame
    while (acc >= 1 && performance.now() < deadline) {
      acc -= 1;
      if (!tick()) break;                                          // each tick grows the snake by one cell
    }
  }
  background(PAPER);
  const active = snakes[snakes.length - 1];
  for (const sn of snakes) drawSnake(sn, sn === active && !sn.done && !full);

  const pct = Math.round(filledShare() * 100);
  $('stat').textContent = full || pct >= 100 ? `Full. ${snakes.length} snake${snakes.length === 1 ? '' : 's'}.` : `Filling… ${pct}%  (${snakes.length} snake${snakes.length === 1 ? '' : 's'})`;
}

function colourAt(i, sn) {
  const t = (Math.sin((TAU * (i + sn.phase)) / params.wave) + 1) / 2;    // 0 = pink, 1 = red
  const c = k => lerp(lerp(PINK[k], RED[k], t), INK[k], modeMix);
  return `rgb(${Math.round(c(0))},${Math.round(c(1))},${Math.round(c(2))})`;
}

function drawSnake(sn, isActive) {
  const ctx = drawingContext, c = cell(), n = sn.cells.length;
  const w = c * params.thick;
  const outline = params.style === 'tube' ? Math.max(2, w * 0.17) : 0;
  const jit = params.wobble * c * 0.1;
  const P = sn.cells.map((q, i) => [ox + (q[0] + 0.5) * c + sn.jx[i] * jit, oy + (q[1] + 0.5) * c + sn.jy[i] * jit]);
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const piece = i => {                 // cell i's piece of the body: midpoint to midpoint, bending through its centre
    const A = i === 0 ? P[0] : mid(P[i - 1], P[i]);
    const B = i === n - 1 ? P[i] : mid(P[i], P[i + 1]);
    ctx.beginPath();
    ctx.moveTo(A[0], A[1]);
    ctx.quadraticCurveTo(P[i][0], P[i][1], B[0], B[1]);
  };
  // pass 1: the coloured stroke (the whole tube in solid mode, the outline in tube mode)
  ctx.lineWidth = w;
  for (let i = 0; i < n; i++) {
    ctx.strokeStyle = colourAt(i, sn);
    piece(i);
    ctx.stroke();
  }
  // pass 2 (tube): paper-coloured core, leaving a coloured outline on each side
  if (outline) {
    ctx.strokeStyle = `rgb(${PAPER[0]},${PAPER[1]},${PAPER[2]})`;
    ctx.lineWidth = Math.max(1, w - 2 * outline);
    for (let i = 0; i < n; i++) { piece(i); ctx.stroke(); }
  }
  if (isActive) {                      // the head: a slightly bigger blob with an eye
    const h = P[n - 1], r = w * 0.62;
    ctx.fillStyle = colourAt(n - 1, sn);
    ctx.beginPath(); ctx.arc(h[0], h[1], r, 0, TAU); ctx.fill();
    if (outline) {
      ctx.fillStyle = `rgb(${PAPER[0]},${PAPER[1]},${PAPER[2]})`;
      ctx.beginPath(); ctx.arc(h[0], h[1], Math.max(1, r - outline), 0, TAU); ctx.fill();
    }
    const [dx, dy] = DIRS[sn.dir];
    ctx.fillStyle = `rgb(${INK[0]},${INK[1]},${INK[2]})`;
    ctx.beginPath(); ctx.arc(h[0] + dx * w * 0.2, h[1] + dy * w * 0.2, Math.max(1.5, w * 0.1), 0, TAU); ctx.fill();
  }
}

// ---- controls ----

function buildControls() {
  const box = $('sliders');
  for (const s of SLIDERS) {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `<label for="s_${s.k}">${s.label}</label><output id="o_${s.k}"></output>
      <input type="range" id="s_${s.k}" min="${s.min}" max="${s.max}" step="${s.step}">`;
    box.appendChild(row);
    const input = row.querySelector('input');
    input.addEventListener('input', e => { params[s.k] = +e.target.value; sync(); });
    if (s.restart) input.addEventListener('change', restart);       // a new grid size starts over once you let go
  }
  $('style').addEventListener('change', e => { params.style = e.target.value; });
  $('palette').addEventListener('change', e => { params.palette = e.target.value; });
  $('respawn').addEventListener('change', e => { params.respawn = e.target.checked; if (params.respawn && !full) { /* carry on */ } });
  $('restart').addEventListener('click', restart);
  $('save').addEventListener('click', () => saveCanvas('snake-fill', 'png'));
  sync();
}

function sync() {
  for (const s of SLIDERS) { $('s_' + s.k).value = params[s.k]; $('o_' + s.k).textContent = s.fmt(params[s.k]); }
  $('style').value = params.style;
  $('palette').value = params.palette;
  $('respawn').checked = params.respawn;
}

function keyPressed() {
  if (document.activeElement && ['INPUT', 'SELECT'].includes(document.activeElement.tagName) && key !== ' ') { /* typing in a control */ }
  if (key === ' ') { params.palette = params.palette === 'black' ? 'pink' : 'black'; sync(); return false; }
  if (key === 'r') restart();
  if (key === 's') saveCanvas('snake-fill', 'png');
  if (key === 'h') $('panel').classList.toggle('hidden');
  if (keyCode === UP_ARROW) { params.speed = Math.min(600, params.speed + 15); sync(); return false; }
  if (keyCode === DOWN_ARROW) { params.speed = Math.max(5, params.speed - 15); sync(); return false; }
}
