'use strict';
/* =====================================================================
   ORRERY — the world
   Two layers, screen-blended in CSS:
     · gas layer  — a low-resolution field of nebula gas (violet, teal,
       rose) carried by tracer particles, lensed around the black hole,
       upscaled by the browser so it stays soft.
     · light layer — the p5 pixel buffer: stars, worlds, moons, young
       stars, the accretion disk. Additive points written straight into
       p.pixels, faded toward black each frame so motion leaves trails.
   Quasi-random (R2) sequences give every world a stable texture.
   ===================================================================== */

const PI = Math.PI, TAU = PI * 2;
const { sin, cos, atan2, sqrt, exp, abs, min, max, hypot: hyp, log } = Math;
const flr = Math.floor, rand = Math.random;
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const fract = x => x - flr(x);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const G1 = .7548776662, G2 = .5698402910;

/* shared world state */
const Sp = {
  W: 2, H: 2, S: 1, T: 0, pix: null, motion: 1, detail: 1, frame: 0,
  listen: false, events: [],
  ptr: { x: -1e4, y: -1e4, vx: 0, vy: 0, in: false },
  hole: { x: 0, y: 0, tx: 0, ty: 0, vx: 0, vy: 0, m: 1, rs: 12, grab: false, flash: 0, spin: 0 },
  bodies: [], young: [], bursts: [], stars: [],
  count: { swallowed: 0, formed: 0, born: 0 },
  breath: 0, tension: 0
};
function emit(e) { if (Sp.listen && Sp.events.length < 48) Sp.events.push(e); }

function plot(x, y, r, g, b, a) {
  if (x < 0 || y < 0) return;
  x |= 0; y |= 0;
  if (x >= Sp.W || y >= Sp.H) return;
  const k = (y * Sp.W + x) << 2, d = Sp.pix;
  d[k] += r * a; d[k + 1] += g * a; d[k + 2] += b * a;         // Uint8ClampedArray clamps
}
function glow(x, y, rad, r, g, b, a) {
  const R = Math.ceil(rad), x0 = Math.round(x), y0 = Math.round(y), inv = 1 / (rad * rad);
  for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
    const d2 = (i * i + j * j) * inv; if (d2 >= 1) continue;
    const f = 1 - d2; plot(x0 + i, y0 + j, r, g, b, a * f * f);
  }
}
let cR = 0, cG = 0, cB = 0;
function mix(a, b, t) { cR = a[0] + (b[0] - a[0]) * t; cG = a[1] + (b[1] - a[1]) * t; cB = a[2] + (b[2] - a[2]) * t; }

/* ------------------------- the black hole's pull ------------------------- */
const HA = [0, 0];
function holePull(x, y, k) {
  const h = Sp.hole, dx = h.x - x, dy = h.y - y, r2 = dx * dx + dy * dy, r = sqrt(r2) + 1e-6;
  const S = Sp.S, Rinf = 360 * S, soft = h.rs * 1.6, q = r / Rinf;
  const a = k * h.m * 9e5 * S * S * S / (r2 + soft * soft) / (1 + q * q * q * q);
  HA[0] = dx / r * a; HA[1] = dy / r * a;
  return r;
}

