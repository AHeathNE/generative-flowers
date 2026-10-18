// Flower banner for the calendar: the v8-print blossoms (v8-print/sketch.js) without p5 and without the pen
// animation, so the same seed always gives the same banner. makeFlowerBanner() returns a 1-bit canvas
// (pure black on white) that is exactly one printer dot per pixel.

const FLOWER_INK_THRESHOLD = 145;      // grey level below which a pixel prints black (v8: alpha above 110 of 255)
const FLOWER_MIN_LINE = 2.5;           // thinnest line the printer renders reliably
const FLOWER_GAP = 4, FLOWER_TRIES = 3000, FLOWER_MARGIN = 24;

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeFlowerBanner(seed, width, height, opts = {}) {
  const { minR = 10, maxR = 55, bleed = true } = opts;
  const rng = mulberry32(seed);
  const rnd = (a, b) => (a === undefined ? rng() : b === undefined ? a * rng() : a + (b - a) * rng());
  const TAU = Math.PI * 2, PI = Math.PI;
  const dist = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1);

  // smooth value noise (stands in for p5's noise(): only used to vary the line weight a little)
  const nseed = Math.floor(rng() * 1e9);
  const lattice = (ix, iy) => {
    let n = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ nseed;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const noise = (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const top = lattice(ix, iy) * (1 - sx) + lattice(ix + 1, iy) * sx;
    const bot = lattice(ix, iy + 1) * (1 - sx) + lattice(ix + 1, iy + 1) * sx;
    return top * (1 - sy) + bot * sy;
  };

  // points of a wobbly closed loop (Catmull-Rom through jittered control points); extra > 0 overshoots the start
  function loopPoints(cx, cy, rx, ry, rot, dir, jitter, extra, drift) {
    const M = 9, S = 7, ctrl = [];
    for (let j = 0; j < M; j++) {
      const th = ((TAU * j) / M) * dir, r = rnd(0.9, 1.08);
      const lx = Math.cos(th) * rx * r, ly = Math.sin(th) * ry * r;
      ctrl.push([cx + lx * Math.cos(rot) - ly * Math.sin(rot), cy + lx * Math.sin(rot) + ly * Math.cos(rot)]);
    }
    const shift = Math.floor(rnd(M)), total = M * S + extra, pts = [];
    for (let k = 0; k < total; k++) {
      const seg = Math.floor(k / S), t = (k % S) / S;
      const P = (i) => ctrl[(shift + seg + i + M) % M];
      const p0 = P(-1), p1 = P(0), p2 = P(1), p3 = P(2);
      const cr = (c) => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t * t + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t * t * t);
      const ramp = Math.max(0, k - M * S) / S;
      pts.push([cr(0) + drift[0] * ramp + rnd(-jitter, jitter), cr(1) + drift[1] * ramp + rnd(-jitter, jitter)]);
    }
    return pts;
  }

  class Flower {
    constructor(x, y, R) {
      this.x = x; this.y = y; this.R = R; this.strokes = [];
      const jitter = R * 0.009;
      const crx = R * rnd(0.3, 0.36), cry = crx * rnd(0.78, 0.95), crot = rnd(TAU);
      const dir = rnd() < 0.85 ? 1 : -1;
      const drift = [rnd(-1, 1) * R * 0.03, rnd(-1, 1) * R * 0.03];
      this.addStroke(loopPoints(x, y, crx, cry, crot, dir, jitter, Math.floor(rnd(4, 9)), drift));

      const n = 5, base = rnd(TAU), rm = (crx + cry) / 2;
      const inside = (p) => {
        const dx = p[0] - x, dy = p[1] - y;
        const lx = dx * Math.cos(-crot) - dy * Math.sin(-crot), ly = dx * Math.sin(-crot) + dy * Math.cos(-crot);
        return Math.sqrt((lx / crx) ** 2 + (ly / cry) ** 2);
      };
      const snap = (p) => { const q = inside(p); return [x + (p[0] - x) / q, y + (p[1] - y) / q]; };
      for (let i = 0; i < n; i++) {
        const a = base + (i * TAU) / n + rnd(-0.07, 0.07);
        const L = R * rnd(0.44, 0.52);
        const Wmax = (PI * (rm + 0.6 * L)) / n;
        const W = Math.min(Wmax, L * 0.66) * rnd(0.9, 1.05);
        const hb = rm * Math.sin(PI / n) * rnd(0.7, 0.9);
        const shape = [[0, -hb], [0.25, -0.85], [0.6, -1], [0.95, -0.55], [1.06, 0], [0.95, 0.55], [0.6, 1], [0.25, 0.85], [0, hb]];
        const ux = Math.cos(a), uy = Math.sin(a), vx = -Math.sin(a), vy = Math.cos(a);
        const ctrl = shape.map(([u, v], k) => {
          const e = k === 0 || k === 8, f = e ? 1 : rnd(0.93, 1.07);
          const uu = rm + (e ? 0 : u * L * f), vv = e ? v : v * W * f;
          const p = [x + ux * uu + vx * vv, y + uy * uu + vy * vv];
          return e ? snap(p) : p;
        });
        if (dir < 0) ctrl.reverse();
        const pts = [], S = 7;
        for (let k = 0; k < ctrl.length - 1; k++) {
          const p0 = ctrl[Math.max(k - 1, 0)], p1 = ctrl[k], p2 = ctrl[k + 1], p3 = ctrl[Math.min(k + 2, ctrl.length - 1)];
          for (let m = 0; m < S; m++) {
            const t = m / S;
            const cr = (c) => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t * t + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t * t * t);
            pts.push([cr(0) + rnd(-jitter, jitter), cr(1) + rnd(-jitter, jitter)]);
          }
        }
        pts.push(ctrl[ctrl.length - 1]);
        this.addStroke(pts);
      }
      this.extent = 0;      // true outer reach: furthest point from the centre plus half the line width
      for (const st of this.strokes) st.pts.forEach((p, i) => { this.extent = Math.max(this.extent, dist(x, y, p[0], p[1]) + st.w[i] / 2); });
    }
    addStroke(pts) {
      const w = pts.map((p) => Math.max(FLOWER_MIN_LINE, this.R * (0.085 + 0.03 * noise(p[0] * 0.05, p[1] * 0.05))));
      this.strokes.push({ pts, w });
    }
    show(g) {
      for (const s of this.strokes) {
        for (let i = 1; i < s.pts.length; i++) {
          g.lineWidth = s.w[i];
          g.beginPath(); g.moveTo(s.pts[i - 1][0], s.pts[i - 1][1]); g.lineTo(s.pts[i][0], s.pts[i][1]); g.stroke();
        }
      }
    }
  }

  // big flowers first; the longer a spot search fails the smaller the flower gets. Spacing uses each
  // flower's real outline, so they pack close without touching. With bleed on, flowers may run off the edges.
  const flowers = [];
  function spawn() {
    for (let tries = 0; tries < FLOWER_TRIES; tries++) {
      const top = maxR + (minR - maxR) * (tries / (FLOWER_TRIES - 1));
      const R = Math.max(minR, rnd(top * 0.5, top));
      const m = bleed ? 0 : FLOWER_MARGIN + R * 0.5;
      if (width < 2 * m || height < 2 * m) continue;
      const px = rnd(m, width - m), py = rnd(m, height - m);
      if (!flowers.every((f) => dist(px, py, f.x, f.y) > R * 0.8 + f.extent + FLOWER_GAP)) continue;
      const fl = new Flower(px, py, R), e = fl.extent;
      const room = bleed ? -e * 0.55 : FLOWER_MARGIN;       // how far the outline may sit inside (negative: outside) the edge
      if (px - e < room || py - e < room || px + e > width - room || py + e > height - room) continue;
      if (flowers.every((f) => dist(px, py, f.x, f.y) > e + f.extent + FLOWER_GAP)) { flowers.push(fl); return true; }
    }
    return false;
  }
  while (spawn());

  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, width, height);
  g.strokeStyle = '#111'; g.lineCap = 'round'; g.lineJoin = 'round';
  for (const f of flowers) f.show(g);
  const img = g.getImageData(0, 0, width, height), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = d[i] < FLOWER_INK_THRESHOLD ? 0 : 255;
    d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return canvas;
}

// 576-wide black/white canvas -> base64 of packed 1-bit rows (MSB first, 1 = black), the form /api/print-text takes
function bannerToRaster(canvas) {
  const w = canvas.width, h = canvas.height, bpr = w / 8;
  const d = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  const bytes = new Uint8Array(bpr * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4] < 128) bytes[y * bpr + (x >> 3)] |= 0x80 >> (x & 7);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
