// Hand-drawn blossoms v3: petals sit around the centre without overlapping,
// and the line colour shifts continuously between pink and red *as it is drawn*,
// so every stroke is a gradient. Space switches to black ink.

const PAPER = [251, 246, 241];
const PINK = [255, 110, 165];
const RED = [225, 10, 30];
const INK = [17, 17, 17];
const PEN_SPEED = 2.4;   // points drawn per frame
const COLOR_RATE = 0.03; // how fast the pen colour cycles (per point drawn)

let flowers = [];
let penCount = 0; // total points drawn so far, drives the colour cycle
let blackMode = false;
let modeMix = 0;
let pause = 0;
let fade = 0;
let fading = false;

function setup() {
  createCanvas(windowWidth, windowHeight);
  strokeCap(ROUND);
  strokeJoin(ROUND);
}

function draw() {
  background(PAPER);
  modeMix = lerp(modeMix, blackMode ? 1 : 0, 0.06);

  const active = flowers[flowers.length - 1];
  if (!fading) {
    if (!active || active.done()) {
      if (pause-- <= 0) {
        if (!spawnFlower()) { fading = true; pause = 150; }
        else pause = 18;
      }
    } else {
      active.drawn += PEN_SPEED;
    }
  }

  for (const f of flowers) f.show();

  if (fading) {
    if (--pause < 0) fade += 0.02;
    noStroke();
    fill(PAPER[0], PAPER[1], PAPER[2], 255 * min(fade, 1));
    rect(0, 0, width, height);
    if (fade >= 1) { flowers = []; fade = 0; fading = false; pause = 10; }
  }
}

// flowers never overlap: centres must be further apart than their outer reach
function spawnFlower(x, y) {
  const R = random(42, 95);
  if (x !== undefined) { flowers.push(new Flower(x, y, R)); return true; }
  const reach = R * 1.28;
  for (let tries = 0; tries < 80; tries++) {
    const px = random(reach, width - reach), py = random(reach, height - reach);
    if (flowers.every(f => dist(px, py, f.x, f.y) > reach + f.R * 1.28)) {
      flowers.push(new Flower(px, py, R));
      return true;
    }
  }
  return false;
}

class Flower {
  constructor(x, y, R) {
    this.x = x;
    this.y = y;
    this.R = R;
    this.drawn = 0;
    this.strokes = [];

    const n = random() < 0.85 ? 5 : random() < 0.5 ? 4 : 6;
    const base = random(TAU);
    const dir = random() < 0.85 ? 1 : -1; // most hands loop the same way
    const d = R * random(0.72, 0.78);                    // petal centre distance
    const limit = d * sin(PI / n) * 0.92;                // widest a petal can be before touching a neighbour

    for (let i = 0; i < n; i++) {
      const a = base + (i * TAU) / n + random(-0.05, 0.05);
      const pr = limit * random(0.88, 1);                // each petal a slightly different size
      this.addLoop(
        x + cos(a) * d, y + sin(a) * d,
        pr * random(0.98, 1.1), pr * random(0.88, 1), a, dir
      );
    }
    // lopsided centre, small enough to clear the petals
    this.addLoop(
      x + random(-0.03, 0.03) * R, y + random(-0.03, 0.03) * R,
      R * random(0.22, 0.27), R * random(0.17, 0.21), random(TAU), dir
    );

    let start = 0;
    for (const s of this.strokes) { s.start = start; start += s.pts.length; }
    this.total = start;
  }

  // wobbly closed loop; the pen overshoots a little so the ends don't quite meet
  addLoop(cx, cy, rx, ry, rot, dir) {
    const M = 9, S = 7;
    const ctrl = [];
    for (let j = 0; j < M; j++) {
      const th = (TAU * j) / M * dir;
      const r = random(0.9, 1.07);
      const lx = cos(th) * rx * r, ly = sin(th) * ry * r;
      ctrl.push([cx + lx * cos(rot) - ly * sin(rot), cy + lx * sin(rot) + ly * cos(rot)]);
    }
    const shift = floor(random(M));
    const total = M * S + floor(S * random(0.5, 1.0));
    const drift = [random(-1, 1) * this.R * 0.03, random(-1, 1) * this.R * 0.03];
    const pts = [], w = [], g = [];
    for (let k = 0; k < total; k++) {
      const seg = floor(k / S), t = (k % S) / S;
      const P = i => ctrl[(shift + seg + i + M) % M];
      const p0 = P(-1), p1 = P(0), p2 = P(1), p3 = P(2);
      const cr = c => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t +
        (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t * t +
        (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t * t * t);
      const ramp = max(0, k - M * S) / S; // overshoot drifts off the start point
      const j = this.R * 0.009;
      pts.push([cr(0) + drift[0] * ramp + random(-j, j), cr(1) + drift[1] * ramp + random(-j, j)]);
      w.push(this.R * (0.085 + 0.03 * noise(cx * 0.05 + k * 0.15, cy * 0.05)));
      g.push(penCount++); // position in the global pen sequence -> colour
    }
    this.strokes.push({ pts, w, g, start: 0 });
  }

  done() { return this.drawn >= this.total; }

  show() {
    for (const s of this.strokes) {
      const n = floor(constrain(this.drawn - s.start, 0, s.pts.length));
      if (n < 2) break;
      if (n >= s.pts.length) { // finished loops get a paper fill so lines never show through
        noStroke();
        fill(PAPER);
        beginShape();
        for (const p of s.pts) vertex(p[0], p[1]);
        endShape(CLOSE);
      }
      for (let i = 1; i < n; i++) {
        const t = (sin(s.g[i] * COLOR_RATE) + 1) / 2; // 0 = pink, 1 = red
        const c = k => lerp(lerp(PINK[k], RED[k], t), INK[k], modeMix);
        stroke(c(0), c(1), c(2));
        strokeWeight(s.w[i]);
        line(s.pts[i - 1][0], s.pts[i - 1][1], s.pts[i][0], s.pts[i][1]);
      }
    }
  }
}

function mousePressed() {
  if (!fading && (flowers.length === 0 || flowers[flowers.length - 1].done())) {
    spawnFlower(mouseX, mouseY);
  }
}

function keyPressed() {
  if (key === ' ') blackMode = !blackMode;
  if (key === 'r') { flowers = []; fading = false; fade = 0; }
  if (key === 's') saveCanvas('hand-drawn-blossoms', 'png');
  return false;
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
}