/* ------------------------------ value noise ------------------------------ */
function hash2(i, j) { return fract(sin(i * 127.1 + j * 311.7) * 43758.5453); }
function vnoise(x, y) {
  const i = flr(x), j = flr(y), fx = x - i, fy = y - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash2(i, j), b = hash2(i + 1, j), c = hash2(i, j + 1), d = hash2(i + 1, j + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, o = 4) { let s = 0, w = .5, n = 0; for (let k = 0; k < o; k++) { s += vnoise(x, y) * w; n += w; x = x * 2.03 + 17.1; y = y * 2.03 + 9.2; w *= .5; } return s / n; }

/* ================================ GAS =================================== */
const LCOL = [[.62, .3, 1], [.16, .85, .78], [1, .32, .6]];     // violet, teal, rose
const HOT = [1, .72, .42];
const Gas = {
  GS: 4, gw: 0, gh: 0, R: null, G: null, B: null, BG: null, mask: null, hue: null, tmp: null,
  out: null, img: null, ctx: null, n: 0, px: null, py: null, vx: null, vy: null, age: null, life: null, L: null,
  flow: [], tone: new Float32Array(2048), dmean: .05, gain: [1, 1, 1],

  build(canvas) {
    const W = Sp.W, H = Sp.H, GS = this.GS = Math.max(4, Math.round(W / 280));
    const gw = this.gw = Math.ceil(W / GS), gh = this.gh = Math.ceil(H / GS), N = gw * gh;
    canvas.width = gw; canvas.height = gh;
    this.ctx = canvas.getContext('2d');
    this.img = this.ctx.createImageData(gw, gh);
    this.out = new Uint8ClampedArray(N * 4);
    this.R = new Float32Array(N); this.G = new Float32Array(N); this.B = new Float32Array(N);
    this.tmp = new Float32Array(max(gw, gh));
    this.BG = new Uint8Array(N * 3); this.mask = new Float32Array(N); this.hue = new Float32Array(N);
    for (let i = 0; i < 2048; i++) this.tone[i] = 1 - exp(-i / 256);
    // backdrop: deep violet-black with faint far dust, and the nebula's home map
    const sc = 1 / (Sp.S * 1000);
    for (let y = 0, i = 0; y < gh; y++) for (let x = 0; x < gw; x++, i++) {
      const X = x * GS * sc, Y = y * GS * sc, t = y / gh;
      const d = fbm(X * 2.6 + 3, Y * 2.6 + 1, 5), d3 = d * d * d;
      const tint = fbm(X * 1.1 + 40, Y * 1.1 + 2, 3);
      this.BG[i * 3] = 5 + 3 * (1 - t) + d3 * 30 * tint;
      this.BG[i * 3 + 1] = 4 + 3 * t + d3 * 18 * (1 - tint);
      this.BG[i * 3 + 2] = 12 + 4 * (1 - t) + d3 * 34;
      this.mask[i] = Math.pow(clamp((fbm(X * 1.8 + 5, Y * 1.8 + 9, 5) - .4) * 3.2, 0, 1), 1.2);
      this.hue[i] = clamp((fbm(X * 1.1 + 20, Y * 1.1 - 4, 3) - .3) / .4, 0, .999);
    }
    // a divergence-free flow: velocity from the curl of a few travelling sine waves
    this.flow = [];
    const Wm = max(W, H);
    for (const [wl, ang, w, amp] of [[1.1, .4, .05, 1], [.62, 2.1, -.07, .7], [.38, 4.0, .09, .45], [.22, 5.3, -.13, .25]]) {
      const k = TAU / (wl * Wm);
      this.flow.push({ kx: cos(ang) * k, ky: sin(ang) * k, w, p: rand() * TAU, A: 16 * Sp.S * amp / k });
    }
    // tracers
    const n = this.n = Math.round(clamp(W * H / 105, 3000, 12000) * Sp.detail);
    this.px = new Float32Array(n); this.py = new Float32Array(n); this.vx = new Float32Array(n); this.vy = new Float32Array(n);
    this.age = new Float32Array(n); this.life = new Float32Array(n); this.L = new Uint8Array(n);
    for (let i = 0; i < n; i++) { this.spawn(i); this.age[i] = rand() * this.life[i]; }
  },

  cell(x, y) { return clamp((y / this.GS) | 0, 0, this.gh - 1) * this.gw + clamp((x / this.GS) | 0, 0, this.gw - 1); },
  spawn(i) {
    const W = Sp.W, H = Sp.H;
    let x = 0, y = 0;
    for (let t = 0; t < 16; t++) { x = rand() * W; y = rand() * H; if (rand() < this.mask[this.cell(x, y)] * 1.15 + .03) break; }
    const c = this.cell(x, y);
    this.px[i] = x; this.py[i] = y; this.vx[i] = 0; this.vy[i] = 0;
    this.age[i] = 0; this.life[i] = 9 + rand() * 15;
    this.L[i] = clamp((this.hue[c] * 3 + (rand() - .5) * .9) | 0, 0, 2);
  },
  flowAt(x, y, t, L) {
    let u = 0, v = 0;
    for (const f of this.flow) { const c = cos(f.kx * x + f.ky * y + f.w * t + f.p + L * 1.9) * f.A; u += c * f.ky; v -= c * f.kx; }
    FV[0] = u + 3 * Sp.S; FV[1] = v - 1.2 * Sp.S;                  // and a slow common drift
    return FV;
  },

  step(dt) {
    const { R, G, B, gw, gh, GS } = this, N = gw * gh, T = Sp.T, h = Sp.hole, S = Sp.S, mo = Sp.motion;
    const dec = Math.pow(.966, dt * 60);
    for (let i = 0; i < N; i++) { R[i] *= dec; G[i] *= dec; B[i] *= dec; }
    for (let L = 0; L < 3; L++) this.gain[L] = .78 + .32 * sin(T * TAU / 17 * mo + L * 2.1);
    Sp.breath = .5 + .5 * sin(T * TAU / 17 * mo);

    const p = Sp.ptr, windR = 170 * S, wind = p.in && !h.grab && (p.vx * p.vx + p.vy * p.vy) > 400;
    const W = Sp.W, H = Sp.H, mg = 40 * S, rsw = h.rs * .95, dep = .05 * GS * GS / 16 * dt * 60 / Sp.detail;
    const { px, py, vx, vy, age, life, L: LL } = this;
    for (let i = 0; i < this.n; i++) {
      age[i] += dt;
      if (age[i] > life[i]) { this.spawn(i); continue; }
      const x = px[i], y = py[i], L = LL[i];
      this.flowAt(x, y, T * mo, L);
      const r = holePull(x, y, 1.15);
      const near = 1 - sstep(h.rs * 2, h.rs * 14, r);
      let ax = HA[0], ay = HA[1];
      ax += -HA[1] * .9; ay += HA[0] * .9;                          // gas spirals in, the way the disk turns
      const relax = 1.1 - .85 * near;
      vx[i] += (ax + (FV[0] * mo - vx[i]) * relax) * dt;
      vy[i] += (ay + (FV[1] * mo - vy[i]) * relax) * dt;
      if (wind) {
        const dx = x - p.x, dy = y - p.y, d2 = dx * dx + dy * dy;
        if (d2 < windR * windR) { const f = 1 - sqrt(d2) / windR; vx[i] += p.vx * f * f * 2.6 * dt; vy[i] += p.vy * f * f * 2.6 * dt; }
      }
      const nx = px[i] = x + vx[i] * dt, ny = py[i] = y + vy[i] * dt;
      if (r < rsw || nx < -mg || ny < -mg || nx > W + mg || ny > H + mg) { this.spawn(i); continue; }
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const c = ((ny / GS) | 0) * gw + ((nx / GS) | 0);
      const env = sin(PI * age[i] / life[i]), hot = 1 - sstep(h.rs * 1.3, h.rs * 5, r);
      const w = env * dep * this.gain[L] * (1 + hot * 2.2), col = LCOL[L];
      R[c] += (col[0] + (HOT[0] - col[0]) * hot) * w;
      G[c] += (col[1] + (HOT[1] - col[1]) * hot) * w;
      B[c] += (col[2] + (HOT[2] - col[2]) * hot) * w;
    }
    this.diffuse(R); this.diffuse(G); this.diffuse(B);
    if (Sp.frame & 1) { this.diffuse(R); this.diffuse(G); this.diffuse(B); }
  },
  diffuse(A) {                                                   // one [1 2 1] pass each way: the gas spreads
    const { gw, gh, tmp } = this;
    for (let y = 0; y < gh; y++) {
      const o = y * gw;
      for (let x = 0; x < gw; x++) tmp[x] = A[o + x];
      for (let x = 1; x < gw - 1; x++) A[o + x] = (tmp[x - 1] + 2 * tmp[x] + tmp[x + 1]) * .25;
    }
    for (let x = 0; x < gw; x++) {
      for (let y = 0; y < gh; y++) tmp[y] = A[y * gw + x];
      for (let y = 1; y < gh - 1; y++) A[y * gw + x] = (tmp[y - 1] + 2 * tmp[y] + tmp[y + 1]) * .25;
    }
  },
  density(c) { return this.R[c] + this.G[c] + this.B[c]; },

  render() {
    const { R, G, B, BG, out, tone, gw, gh, GS } = this, N = gw * gh, k = 256 * 1.6;
    for (let i = 0, j = 0, q = 0; i < N; i++, j += 4, q += 3) {
      // tone-map brightness, keep the hue: dense gas glows, it doesn't bleach to white
      const L = R[i] + G[i] + B[i], v = L > 1e-4 ? 640 * tone[min(2047, (L * k * .42) | 0)] / L : 0;
      out[j] = BG[q] + min(245, R[i] * v);
      out[j + 1] = BG[q + 1] + min(245, G[i] * v);
      out[j + 2] = BG[q + 2] + min(245, B[i] * v);
      out[j + 3] = 255;
    }
    const D = this.img.data; D.set(out);
    // gravitational lensing of everything behind the hole, plus its shadow
    const h = Sp.hole, hx = h.x / GS, hy = h.y / GS, rsh = h.rs / GS, tE = rsh * 2.6, tE2 = tE * tE, RL = tE * 4.5, halo = .55 + .35 * min(1.5, h.flash);
    const x0 = max(0, flr(hx - RL)), x1 = min(gw - 1, Math.ceil(hx + RL)), y0 = max(0, flr(hy - RL)), y1 = min(gh - 1, Math.ceil(hy + RL));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = x + .5 - hx, dy = y + .5 - hy, r2 = dx * dx + dy * dy;
      if (r2 > RL * RL) continue;
      const r = sqrt(r2), j = (y * gw + x) * 4;
      const shade = sstep(rsh * .92, rsh * 1.3, r);
      if (shade <= 0) { D[j] = 0; D[j + 1] = 0; D[j + 2] = 2; continue; }
      const t = 1 - r2 / (RL * RL), f = 1 - tE2 / max(r2, .01) * t * t;
      const sx = clamp((hx + dx * f) | 0, 0, gw - 1), sy = clamp((hy + dy * f) | 0, 0, gh - 1), s = (sy * gw + sx) * 4;
      const gl = halo * exp(-(r - rsh) / (rsh * 1.3)) * t * t;          // warm light spilling off the disk
      D[j] = (out[s] + 150 * gl) * shade; D[j + 1] = (out[s + 1] + 70 * gl) * shade; D[j + 2] = (out[s + 2] + 60 * gl) * shade;
    }
    this.ctx.putImageData(this.img, 0, 0);
  }
};
const FV = [0, 0];

