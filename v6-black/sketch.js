// Hand-drawn blossoms v6: black ink only, five petals, draws fast. Fills the page
// and then stops; press r to clear and start again.

const PAPER = [251, 246, 241];
const INK = [17, 17, 17];
const PEN_SPEED = 8;     // points drawn per frame
const REACH = 1.05;      // flower outer reach as a multiple of R (incl. line width)

let flowers = [];
let pause = 0;
let full = false; // page is full: stop drawing until r is pressed

function setup() {
  createCanvas(windowWidth, windowHeight);
  strokeCap(ROUND);
  strokeJoin(ROUND);
}

function draw() {
  background(PAPER);

  const active = flowers[flowers.length - 1];
  if (!full) {
    if (!active || active.done()) {
      if (pause-- <= 0) {
        if (!spawnFlower()) full = true;
        else pause = 3;
      }
    } else {
      active.drawn += PEN_SPEED;
    }
  }

  for (const f of flowers) f.show();
}

// Try big flowers first; the longer a spot search fails, the smaller the flower
// gets. The page only counts as full once even the smallest size won't fit.
const MIN_R = 20, MAX_R = 95, TRIES = 600;

function spawnFlower(x, y) {
  if (x !== undefined) { flowers.push(new Flower(x, y, random(MIN_R, MAX_R))); return true; }
  for (let tries = 0; tries < TRIES; tries++) {
    const top = map(tries, 0, TRIES - 1, MAX_R, MIN_R);
    const R = max(MIN_R, random(top * 0.65, top));
    const reach = R * REACH;
    const px = random(reach, width - reach), py = random(reach, height - reach);
    if (flowers.every(f => dist(px, py, f.x, f.y) > reach + f.R * REACH)) {
      flowers.push(new Flower(px, py, R));
      return true;
    }
  }
  return false;
}

// points of a wobbly closed loop (Catmull-Rom through jittered control points).
// `extra` > 0 makes the pen overshoot past its start point.
function loopPoints(cx, cy, rx, ry, rot, dir, jitter, extra = 0, drift = [0, 0]) {
  const M = 9, S = 7;
  const ctrl = [];
  for (let j = 0; j < M; j++) {
    const th = ((TAU * j) / M) * dir;
    const r = random(0.9, 1.08);
    const lx = cos(th) * rx * r, ly = sin(th) * ry * r;
    ctrl.push([cx + lx * cos(rot) - ly * sin(rot), cy + lx * sin(rot) + ly * cos(rot)]);
  }
  const shift = floor(random(M));
  const total = M * S + extra;
  const pts = [];
  for (let k = 0; k < total; k++) {
    const seg = floor(k / S), t = (k % S) / S;
    const P = i => ctrl[(shift + seg + i + M) % M];
    const p0 = P(-1), p1 = P(0), p2 = P(1), p3 = P(2);
    const cr = c => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t +
      (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t * t +
      (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t * t * t);
    const ramp = max(0, k - M * S) / S;
    pts.push([
      cr(0) + drift[0] * ramp + random(-jitter, jitter),
      cr(1) + drift[1] * ramp + random(-jitter, jitter),
    ]);
  }
  return pts;
}

class Flower {
  constructor(x, y, R) {
    this.x = x;
    this.y = y;
    this.R = R;
    this.drawn = 0;
    this.strokes = [];
    const jitter = R * 0.009;

    // centre: closed loop, pen overshoots a touch
    const crx = R * random(0.3, 0.36);
    const cry = crx * random(0.78, 0.95);
    const crot = random(TAU);
    const dir = random() < 0.85 ? 1 : -1; // most hands loop the same way
    const drift = [random(-1, 1) * R * 0.03, random(-1, 1) * R * 0.03];
    this.addStroke(loopPoints(x, y, crx, cry, crot, dir, jitter, floor(random(4, 9)), drift));

    // petals: open U shapes. Each starts on the centre outline, bulges out and
    // returns to the outline without closing into its own circle.
    const n = 5; // always five petals
    const base = random(TAU);
    const rm = (crx + cry) / 2;
    const inside = p => {
      const dx = p[0] - x, dy = p[1] - y;
      const lx = dx * cos(-crot) - dy * sin(-crot), ly = dx * sin(-crot) + dy * cos(-crot);
      return sqrt((lx / crx) ** 2 + (ly / cry) ** 2);
    };
    const snap = p => { // push a point onto the centre's outline
      const q = inside(p);
      return [x + (p[0] - x) / q, y + (p[1] - y) / q];
    };

    for (let i = 0; i < n; i++) {
      const a = base + (i * TAU) / n + random(-0.07, 0.07);
      const L = R * random(0.44, 0.52);                      // petal length beyond the centre
      const Wmax = (PI * (rm + 0.6 * L)) / n;                // half-width where neighbours touch
      const W = min(Wmax, L * 0.66) * random(0.9, 1.05);
      const hb = rm * sin(PI / n) * random(0.7, 0.9);        // half-width of the opening
      // petal outline in (u outward, v sideways) coordinates
      const shape = [[0, -hb], [0.25, -0.85], [0.6, -1], [0.95, -0.55], [1.06, 0],
                     [0.95, 0.55], [0.6, 1], [0.25, 0.85], [0, hb]];
      const ux = cos(a), uy = sin(a), vx = -sin(a), vy = cos(a);
      const ctrl = shape.map(([u, v], k) => {
        const e = k === 0 || k === 8; // opening ends keep their exact width
        const f = e ? 1 : random(0.93, 1.07);
        const uu = rm + (e ? 0 : u * L * f), vv = e ? v : v * W * f;
        const p = [x + ux * uu + vx * vv, y + uy * uu + vy * vv];
        return e ? snap(p) : p;
      });
      if (dir < 0) ctrl.reverse();
      const pts = [];
      const S = 7;
      for (let k = 0; k < ctrl.length - 1; k++) {
        const p0 = ctrl[max(k - 1, 0)], p1 = ctrl[k], p2 = ctrl[k + 1], p3 = ctrl[min(k + 2, ctrl.length - 1)];
        for (let m = 0; m < S; m++) {
          const t = m / S;
          const cr = c => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t +
            (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t * t +
            (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t * t * t);
          pts.push([cr(0) + random(-jitter, jitter), cr(1) + random(-jitter, jitter)]);
        }
      }
      pts.push(ctrl[ctrl.length - 1]);
      this.addStroke(pts);
    }

    let start = 0;
    for (const s of this.strokes) { s.start = start; start += s.pts.length; }
    this.total = start;
  }

  addStroke(pts) {
    const w = [];
    for (let k = 0; k < pts.length; k++) {
      w.push(this.R * (0.085 + 0.03 * noise(pts[k][0] * 0.05, pts[k][1] * 0.05)));
    }
    this.strokes.push({ pts, w, start: 0 });
  }

  done() { return this.drawn >= this.total; }

  show() {
    for (const s of this.strokes) {
      const n = floor(constrain(this.drawn - s.start, 0, s.pts.length));
      if (n < 2) break;
      for (let i = 1; i < n; i++) {
        stroke(INK[0], INK[1], INK[2]);
        strokeWeight(s.w[i]);
        line(s.pts[i - 1][0], s.pts[i - 1][1], s.pts[i][0], s.pts[i][1]);
      }
    }
  }
}

function mousePressed() {
  if (flowers.length === 0 || flowers[flowers.length - 1].done()) {
    spawnFlower(mouseX, mouseY);
  }
}

function keyPressed() {
  if (key === 'r') { flowers = []; full = false; pause = 0; }
  if (key === 's') saveCanvas('black-blossoms', 'png');
  return false;
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
}
