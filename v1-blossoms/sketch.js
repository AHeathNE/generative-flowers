// Generative cherry blossoms: drifts through pink and red, with a black ink mode.

const MAX_BLOSSOMS = 140;
const PALE_PINK = [255, 205, 222];
const DEEP_RED = [200, 16, 46];
const INK = [17, 17, 17];

let blossoms = [];
let blackMode = false;
let modeMix = 0; // 0 = pink/red, 1 = black
let seed = 1;

function setup() {
  createCanvas(windowWidth, windowHeight);
  reseed();
}

function reseed() {
  seed = floor(random(1e6));
  randomSeed(seed);
  noiseSeed(seed);
  blossoms = [];
}

function draw() {
  background(250, 243, 238);
  modeMix = lerp(modeMix, blackMode ? 1 : 0, 0.05);

  // spawn new blossoms, retiring the oldest once full
  if (frameCount % 6 === 0) addBlossom(random(width), random(height));
  while (blossoms.length > MAX_BLOSSOMS) blossoms.shift();

  for (const b of blossoms) b.show();
}

function addBlossom(x, y) {
  // reject spots that overlap an existing blossom too much
  const size = random(28, 70);
  for (const b of blossoms) {
    if (dist(x, y, b.x, b.y) < (b.size + size) * 0.45) return;
  }
  blossoms.push(new Blossom(x, y, size));
}

class Blossom {
  constructor(x, y, size) {
    this.x = x;
    this.y = y;
    this.size = size;
    this.rot = random(TWO_PI);
    this.born = millis();
    this.phase = random(TWO_PI); // each blossom has its own colour phase
    this.petals = 5;
    this.jitter = Array.from({ length: 5 }, () => random(0.88, 1.1));
  }

  bloom() {
    // ease-out-back: overshoots slightly, then settles
    const t = constrain((millis() - this.born) / 1400, 0, 1);
    const c1 = 1.70158, c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }

  // 0 = pale pink, 1 = deep red, wandering over time
  warmth() {
    const slow = (sin(millis() * 0.0004 + this.phase) + 1) / 2;
    const drift = noise(this.x * 0.002, this.y * 0.002, millis() * 0.00008);
    return constrain(slow * 0.6 + drift * 0.6, 0, 1);
  }

  tint(base, k) {
    // base colour blended toward ink as modeMix rises
    const w = this.warmth();
    const r = lerp(PALE_PINK[0], DEEP_RED[0], w) * k;
    const g = lerp(PALE_PINK[1], DEEP_RED[1], w) * k;
    const b = lerp(PALE_PINK[2], DEEP_RED[2], w) * k;
    return color(
      lerp(r, INK[0], modeMix),
      lerp(g, INK[1], modeMix),
      lerp(b, INK[2], modeMix),
      base
    );
  }

  show() {
    const s = this.size * this.bloom();
    if (s <= 0) return;
    const sway = (noise(this.x * 0.01, millis() * 0.0003) - 0.5) * 0.3;

    push();
    translate(this.x, this.y);
    rotate(this.rot + sway);

    for (let i = 0; i < this.petals; i++) {
      push();
      rotate((TWO_PI / this.petals) * i);
      const len = s * this.jitter[i];

      // outer petal
      fill(this.tint(235, 1));
      stroke(this.tint(255, 0.55));
      strokeWeight(1);
      petal(len);

      // deeper inner petal + veins for depth
      noStroke();
      fill(this.tint(150, 0.8));
      petal(len * 0.55);
      stroke(blackMode || modeMix > 0.5 ? color(250, 243, 238, 90) : this.tint(160, 0.5));
      strokeWeight(0.8);
      line(0, -len * 0.1, 0, -len * 0.6);
      pop();
    }

    // stamens
    stroke(this.tint(255, 0.45));
    strokeWeight(0.9);
    fill(lerpColor(color(255, 230, 120), color(250, 243, 238), modeMix));
    for (let i = 0; i < 9; i++) {
      const a = (TWO_PI / 9) * i + this.phase;
      const r = s * 0.28;
      line(0, 0, cos(a) * r, sin(a) * r);
      circle(cos(a) * r, sin(a) * r, s * 0.045);
    }
    pop();
  }
}

// one notched cherry petal pointing up from the origin
function petal(L) {
  beginShape();
  vertex(0, 0);
  bezierVertex(-L * 0.55, -L * 0.15, -L * 0.62, -L * 0.95, -L * 0.13, -L);
  vertex(0, -L * 0.87); // the notch
  vertex(L * 0.13, -L);
  bezierVertex(L * 0.62, -L * 0.95, L * 0.55, -L * 0.15, 0, 0);
  endShape(CLOSE);
}

function mousePressed() {
  blossoms.push(new Blossom(mouseX, mouseY, random(35, 75)));
}

function keyPressed() {
  if (key === ' ') blackMode = !blackMode;
  if (key === 'r') reseed();
  if (key === 's') saveCanvas('cherry-blossoms', 'png');
  return false;
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
}