/* ================================ STARS ================================= */
const STAR_COL = [[190, 210, 255], [255, 250, 240], [255, 222, 185], [215, 200, 255]];
function makeStars() {
  const n = Math.round(Sp.W * Sp.H / 1300);
  Sp.stars = [];
  for (let i = 0; i < n; i++) {
    const m = Math.pow(rand(), 3.2), c = STAR_COL[(rand() * 4) | 0];
    Sp.stars.push({ x: rand() * Sp.W, y: rand() * Sp.H, a: .035 + .32 * m, c, tw: rand() < .3 ? .8 + rand() * 2.2 : 0, ph: rand() * TAU });
  }
}
function starArc(cx, cy, rad, ang, mu, a, c) {
  const n = mu < 1.25 ? 1 : min(16, 1 + (mu * 1.8) | 0), spread = (mu - 1) * 1.8 / max(rad, 1), b = a * min(mu, 4) / n;
  for (let k = 0; k < n; k++) {
    const t = n > 1 ? k / (n - 1) - .5 : 0, g = ang + t * spread;
    plot(cx + cos(g) * rad, cy + sin(g) * rad, c[0], c[1], c[2], b);
  }
}
function drawStars() {
  const h = Sp.hole, tE = h.rs * 2.6, tE2 = tE * tE, LR = tE * 9, LR2 = LR * LR, T = Sp.T, mo = Sp.motion;
  for (const s of Sp.stars) {
    const a = s.tw && mo > .9 ? s.a * (1 + .45 * sin(T * s.tw + s.ph)) : s.a, c = s.c;
    const dx = s.x - h.x, dy = s.y - h.y, b2 = dx * dx + dy * dy;
    if (b2 > LR2) { plot(s.x, s.y, c[0], c[1], c[2], a); continue; }
    // point-lens images: θ± = (β ± √(β² + 4θE²)) / 2
    const b = sqrt(b2) + 1e-3, q = sqrt(b2 + 4 * tE2), u = b / tE, mu0 = (u * u + 2) / (2 * u * sqrt(u * u + 4)), ang = atan2(dy, dx);
    starArc(h.x, h.y, (b + q) / 2, ang, min(8, mu0 + .5), a, c);
    const tm = (q - b) / 2;
    if (tm > h.rs * 1.08) starArc(h.x, h.y, tm, ang + PI, min(6, mu0 - .5), a, c);
  }
}

/* ================================ WORLDS ================================ */
const PAL = [
  { a: [120, 90, 255], b: [70, 215, 225], atm: [150, 125, 255], ring: [205, 195, 255] },
  { a: [255, 115, 160], b: [255, 205, 150], atm: [255, 135, 175], ring: [255, 215, 195] },
  { a: [60, 225, 190], b: [40, 110, 215], atm: [90, 235, 215], ring: [175, 255, 235] },
  { a: [255, 190, 110], b: [205, 85, 70], atm: [255, 175, 105], ring: [255, 228, 175] },
  { a: [205, 222, 255], b: [105, 135, 235], atm: [170, 200, 255], ring: [232, 240, 255] },
  { a: [225, 105, 255], b: [255, 95, 140], atm: [220, 125, 255], ring: [250, 195, 255] }
];
const MOON_COL = [[255, 240, 220], [190, 235, 255], [255, 200, 230], [210, 255, 230]];
const TR = 72;                                   // moon trail length (samples, one per two frames)
let bodySeq = 0, WX = 0, WY = 0;

class World {
  constructor(x, y, o = {}) {
    const S = Sp.S;
    this.id = ++bodySeq; this.x = x; this.y = y; this.vx = o.vx || 0; this.vy = o.vy || 0;
    this.R = (o.R || 13 + rand() * 15) * S;
    this.pal = PAL[o.pal ?? (rand() * PAL.length) | 0];
    this.axis = (rand() - .5) * .9; this.spin = (.12 + rand() * .3) * (rand() < .5 ? -1 : 1); this.rot = rand() * TAU;
    this.bandK = 3 + rand() * 6; this.seed = rand() * TAU;
    this.ring = o.ring ?? rand() < .65;
    this.rTilt = (rand() - .5) * .9; this.rQ = .15 + rand() * .25;
    this.rIn = 1.35 + rand() * .2; this.rOut = this.rIn + .55 + rand() * .7; this.rGap = .4 + rand() * .3;
    this.moons = [];
    const nm = o.moons ?? (rand() * 2.7) | 0;
    for (let k = 0; k < nm; k++) this.addMoon();
    this.form = o.form ?? 1; this.fade = o.fadeIn ? 0 : 1; this.age = 0;
    this.dir = o.dir ?? rand() * TAU; this.spd = (7 + rand() * 9) * S;
    this.dead = false; this.ux = 1; this.uy = 0; this.sa = 1; this.sp = 1; this.hr = 1e9;
  }
  get m() { return Math.pow(this.R / (22 * Sp.S), 3); }
  addMoon() {
    const k = this.moons.length;
    if (k >= 4) return false;
    this.moons.push({ a: this.R * ((this.ring ? this.rOut + .5 : 1.9) + k * .75 + rand() * .4), q: .22 + rand() * .45,
      tilt: this.rTilt + (rand() - .5) * .6, ph: rand() * TAU, w: (.55 + rand() * .6) * (rand() < .2 ? -1 : 1) / (1 + k * .35),
      r: (1.1 + rand() * 1.3) * Sp.S, col: MOON_COL[(rand() * 4) | 0], tr: new Float32Array(TR * 2), ti: 0, tn: 0, wasFront: false });
    return true;
  }
  /* tidal stretch toward the hole: lengthen along the radial, thin across it */
  prep() {
    const h = Sp.hole, dx = this.x - h.x, dy = this.y - h.y, r = hyp(dx, dy) + 1e-6;
    this.hr = r; this.ux = dx / r; this.uy = dy / r;
    const e = clamp(Math.pow(h.rs * 5.5 / r, 2) * .4, 0, 1.6);
    this.sa = 1 + e; this.sp = 1 / sqrt(1 + e);
  }
  X(lx, ly) {
    const ux = this.ux, uy = this.uy, p = (lx * ux + ly * uy) * this.sa, q = (-lx * uy + ly * ux) * this.sp;
    WX = this.x + p * ux - q * uy; WY = this.y + p * uy + q * ux;
  }

  update(dt, list) {
    const S = Sp.S, h = Sp.hole, mo = Sp.motion;
    this.age += dt;
    if (this.form < 1) {
      this.form += dt / 2.4;
      if (this.form >= 1) { this.form = 1; Sp.count.formed++; emit({ t: 'formed', x: this.x, R: this.R / S }); }
    }
    if (this.fade < 1) this.fade = min(1, this.fade + dt / 1.6);
    const r = holePull(this.x, this.y, 1);
    let ax = HA[0], ay = HA[1];
    for (const o of list) {
      if (o === this || o.dead) continue;
      const dx = o.x - this.x, dy = o.y - this.y, d2 = dx * dx + dy * dy, d = sqrt(d2) + 1e-6, soft = this.R + o.R;
      const a = 7000 * S * S * S * o.m * o.form / (d2 + soft * soft);
      ax += dx / d * a; ay += dy / d * a;
    }
    // a slow wander, turned back toward the middle near the edges
    this.dir += (rand() - .5) * dt * .6;
    let dxp = cos(this.dir), dyp = sin(this.dir);
    const mX = Sp.W * .14, mY = Sp.H * .14;
    if (this.x < mX) dxp += (mX - this.x) / mX * 1.6; else if (this.x > Sp.W - mX) dxp -= (this.x - Sp.W + mX) / mX * 1.6;
    if (this.y < mY) dyp += (mY - this.y) / mY * 1.6; else if (this.y > Sp.H - mY) dyp -= (this.y - Sp.H + mY) / mY * 1.6;
    this.dir += clamp(((atan2(dyp, dxp) - this.dir + 3 * PI) % TAU) - PI, -1, 1) * dt * .8;
    const relax = .3 * sstep(h.rs * 6, h.rs * 20, r);
    this.vx += (ax + (dxp * this.spd - this.vx) * relax) * dt;
    this.vy += (ay + (dyp * this.spd - this.vy) * relax) * dt;
    const fr = (1 - sstep(h.rs * 3, h.rs * 9, r)) * .5 * dt;         // friction in the inner gas: orbits decay
    this.vx *= 1 - fr; this.vy *= 1 - fr;
    const sp = hyp(this.vx, this.vy), cap = 320 * S;
    if (sp > cap) { this.vx *= cap / sp; this.vy *= cap / sp; }
    this.x += this.vx * dt; this.y += this.vy * dt;
    this.rot += this.spin * dt * mo;

    const odd = Sp.frame & 1;
    this.prep();
    for (const m of this.moons) {
      m.ph += m.w * dt * mo;
      const front = sin(m.ph) > 0;
      if (front && !m.wasFront) m.cross = true;
      if (m.cross && front && cos(m.ph) * Math.sign(m.w) < 0) { m.cross = false; if (this.form === 1) emit({ t: 'moon', x: this.x, k: this.moons.indexOf(m) }); }
      m.wasFront = front;
      if (odd) {
        this.moonPos(m);
        m.tr[m.ti * 2] = WX; m.tr[m.ti * 2 + 1] = WY; m.ti = (m.ti + 1) % TR; m.tn = min(TR, m.tn + 1);
      }
    }
    if (r < h.rs + this.R * .3) swallow(this, 'world');
  }
  moonPos(m) {
    const ex = m.a * cos(m.ph), ey = m.a * sin(m.ph) * m.q, ct = cos(m.tilt), st = sin(m.tilt);
    this.X(ex * ct - ey * st, ex * st + ey * ct);
    return sin(m.ph);
  }

  draw() {
    const R = this.R, P = this.pal, g = this.fade * (.25 + .75 * this.form), sw = 1 - this.form;
    // light from the hole's direction (its disk is the brightest thing here), a little toward us
    let lx = -this.ux, ly = -this.uy, lz = .6; const ln = 1 / hyp(lx, ly, lz); lx *= ln; ly *= ln; lz *= ln;
    for (const m of this.moons) this.drawTrail(m, g);
    if (this.ring) this.drawRing(-1, g, sw);
    for (const m of this.moons) this.drawMoon(m, -1, g);

    const n = min(3400, (PI * R * R * 1.05 * Sp.detail) | 0), ca = cos(this.axis), sa = sin(this.axis);
    for (let i = 0; i < n; i++) {
      const u = fract(.5 + i * G1), v = fract(.5 + i * G2), rr = sqrt(u) * R, an = v * TAU;
      let px = rr * cos(an), py = rr * sin(an);
      const nx = px / R, ny = py / R, nz = sqrt(max(0, 1 - nx * nx - ny * ny));
      const ax = nx * ca + ny * sa, ay = -nx * sa + ny * ca;
      const lon = atan2(ax, nz) + this.rot;
      const band = .5 + .5 * sin(ay * this.bandK + 1.3 * sin(lon * 2 + this.seed) + .55 * sin(lon * 5 - ay * 7));
      mix(P.a, P.b, band);
      const lam = max(0, nx * lx + ny * ly + nz * lz);
      let a = .2 * (.05 + .95 * lam) * (.55 + .45 * nz) * g;
      if (sw > 0) {                                                 // a forming world: dust still spiralling in
        const k = sw * sw, m = 1 + 3 * k * (.4 + u), an2 = an + k * (5 + 4 * u);
        px = rr * m * cos(an2); py = rr * m * sin(an2); a *= 1 - .5 * k;
      }
      this.X(px, py); plot(WX, WY, cR, cG, cB, a);
    }
    // atmosphere: a lit rim
    const na = (TAU * R * 2.2) | 0, at = P.atm;
    for (let i = 0; i < na; i++) {
      const u = fract(.5 + i * G1), an = fract(.5 + i * G2) * TAU, rr = R * (1 + u * .16), c = cos(an), s = sin(an);
      const lit = max(0, c * lx + s * ly) * .85 + .15;
      this.X(rr * c, rr * s); plot(WX, WY, at[0], at[1], at[2], .1 * lit * (1 - u) * g);
    }
    if (this.ring) this.drawRing(1, g, sw);
    for (const m of this.moons) this.drawMoon(m, 1, g);
  }
  drawRing(side, g, sw) {
    const R = this.R, P = this.pal, n = min(2400, (R * 52 * (this.rOut - this.rIn) * Sp.detail) | 0);
    const ct = cos(this.rTilt), st = sin(this.rTilt), q = this.rQ, R2 = R * R, T = Sp.T * Sp.motion;
    for (let i = 0; i < n; i++) {
      const u = fract(.5 + i * G1), v = fract(.5 + i * G2);
      if (abs(u - this.rGap) < .05) continue;
      const rf = this.rIn + (this.rOut - this.rIn) * u, rr = R * rf * (1 + sw * 2.5);
      const ph = v * TAU + T * .5 * Math.pow(this.rIn / rf, 1.5) + sw * 4;
      const s = sin(ph);
      if (side < 0 ? s >= 0 : s < 0) continue;
      const ex = rr * cos(ph), ey = rr * s * q, lx = ex * ct - ey * st, ly = ex * st + ey * ct;
      if (side < 0 && lx * lx + ly * ly < R2) continue;               // behind the planet
      const dens = .5 + .5 * sin(u * 41 + this.seed);
      mix(P.ring, P.atm, u);
      this.X(lx, ly); plot(WX, WY, cR, cG, cB, .1 * dens * g * (1 - .45 * abs(u - .5)));
    }
  }
  drawMoon(m, side, g) {
    const z = this.moonPos(m), x = WX, y = WY;
    if (side < 0 ? z >= 0 : z < 0) return;
    if (side < 0) { const dx = x - this.x, dy = y - this.y; if (dx * dx + dy * dy < this.R * this.R * this.sa) return; }
    const c = m.col;
    glow(x, y, m.r * 1.9, c[0], c[1], c[2], .55 * g);
  }
  drawTrail(m, g) {
    const c = m.col, n = m.tn, R2 = this.R * this.R;
    for (let k = 1; k < n; k++) {
      const idx = (m.ti - 1 - k + TR * 2) % TR, x = m.tr[idx * 2], y = m.tr[idx * 2 + 1], f = 1 - k / TR;
      const dx = x - this.x, dy = y - this.y;
      if (dx * dx + dy * dy < R2) continue;
      plot(x, y, c[0], c[1], c[2], .22 * f * f * g);
      if (k < 18) plot(x + 1, y, c[0], c[1], c[2], .08 * f * g);
    }
  }
}

/* ============================== YOUNG STARS ============================== */
let birthClock = 0;
function birthStars(dt) {
  birthClock += dt;
  if (birthClock < 1.1) return;
  birthClock = 0;
  const gw = Gas.gw, gh = Gas.gh;
  let best = -1, bd = 0, mean = 0;
  for (let t = 0; t < 14; t++) {
    const c = ((rand() * gh) | 0) * gw + ((rand() * gw) | 0), d = Gas.density(c);
    mean += d; if (d > bd) { bd = d; best = c; }
  }
  Gas.dmean += (mean / 14 - Gas.dmean) * .2;
  const cap = Sp.W * Sp.H > 6e5 ? 30 : 18;
  if (best < 0 || bd < Gas.dmean * 2.4 || Sp.young.length >= cap || rand() > .6) return;
  const x = ((best % gw) + rand()) * Gas.GS, y = (((best / gw) | 0) + rand()) * Gas.GS, h = Sp.hole;
  if (hyp(x - h.x, y - h.y) < h.rs * 4) return;
  addYoung(x, y, 0);
  Sp.count.born++;
  emit({ t: 'star', x });
}
function addYoung(x, y, age) {
  const tint = LCOL[(rand() * 3) | 0];
  Sp.young.push({ x, y, vx: 0, vy: 0, age, life: 60 + rand() * 70, s: .7 + rand() * .7,
    c: [200 + 55 * tint[0], 200 + 55 * tint[1], 200 + 55 * tint[2]] });
}
function stepYoung(dt) {
  const h = Sp.hole, mo = Sp.motion;
  for (const s of Sp.young) {
    s.age += dt;
    Gas.flowAt(s.x, s.y, Sp.T * mo, 0);
    const r = holePull(s.x, s.y, 1.2);
    s.vx += (HA[0] - HA[1] * .5 + (FV[0] * .3 * mo - s.vx) * .4) * dt;
    s.vy += (HA[1] + HA[0] * .5 + (FV[1] * .3 * mo - s.vy) * .4) * dt;
    s.x += s.vx * dt; s.y += s.vy * dt;
    if (r < h.rs) { swallow(s, 'star'); continue; }
    if (s.age > s.life || s.x < -50 || s.y < -50 || s.x > Sp.W + 50 || s.y > Sp.H + 50) s.dead = true;
  }
  Sp.young = Sp.young.filter(s => !s.dead);
}
function drawYoung() {
  const S = Sp.S, mo = Sp.motion;
  for (const s of Sp.young) {
    const fl = exp(-s.age * 1.1) * (mo < .9 ? .5 : 1), env = min(1, s.age * 2.5 + .2) * (1 - sstep(s.life - 8, s.life, s.age));
    const c = s.c, tw = mo > .9 ? 1 + .18 * sin(Sp.T * 3.1 + s.life) : 1;
    glow(s.x, s.y, (1.4 + s.s + fl * 4) * S, c[0], c[1], c[2], (.32 + fl * 1.4) * env * tw);
    const L = (5 + 30 * fl) * S * s.s * tw;
    for (let k = 2; k < L; k++) {
      const f = 1 - k / L, a = .32 * f * f * (.35 + fl) * env;
      plot(s.x + k, s.y, c[0], c[1], c[2], a); plot(s.x - k, s.y, c[0], c[1], c[2], a);
      plot(s.x, s.y + k, c[0], c[1], c[2], a); plot(s.x, s.y - k, c[0], c[1], c[2], a);
    }
  }
}

/* ============================== SWALLOWING =============================== */
function swallow(o, kind) {
  if (o.dead) return;
  o.dead = true;
  const h = Sp.hole, size = kind === 'world' ? clamp(o.R / (20 * Sp.S), .5, 2) : .35;
  Sp.count.swallowed++;
  h.flash = min(2, h.flash + size * .8);
  h.m = min(1.7, h.m + (kind === 'world' ? .05 * o.m + .02 : .01));
  const col = kind === 'world' ? o.pal.atm : o.c;
  Sp.bursts.push({ x: h.x, y: h.y, age: 0, dur: kind === 'world' ? 1.4 : .9, size, col });
  emit({ t: 'swallow', x: h.x, size, kind });
}
function drawBursts(dt) {
  const S = Sp.S, mo = Sp.motion < .9 ? .45 : 1;
  for (const b of Sp.bursts) {
    b.age += dt;
    const t = b.age / b.dur, h = Sp.hole, cx = b.at ? b.x : h.x, cy = b.at ? b.y : h.y, base = b.at ? 12 * S : h.rs;
    if (t >= 1) continue;
    const rad = base * (1.2 + t * (3 + 5 * b.size)), a = (1 - t) * (1 - t) * .5 * mo, n = (90 + 80 * b.size) | 0;
    for (let i = 0; i < n; i++) {
      const an = i / n * TAU + b.age * .8, j = 1 + .12 * sin(i * 7.3 + b.age * 9);
      plot(cx + cos(an) * rad * j, cy + sin(an) * rad * j * .82, b.col[0], b.col[1], b.col[2], a);
    }
    if (t < .3) glow(cx, cy, base * (2.2 + b.size * 2), 255, 235, 210, (1 - t / .3) * .5 * mo);
  }
  Sp.bursts = Sp.bursts.filter(b => b.age < b.dur);
}

/* ============================ THE BLACK HOLE ============================= */
const DISK = { white: [255, 244, 222], amber: [255, 158, 72], rose: [238, 78, 140], violet: [140, 70, 230] };
const TILT = -.2, QD = .23;
function diskCol(t) {
  if (t < .22) mix(DISK.white, DISK.amber, t / .22);
  else if (t < .6) mix(DISK.amber, DISK.rose, (t - .22) / .38);
  else mix(DISK.rose, DISK.violet, (t - .6) / .4);
}
function drawDisk(near) {
  const h = Sp.hole, rsh = h.rs, rin = rsh * 1.55, rout = rsh * 5.6, n = (2600 * Sp.detail) | 0;
  const ct = cos(TILT), st = sin(TILT), fl = 1 + h.flash * .8, sp = h.spin;
  for (let i = 0; i < n; i++) {
    const u = fract(.5 + i * G1), v = fract(.5 + i * G2), t = Math.pow(u, 1.5), r = rin + (rout - rin) * t;
    const ph = v * TAU + sp * 2.6 * Math.pow(rin / r, 1.5);
    const s = sin(ph), c = cos(ph);
    if (near ? s < 0 : s >= 0) continue;
    const arms = .5 + .5 * cos(2 * (ph - sp * .7) + 5.5 * log(r / rin));
    const a = (.26 * Math.pow(1 - t, 1.3) + .025) * (.45 + .55 * arms) * (1 + .6 * c) * fl;
    diskCol(t);
    const ex = r * c, ey = r * s * QD;
    const x = h.x + ex * ct - ey * st, y = h.y + ex * st + ey * ct;
    if (!near) {
      const dx = x - h.x, dy = y - h.y;
      if (dx * dx + dy * dy > rsh * rsh * 1.1) plot(x, y, cR, cG, cB, a);
      // the far side, bent up and over the shadow
      const rho = rsh * 1.1 + (r - rin) * .42, ix = rho * c, iy = -rho * abs(s) - rsh * .04;
      plot(h.x + ix * ct - iy * st, h.y + ix * st + iy * ct, cR, cG, cB, a * .8);
    } else {
      plot(x, y, cR, cG, cB, a);
      // and a thin secondary image under it
      const rho = rsh * 1.04 + (r - rin) * .16, ix = rho * c, iy = rho * abs(s);
      plot(h.x + ix * ct - iy * st, h.y + ix * st + iy * ct, cR, cG, cB, a * .2);
    }
  }
  if (near) {                                                     // photon ring
    const m = (TAU * rsh * 2.5) | 0;
    for (let i = 0; i < m; i++) { const an = i / m * TAU; plot(h.x + cos(an) * rsh * 1.06, h.y + sin(an) * rsh * 1.06, 255, 236, 210, .1 * fl); }
  }
}
function clearShadow() {
  const h = Sp.hole, R = h.rs * 1.08, W = Sp.W, P = Sp.pix;
  const x0 = max(0, flr(h.x - R)), x1 = min(W - 1, Math.ceil(h.x + R)), y0 = max(0, flr(h.y - R)), y1 = min(Sp.H - 1, Math.ceil(h.y + R));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const r = hyp(x - h.x, y - h.y), f = sstep(h.rs * .86, R, r);
    if (f >= 1) continue;
    const k = (y * W + x) << 2; P[k] *= f; P[k + 1] *= f; P[k + 2] *= f;
  }
}
function stepHole(dt) {
  const h = Sp.hole, k = min(1, dt * 13), ox = h.x, oy = h.y;
  h.x += (h.tx - h.x) * k; h.y += (h.ty - h.y) * k;
  h.vx = (h.x - ox) / max(dt, 1e-3); h.vy = (h.y - oy) / max(dt, 1e-3);
  h.m += (1 - h.m) * dt / 45;
  h.rs = 19 * Sp.S * sqrt(h.m);
  h.flash *= exp(-dt * 2.2);
  h.spin += dt * Sp.motion;
}

/* ============================== POPULATION =============================== */
function targetWorlds() { return clamp(Math.round(Sp.W * Sp.H / 2.8e5), 3, 5); }
let edgeClock = 3;
function edgeSpawn(dt) {
  const live = Sp.bodies.length;
  if (live >= targetWorlds()) { edgeClock = 3 + rand() * 4; return; }
  edgeClock -= dt;
  if (edgeClock > 0) return;
  edgeClock = 4 + rand() * 5;
  const W = Sp.W, H = Sp.H, S = Sp.S, side = (rand() * 4) | 0, R = (13 + rand() * 15) * S, pad = R * 3 + 30 * S;
  const x = side === 0 ? -pad : side === 1 ? W + pad : W * (.15 + .7 * rand());
  const y = side === 2 ? -pad : side === 3 ? H + pad : H * (.15 + .7 * rand());
  const tx = W * (.3 + .4 * rand()), ty = H * (.3 + .4 * rand()), d = atan2(ty - y, tx - x), v = (18 + rand() * 12) * S;
  Sp.bodies.push(new World(x, y, { R: R / S, vx: cos(d) * v, vy: sin(d) * v, dir: d, fadeIn: true }));
}
function cull() {
  const W = Sp.W, H = Sp.H;
  for (const b of Sp.bodies) {
    if (b.dead || b.age < 8) continue;
    const pad = b.R * 4 + 120 * Sp.S, outX = b.x < -pad ? -1 : b.x > W + pad ? 1 : 0, outY = b.y < -pad ? -1 : b.y > H + pad ? 1 : 0;
    if ((outX && outX * b.vx > 0) || (outY && outY * b.vy > 0)) b.dead = true;
  }
}
function mergeWorlds() {
  const L = Sp.bodies;
  for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
    const a = L[i], b = L[j];
    if (a.dead || b.dead || a.form < 1 || b.form < 1) continue;
    if (hyp(a.x - b.x, a.y - b.y) > (a.R + b.R) * .75) continue;
    const big = a.R >= b.R ? a : b, small = big === a ? b : a, ma = big.m, mb = small.m;
    big.vx = (big.vx * ma + small.vx * mb) / (ma + mb); big.vy = (big.vy * ma + small.vy * mb) / (ma + mb);
    big.R = min(44 * Sp.S, Math.cbrt(big.R ** 3 + small.R ** 3));
    for (const m of small.moons) if (!big.addMoon()) break;
    if (!big.ring && small.ring) big.ring = true;
    small.dead = true;
    Sp.bursts.push({ x: big.x, y: big.y, age: 0, dur: 1, size: .6, col: small.pal.atm, at: true });
    Sp.count.formed++;
    emit({ t: 'formed', x: big.x, R: big.R / Sp.S, merge: true });
  }
}

const Space = {
  reset() {
    const W = Sp.W, H = Sp.H, h = Sp.hole;
    h.x = h.tx = W * (W > H ? .64 : .5); h.y = h.ty = H * (W > H ? .52 : .58); h.m = 1; h.flash = 0; h.rs = 19 * Sp.S;
    Sp.bodies = []; Sp.young = []; Sp.bursts = [];
    const n = targetWorlds(), spots = [];
    for (let k = 0; k < n; k++) {
      let x = 0, y = 0;
      for (let t = 0; t < 40; t++) {
        x = W * (.12 + .76 * rand()); y = H * (.16 + .66 * rand());
        if (hyp(x - h.x, y - h.y) > min(W, H) * .3 && spots.every(([a, b]) => hyp(a - x, b - y) > min(W, H) * .22)) break;
      }
      spots.push([x, y]);
      Sp.bodies.push(new World(x, y, { R: 14 + k * 4 + rand() * 5, pal: k % PAL.length, moons: k === 1 ? 2 : (rand() * 2.5) | 0, ring: k === 0 || k === 2 || rand() < .5 }));
    }
    for (let k = 0; k < 6; k++) addYoung(rand() * W, rand() * H, 8 + rand() * 30);
    Sp.count.swallowed = Sp.count.formed = Sp.count.born = 0;
  },
  seed(x, y) {
    if (Sp.bodies.filter(b => !b.dead).length >= 9) return false;
    const h = Sp.hole;
    if (hyp(x - h.x, y - h.y) < h.rs * 3) return false;
    Sp.bodies.push(new World(x, y, { form: 0, vx: (rand() - .5) * 8 * Sp.S, vy: (rand() - .5) * 8 * Sp.S, R: 12 + rand() * 13, moons: (rand() * 2) | 0 }));
    emit({ t: 'seed', x });
    return true;
  },
  worldAt(x, y) {
    for (const b of Sp.bodies) if (!b.dead && hyp(x - b.x, y - b.y) < b.R * 1.5 + 6 * Sp.S) return b;
    return null;
  },
  step(dt) {
    Sp.frame++;
    stepHole(dt);
    Gas.step(dt);
    for (const b of Sp.bodies) if (!b.dead) b.update(dt, Sp.bodies);
    mergeWorlds(); cull();
    Sp.bodies = Sp.bodies.filter(b => !b.dead);
    birthStars(dt); stepYoung(dt);
    edgeSpawn(dt);
    let ten = 0; const h = Sp.hole;
    for (const b of Sp.bodies) ten += 1 - sstep(h.rs * 4, h.rs * 16, b.hr);
    Sp.tension += (min(1, ten) - Sp.tension) * min(1, dt * 2);
  },
  draw(dt) {
    drawStars();
    drawDisk(false);
    drawYoung();
    for (const b of Sp.bodies) b.draw();
    drawBursts(dt);
    clearShadow();
    drawDisk(true);
    Gas.render();
  }
};
