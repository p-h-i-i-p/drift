// The continent: outline, ranges, rivers, settlement sites, territories and the contact graph between them.
//
// Everything is worked out on one square lattice of heights and then vectorised, so the coast, the
// territories and the borders are the *same* curves, not three approximations of each other.
//
// Besides coast, sites and links a world also carries: ridges (crest lines, for drawing), tributaries, depths (sea contours).
import { rng, clamp, lerp } from './util.js';

const SIZE = 1000;
const H = 5;                       // lattice step in world units
const N = SIZE / H + 1, NN = N * N;
const SEA = -1;
const TAU = Math.PI * 2;
const D8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];
const STEP8 = D8.map(([x, y]) => y * N + x);
const LEN8 = D8.map(([x, y]) => H * Math.hypot(x, y));

const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const smax = (a, b, k) => { const h = Math.max(0, k - Math.abs(a - b)) / k; return Math.max(a, b) + h * h * k / 4; };
const smin = (a, b, k) => -smax(-a, -b, k);
const polar = (c, a, r) => [c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r];
const angleGap = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const nodeOf = (x, y) => clamp(Math.round(y / H), 0, N - 1) * N + clamp(Math.round(x / H), 0, N - 1);

// ---------------------------------------------------------------- small tools

function makeNoise(r) {            // gradient noise, about -1..1
  const p = r.shuffle([...Array(256).keys()]), perm = new Uint8Array(512), gx = new Float32Array(256), gy = new Float32Array(256);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  for (let i = 0; i < 256; i++) { const a = r.next() * TAU; gx[i] = Math.cos(a) * 1.5; gy[i] = Math.sin(a) * 1.5; }
  const noise = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), u = x - xi, v = y - yi, X = xi & 255, Y = yi & 255;
    const a = perm[perm[X] + Y], b = perm[perm[X + 1] + Y], c = perm[perm[X] + Y + 1], d = perm[perm[X + 1] + Y + 1];
    const s = u * u * u * (u * (u * 6 - 15) + 10), t = v * v * v * (v * (v * 6 - 15) + 10);
    const n0 = gx[a] * u + gy[a] * v, n1 = gx[b] * (u - 1) + gy[b] * v;
    const n2 = gx[c] * u + gy[c] * (v - 1), n3 = gx[d] * (u - 1) + gy[d] * (v - 1);
    return (n0 + s * (n1 - n0)) * (1 - t) + (n2 + s * (n3 - n2)) * t;
  };
  noise.fbm = (x, y, octaves) => {
    let sum = 0, amp = 1, total = 0;
    for (let o = 0; o < octaves; o++) { sum += amp * noise(x + o * 17.3, y - o * 9.7); total += amp; amp *= .5; x *= 2.03; y *= 2.03; }
    return sum / total;
  };
  return noise;
}

class Heap {                       // binary min-heap of (key, node)
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    const { k, v } = this; let i = k.length; k.push(key); v.push(val);
    while (i) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop() {                          // leaves the key in topKey, returns the node
    const { k, v } = this, val = v[0]; this.topKey = k[0];
    const key = k.pop(), last = v.pop(), n = k.length;
    if (n) {
      let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && k[c + 1] < k[c]) c++; if (k[c] >= key) break; k[i] = k[c]; v[i] = v[c]; i = c; }
      k[i] = key; v[i] = last;
    }
    return val;
  }
}

// Distance from every node of an n x n lattice to the nearest of `pts` (two sweeps that hand on the nearest point).
function distanceTo(pts, n = N, h = H, ox = 0, oy = 0) {
  const px = new Float32Array(n * n), py = new Float32Array(n * n), d = new Float32Array(n * n).fill(1e9);
  for (const p of pts) {
    const i = Math.floor((p[0] - ox) / h), j = Math.floor((p[1] - oy) / h);
    for (let b = j; b < j + 2; b++) for (let a = i; a < i + 2; a++) if (a >= 0 && b >= 0 && a < n && b < n) {
      const dx = ox + a * h - p[0], dy = oy + b * h - p[1], e = dx * dx + dy * dy, k = b * n + a;
      if (e < d[k]) { d[k] = e; px[k] = p[0]; py[k] = p[1]; }
    }
  }
  const from = (k, x, y, q) => {   // would node q's nearest point also be nearer to k?
    if (d[q] >= 1e9) return;
    const dx = x - px[q], dy = y - py[q], e = dx * dx + dy * dy;
    if (e < d[k]) { d[k] = e; px[k] = px[q]; py[k] = py[q]; }
  };
  for (const s of [1, -1]) {       // down the lattice, then back up
    const start = s > 0 ? 0 : n - 1, end = s > 0 ? n : -1;
    for (let j = start; j !== end; j += s) {
      const y = oy + j * h, above = j !== start;
      for (let i = start; i !== end; i += s) {
        const k = j * n + i, x = ox + i * h;
        if (i !== start) { from(k, x, y, k - s); if (above) from(k, x, y, k - s * n - s); }
        if (above) { from(k, x, y, k - s * n); if (i !== end - s) from(k, x, y, k - s * n + s); }
      }
      for (let i = end - 2 * s; i !== start - s; i -= s) { const k = j * n + i; from(k, ox + i * h, y, k + s); }
    }
  }
  for (let k = 0; k < d.length; k++) d[k] = Math.sqrt(d[k]);
  return d;
}

function components(inside) {      // 4-connected parts of the nodes where inside(k); returns {id, sizes, first}
  const id = new Int32Array(NN).fill(-1), sizes = [], stack = [];
  for (let s = 0; s < NN; s++) {
    if (id[s] >= 0 || !inside(s)) continue;
    const c = sizes.length; let n = 0; id[s] = c; stack.push(s);
    while (stack.length) {
      const k = stack.pop(), i = k % N; n++;
      if (i && id[k - 1] < 0 && inside(k - 1)) { id[k - 1] = c; stack.push(k - 1); }
      if (i < N - 1 && id[k + 1] < 0 && inside(k + 1)) { id[k + 1] = c; stack.push(k + 1); }
      if (k >= N && id[k - N] < 0 && inside(k - N)) { id[k - N] = c; stack.push(k - N); }
      if (k < NN - N && id[k + N] < 0 && inside(k + N)) { id[k + N] = c; stack.push(k + N); }
    }
    sizes.push(n);
  }
  return { id, sizes };
}

export function ringArea(ring) {   // signed
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  return a / 2;
}

const segDist = (px, py, ax, ay, bx, by) => {      // [distance, position along the segment 0..1]
  const dx = bx - ax, dy = by - ay, t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return [Math.hypot(px - ax - t * dx, py - ay - t * dy), t];
};

function spline(ctrl, step) {      // Catmull-Rom through the control points, sampled about every `step` units
  const out = [];
  for (let i = 0; i < ctrl.length - 1; i++) {
    const p1 = ctrl[i], p2 = ctrl[i + 1], p0 = ctrl[i - 1] || [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]], p3 = ctrl[i + 2] || [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];
    const n = Math.max(1, Math.round(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map(c => .5 * (2 * p1[c] + (p2[c] - p0[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * t3)));
    }
  }
  out.push(ctrl[ctrl.length - 1].slice());
  return out;
}

function simplify(pts, tol) {      // Douglas-Peucker, ends kept
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(); let worst = tol, at = -1;
    for (let i = a + 1; i < b; i++) { const d = segDist(pts[i][0], pts[i][1], pts[a][0], pts[a][1], pts[b][0], pts[b][1])[0]; if (d > worst) { worst = d; at = i; } }
    if (at > 0) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

function relaxLine(pts, rounds) {  // in place, ends held
  for (let q = 0; q < rounds; q++) for (let i = 1, prev = pts[0]; i < pts.length - 1; i++) {
    const p = pts[i]; pts[i] = [0, 1].map(c => p[c] * .5 + (prev[c] + pts[i + 1][c]) * .25); prev = p;
  }
  return pts;
}

// Four-point subdivision: twice the points, still through the old ones, smooth at any zoom. `get` may look past the ends.
const midpoint = (get, i) => [0, 1].map(c => (9 * (get(i)[c] + get(i + 1)[c]) - get(i - 1)[c] - get(i + 2)[c]) / 16);

function resample(pts, step) {     // even spacing along the line, ends kept
  const s = [0]; for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = s[s.length - 1], n = Math.max(1, Math.round(total / step)), out = [pts[0]];
  for (let k = 1, i = 1; k < n; k++) {
    const at = total * k / n; while (s[i] < at) i++;
    const t = (at - s[i - 1]) / (s[i] - s[i - 1] || 1);
    out.push([lerp(pts[i - 1][0], pts[i][0], t), lerp(pts[i - 1][1], pts[i][1], t)]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

const round = v => Math.round(v * 100) / 100;

// ---------------------------------------------------------------- outline

// The tectonic plan. Ranges come first because the outline follows them: where a range runs out to sea there is a
// peninsula, and gulfs open between ranges. Angles are seen from the middle of the continent.
function makePlan(r) {
  const c = [500 + r.range(-18, 18), 500 + r.range(-18, 18)];
  const th = r.next() * TAU, side = r.chance(.5) ? 1 : -1;
  const bow = side * r.range(30, 105), bend = r.range(-45, 45);
  const across = (t, off) => { const p = polar(c, th, t); return [p[0] - Math.sin(th) * off, p[1] + Math.cos(th) * off]; };
  // Main range: right across the land, bowed to one side so that the other side is one broad lowland.
  const main = [across(-470, bow * .2 - bend), across(-250, bow * .8 - bend * .4), across(-60, bow * 1.05), across(130, bow * .9 + bend * .5), across(300, bow * .4 + bend), across(470, bow * .1 + bend * 1.6)];
  const form = r.weighted([['fork', 5], ['twin', 3], ['cross', 3]], x => x[1])[0];
  const root = across(r.range(-70, 90), bow * 1.02);
  const branchAngle = th + side * (Math.PI / 2 + r.range(-.45, .45));
  const sweep = r.range(-60, 60);
  const branch = (a, from, r0, r1) => {
    const at = (d, off) => [from[0] + Math.cos(a) * d - Math.sin(a) * off, from[1] + Math.sin(a) * d + Math.cos(a) * off];
    return [at(r0, 0), at(lerp(r0, r1, .35), sweep * .5), at(lerp(r0, r1, .7), sweep), at(r1, sweep * .8)];
  };
  const spines = [main];
  if (form === 'fork') spines.push(branch(branchAngle, root, 22, 460));
  if (form === 'twin') spines.push(branch(th + r.range(-.35, .35) + (r.chance(.5) ? Math.PI : 0), across(r.range(-40, 40), -side * r.range(170, 215)), -150, 170));
  if (form === 'cross') { spines.push(branch(branchAngle, root, 22, 430)); spines.push(branch(th - side * (Math.PI / 2 + r.range(-.35, .35)), across(r.range(-120, 150), bow), 165, 430)); }

  const taken = [];                // directions already used by a feature
  const free = (gap, tries = 40) => { for (let i = 0; i < tries; i++) { const a = r.next() * TAU; if (taken.every(t => angleGap(a, t.a) > gap + t.w)) return a; } return null; };
  const tipDir = r.chance(.5) ? th : th + Math.PI;
  const pens = [{ a: tipDir, w: .2, base: 300, len: 480, r0: 95, r1: 34 }];
  taken.push({ a: tipDir, w: .28 });
  if (form !== 'twin' && r.chance(.7)) { pens.push({ a: branchAngle, w: .15, base: 300, len: 455, r0: 80, r1: 32 }); taken.push({ a: branchAngle, w: .22 }); }
  // One gulf that cuts deep, then a few bays.
  const bays = [];
  const gulfDirs = [branchAngle + .85, branchAngle - .85, th - side * Math.PI / 2 + r.range(-.4, .4)].filter(a => taken.every(t => angleGap(a, t.a) > .35 + t.w));
  const gulf = gulfDirs.length ? r.pick(gulfDirs) : free(.4);
  if (gulf !== null) { bays.push({ a: gulf, depth: r.range(215, 265), r0: r.range(88, 118), r1: r.range(20, 32), bend: r.range(-.35, .35) }); taken.push({ a: gulf, w: .35 }); }
  for (let i = 0, n = 3 + r.int(2); i < n; i++) {
    const a = free(.3); if (a === null) break;
    bays.push({ a, depth: r.range(300, 365), r0: r.range(48, 78), r1: r.range(20, 34), bend: r.range(-.3, .3) }); taken.push({ a, w: .16 });
  }
  // Islands mostly take the corners of the square, where the rounded continent leaves room.
  const isles = [], want = 2 + r.int(3), corners = r.shuffle([0, 1, 2, 3]).map(i => Math.PI / 4 + i * Math.PI / 2 + r.range(-.22, .22));
  const spots = gulf !== null && r.chance(.45) ? [gulf + r.range(-.1, .1), ...corners] : corners;
  for (const a of spots) {
    if (isles.length >= want) break;
    if (isles.some(i => angleGap(i.a, a) < .6) || pens.some(p => angleGap(p.a, a) < .34)) continue;
    const big = isles.length === 0 || r.chance(.35), size = big ? r.range(56, 74) : r.range(42, 54);
    const lean = a + Math.PI / 2 + r.range(-.5, .5), long = size * r.range(.35, .95);
    // as far out as the margin allows, minus a little
    let d = 700; const reach = size + long * .55 + 56;
    while (d > 330) { const p = polar(c, a, d); if (Math.min(p[0], p[1], SIZE - p[0], SIZE - p[1]) > reach) break; d -= 6; }
    const m = polar(c, a, d - r.range(0, 14));
    const kink = polar(m, lean + Math.PI / 2, size * r.range(-.45, .45)), thin = size * r.range(.72, .92);
    isles.push({ a, p: polar(m, lean, -long * .75), m: kink, q: polar(m, lean, long * .75), r0: thin * r.range(.6, .95), rm: thin, r1: thin * r.range(.5, .85) });
  }
  const wob = [2, 3, 4, 5].map((k, i) => ({ k, amp: [.045, .05, .028, .024][i] * r.range(.4, 1.25), ph: r.next() * TAU }));
  return { c, th, side, form, spines, pens, bays, isles, wob, target: r.range(.515, .56), strait: r.range(38, 52) };
}

const taper = (x, y, a, b, r0, r1) => {              // signed distance to a capsule whose radius runs from r0 to r1
  const ux = b[0] - a[0], uy = b[1] - a[1], t = clamp(((x - a[0]) * ux + (y - a[1]) * uy) / (ux * ux + uy * uy || 1), 0, 1), dx = x - a[0] - t * ux, dy = y - a[1] - t * uy;
  return r0 + (r1 - r0) * t - Math.sqrt(dx * dx + dy * dy);
};

// Signed "distance" to the shore in world units, positive on land.
function makeShape(plan, noise) {
  const { c, wob } = plan;
  const pens = plan.pens.map(p => ({ ...p, from: polar(c, p.a, p.base), to: polar(c, p.a + p.w * .5, p.len) }));
  const bays = plan.bays.map(b => ({ ...b, from: polar(c, b.a, 560), mid: polar(c, b.a, lerp(b.depth, 560, .45)), to: polar(c, b.a + b.bend, b.depth) }));
  return (x, y, R, fine) => {
    const wx = x + 42 * noise.fbm(x / 170, y / 170, 2), wy = y + 42 * noise.fbm(x / 170 + 31, y / 170 - 47, 2);
    const dx = wx - c[0], dy = wy - c[1], a = Math.atan2(dy, dx);
    let rr = 1 - .05 * Math.cos(4 * a); for (const w of wob) rr += w.amp * Math.cos(w.k * a + w.ph);
    let s = R * rr - Math.hypot(dx, dy);
    for (const p of pens) s = smax(s, taper(wx, wy, p.from, p.to, p.r0, p.r1), 50);
    for (const b of bays) s = smin(s, -Math.max(taper(wx, wy, b.from, b.mid, b.r0 * 1.15, b.r0 * .8), taper(wx, wy, b.mid, b.to, b.r0 * .8, b.r1)), 40);
    // Keep clear of the frame, along an uneven line so that the shore never runs parallel to it.
    const ex = Math.min(x, SIZE - x), ey = Math.min(y, SIZE - y), round = 250, qx = Math.max(0, round - ex), qy = Math.max(0, round - ey);
    const edge = Math.min(Math.max(ex, ey) > round && Math.min(ex, ey) > round ? 1e3 : round - Math.hypot(qx, qy), 1e3);
    let isle = -1e3;
    for (const i of plan.isles) isle = Math.max(isle, taper(wx, wy, i.p, i.m, i.r0, i.rm), taper(wx, wy, i.m, i.q, i.rm, i.r1));
    s = smin(s, -(isle + plan.strait), 16);
    s = Math.max(s, isle);
    const rough = .55 + .75 * smooth(-.35, .5, noise(x / 230 + 5, y / 230 + 9));
    s += (10 + 22 * rough) * noise.fbm(x / 88, y / 88, fine ? 4 : 1);
    if (fine) s += rough * rough * 6 * noise(x / 23, y / 23);
    s = smin(s, edge - 46 - 58 * smooth(-.55, .6, noise(x / 150 - 8, y / 150 + 3)) - 8 * noise(x / 40, y / 40 + 11), 18);
    return s;
  };
}

function makeLand(plan, noise) {
  const shape = makeShape(plan, noise);
  // Size the continent on a coarse lattice so that land takes the wanted share of the square.
  const share = R => { let n = 0, m = 0; for (let y = 12; y < SIZE; y += 25) for (let x = 12; x < SIZE; x += 25) { m++; if (shape(x, y, R, false) > 0) n++; } return n / m; };
  let lo = 340, hi = 540; for (let i = 0; i < 6; i++) { const mid = (lo + hi) / 2; if (share(mid) < plan.target) lo = mid; else hi = mid; }
  const R = (lo + hi) / 2, s = new Float32Array(NN);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) s[j * N + i] = shape(i * H, j * H, R, true) || .01;

  // No lakes: water that cannot reach the frame becomes land.
  const water = components(k => s[k] <= 0), open = water.id[0];
  for (let k = 0; k < NN; k++) if (s[k] <= 0 && water.id[k] !== open) s[k] = .6;
  // No land that touches only corner to corner (it would pinch the outline to a point).
  for (let round = 0, found = true; found && round < 8; round++) {
    found = false;
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
      const k = j * N + i, a = s[k] > 0, b = s[k + 1] > 0, c = s[k + N] > 0, d = s[k + N + 1] > 0;
      if (a === d && b === c && a !== b) { const [p, q] = a ? [k, k + N + 1] : [k + 1, k + N]; s[s[p] < s[q] ? p : q] = -.6; found = true; }
    }
  }
  const land = components(k => s[k] > 0), minNodes = 420 / (H * H);
  for (let k = 0; k < NN; k++) if (land.id[k] >= 0 && land.sizes[land.id[k]] < minNodes) { s[k] = -Math.max(.6, s[k]); land.id[k] = -1; }
  return { s, mass: land.id, sizes: land.sizes };
}

// ---------------------------------------------------------------- ranges

// Crest lines with heights: each range is a main crest with passes, and spurs that run down from it on both sides.
function makeRidges(plan, s, r, noise) {
  const inland = (x, y) => s[nodeOf(x, y)];
  const ridges = []; let massif = null;
  const clear = (x, y, gap, skip) => ridges.every(g => g === skip || g.pts.every(p => Math.hypot(p[0] - x, p[1] - y) > gap));
  plan.spines.forEach((ctrl, index) => {
    const line = spline(ctrl, 11).map(([x, y]) => [x + 13 * noise.fbm(x / 70, y / 70 + 40, 2) + r.range(-2.4, 2.4), y + 13 * noise.fbm(x / 70 + 60, y / 70, 2) + r.range(-2.4, 2.4)]);
    // Only the longest stretch that stays on dry land.
    let best = [], run = [];
    for (const p of [...line, null]) { if (p && inland(p[0], p[1]) > 20) run.push(p); else { if (run.length > best.length) best = run; run = []; } }
    if (best.length < 9) return;
    const n = best.length, L = n * 11, t0 = index ? r.range(.3, .6) : r.range(.32, .68);
    if (!index) massif = best[Math.round(t0 * (n - 1))];
    const passes = index ? [r.range(.2, .8)] : [t0 < .5 ? r.range(.72, .84) : r.range(.16, .28), t0 < .5 ? r.range(.05, .12) : r.range(.88, .95)];
    const height = i => {
      const t = i / (n - 1), at = i * 11;
      let h = (index ? .62 : .72) + .2 * noise(i / 5.5, index * 9 + 3) + (index ? .08 : .3) * Math.exp(-(((t - t0) * L / 95) ** 2));
      for (const p of passes) h *= 1 - .5 * Math.exp(-(((t - p) * L / 20) ** 2));
      return clamp(h * lerp(.35, 1, smooth(0, 80, Math.min(at, L - at))), .15, 1);
    };
    const crest = { pts: best.map((p, i) => [p[0], p[1], height(i)]), order: 0, range: index };
    ridges.push(crest);
    // Spurs
    let sideNow = 1;
    for (let at = r.range(4, 10); at < L - 14; at += r.range(11, 19)) {
      const i = clamp(Math.floor(at / 11), 1, n - 2), [x, y, h] = crest.pts[i];
      const tx = crest.pts[i + 1][0] - crest.pts[i - 1][0], ty = crest.pts[i + 1][1] - crest.pts[i - 1][1], dir = Math.atan2(ty, tx);
      const down = crest.pts[Math.min(n - 1, i + 2)][2] < crest.pts[Math.max(0, i - 2)][2] ? 1 : -1;
      sideNow = r.chance(.88) ? -sideNow : sideNow;
      addSpur(x, y, h * .93, dir + sideNow * (Math.PI / 2 - down * r.range(.1, .55)), h * r.range(48, 88) * (index ? .9 : 1), 1, index, crest);
    }
  });
  function addSpur(x, y, h, dir, len, order, range, parent) {
    const pts = [[x, y, h]], n = Math.max(2, Math.round(len / 9)); let a = dir;
    for (let k = 1; k <= n; k++) {
      a += r.range(-.26, .26); x += Math.cos(a) * len / n; y += Math.sin(a) * len / n;
      if (inland(x, y) < 12 || (k > 1 && !clear(x, y, 9.5, parent)) || (k > 1 && parent.pts.some(p => Math.hypot(p[0] - x, p[1] - y) < 8))) break;
      pts.push([x, y, h * lerp(1, .28, k / n)]);
    }
    if (pts.length < 3) return;
    const spur = { pts, order, range }; ridges.push(spur);
    if (order === 1 && pts.length > 5) for (let q = 0; q < 2; q++) {
      const k = 2 + r.int(pts.length - 4), p = pts[k], along = Math.atan2(pts[k + 1][1] - p[1], pts[k + 1][0] - p[0]);
      addSpur(p[0], p[1], p[2] * .92, along + (q ? 1 : -1) * r.range(.7, 1.15), len * r.range(.32, .5), 2, range, spur);
    }
  }
  return { ridges, massif };
}

// Heights 0..1 on land, plus `steep`: how much of that is mountain wall (this is what makes travel dear).
function makeHeights(s, ridges, noise) {
  const shore = [];
  for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
    const k = j * N + i;
    if (s[k] > 0 !== s[k + 1] > 0) shore.push([(i + s[k] / (s[k] - s[k + 1])) * H, j * H]);
    if (s[k] > 0 !== s[k + N] > 0) shore.push([i * H, (j + s[k] / (s[k] - s[k + N])) * H]);
  }
  const coastDist = distanceTo(shore), steep = new Float32Array(NN), uplift = new Float32Array(NN), elev = new Float32Array(NN);
  const stamp = (out, a, b, reach, f) => {
    const i0 = Math.max(0, Math.ceil((Math.min(a[0], b[0]) - reach) / H)), i1 = Math.min(N - 1, Math.floor((Math.max(a[0], b[0]) + reach) / H));
    const j0 = Math.max(0, Math.ceil((Math.min(a[1], b[1]) - reach) / H)), j1 = Math.min(N - 1, Math.floor((Math.max(a[1], b[1]) + reach) / H));
    const ux = b[0] - a[0], uy = b[1] - a[1], uu = ux * ux + uy * uy || 1;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = i * H - a[0], y = j * H - a[1], t = Math.max(0, Math.min(1, (x * ux + y * uy) / uu)), dx = x - t * ux, dy = y - t * uy, dd = dx * dx + dy * dy;
      if (dd >= reach * reach) continue;
      const v = f(Math.sqrt(dd), a[2] + (b[2] - a[2]) * t), k = j * N + i; if (v > out[k]) out[k] = v;
    }
  };
  const crestPts = [];
  for (const g of ridges) for (let i = 1; i < g.pts.length; i++) {
    const a = g.pts[i - 1], b = g.pts[i];
    stamp(steep, a, b, 40, (d, h) => h * Math.max(0, 1 - d / (12 + 28 * h)));
    if (g.order === 0 && i % 2) stamp(uplift, a, g.pts[i + 1] || b, 125, (d, h) => h * Math.exp(-((d / 62) ** 2)));
    for (let t = 0; t < 1; t += .34) crestPts.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]);
  }
  for (let k = 0; k < NN; k++) {
    if (s[k] <= 0) continue;
    const x = k % N * H, y = Math.floor(k / N) * H, d = coastDist[k], rise = 1 - Math.exp(-d / 170);
    elev[k] = clamp(.03 + .27 * rise + .3 * uplift[k] * smooth(0, 40, d) + .42 * steep[k]
      + (.085 * noise.fbm(x / 150 + 3, y / 150 + 70, 2) + .035 * noise.fbm(x / 38 - 9, y / 38, 2)) * smooth(5, 90, d), .004, 1);
  }
  return { coastDist, steep, uplift, elev, ridgeDist: crestPts.length ? distanceTo(crestPts) : new Float32Array(NN).fill(999) };
}

// ---------------------------------------------------------------- rivers

// Water is let in from the sea and climbs the land lowest-first, so every node knows the neighbour it drains to.
// The result is a forest rooted in the sea: rivers cannot cross, and cannot run uphill.
function makeRivers(s, geo, r) {
  const { elev, steep, ridgeDist } = geo, to = new Int32Array(NN).fill(-1), level = new Float32Array(NN), seen = new Uint8Array(NN), order = [], heap = new Heap();
  for (let k = 0; k < NN; k++) if (s[k] <= 0) { seen[k] = 1; const i = k % N; if (i && i < N - 1 && k >= N && k < NN - N && STEP8.some(d => s[k + d] > 0)) heap.push(0, k); }
  while (heap.size) {
    const k = heap.pop(); if (s[k] > 0) order.push(k);
    for (let d = 0; d < 8; d++) {
      const q = k + STEP8[d]; if (seen[q]) continue;
      if (d > 3 && s[k] <= 0) continue;            // leave the land straight, not through a corner
      seen[q] = 1; to[q] = k; level[q] = Math.max(elev[q], level[k] + 1e-4); heap.push(level[q], q);
    }
  }
  // Steepest way down where the ground is not a filled hollow: keeps streams in the middle of their valleys.
  for (const k of order) {
    if (level[k] > elev[k] + 1e-6) continue;
    let best = to[k], drop = s[best] <= 0 ? 1e9 : (level[k] - level[best]) / H;
    for (let d = 0; d < 8 && drop < 1e9; d++) { const q = k + STEP8[d]; if (s[q] > 0) { const g = (level[k] - level[q]) / LEN8[d]; if (g > drop) { drop = g; best = q; } } }
    to[k] = best;
  }
  const byLevel = order.slice().sort((a, b) => level[b] - level[a]), area = new Float32Array(NN), top = new Float32Array(NN), up = new Int32Array(NN).fill(-1);
  for (const k of byLevel) { area[k] += 1 + steep[k]; if (s[to[k]] > 0) area[to[k]] += area[k]; }
  // Main stem at each fork: the branch with most water, with a pull towards the one that starts in the mountains.
  for (const k of byLevel) { top[k] = Math.max(top[k], elev[k]); const q = to[k]; if (s[q] > 0) top[q] = Math.max(top[q], top[k]); }
  const pull = k => area[k] * (.25 + top[k] * top[k]);
  for (const k of byLevel) { const q = to[k]; if (s[q] > 0 && (up[q] < 0 || pull(k) > pull(up[q]))) up[q] = k; }

  const trace = (k, minArea) => { const path = [k]; while (up[k] >= 0 && area[up[k]] >= minArea) { k = up[k]; path.push(k); } return path.reverse(); };
  const taken = new Uint8Array(NN), near = (k, n) => { const i = k % N, j = (k - i) / N; for (let b = -n; b <= n; b++) for (let a = -n; a <= n; a++) if (taken[clamp(j + b, 0, N - 1) * N + clamp(i + a, 0, N - 1)]) return true; return false; };
  const mouths = order.filter(k => s[to[k]] <= 0).sort((a, b) => area[b] - area[a]).slice(0, 60);
  const stems = [], used = [];
  for (const strict of [true, false]) for (const m of mouths) {
    if (stems.length >= (strict ? 9 : 5) || used.includes(m)) continue;
    let path = trace(m, 9); const crow = Math.hypot(path[0] % N - m % N, Math.floor(path[0] / N) - Math.floor(m / N)) * H;
    if (crow < (strict ? 125 : 80) || elev[path[0]] < (strict ? .42 : .2) || used.some(u => Math.hypot(u % N - m % N, Math.floor(u / N) - Math.floor(m / N)) * H < 62)) continue;
    while (path.length > 12 && (near(path[0], 3) || ridgeDist[path[0]] < 9)) path = path.slice(1);     // springs rise below the crest, never back to back
    stems.push(path); used.push(m); for (const k of path) taken[k] = 1;
  }
  // Tributaries join the stems; kept apart from the other streams.
  const tribs = [], maxArea = Math.max(...stems.map(p => area[p[p.length - 1]]));
  const joins = [];
  stems.forEach((path, i) => path.forEach((k, at) => { if (at > 8) for (const d of STEP8) { const q = k + d; if (to[q] === k && !taken[q] && s[q] > 0 && area[q] > 45) joins.push({ q, k, into: i }); } }));
  joins.sort((a, b) => area[b.q] - area[a.q]);
  for (const { q, k, into } of joins) {
    if (tribs.length >= 9) break;
    if (tribs.some(t => Math.hypot(t.join % N - k % N, Math.floor(t.join / N) - Math.floor(k / N)) * H < 40)) continue;
    let path = trace(q, 14);
    while (path.length > 8 && (near(path[0], 4) || ridgeDist[path[0]] < 9)) path = path.slice(1);
    if (path.length * H < 60 || path.slice(0, -6).some(p => near(p, 2))) continue;
    tribs.push({ path, join: k, into }); for (const p of path) taken[p] = 1;
  }
  return { stems, tribs, taken, level, area, maxArea, to };
}

// Lattice paths to smooth lines. `meander` adds the slow swing of a lowland river.
function drawRivers(net, s, elev, r, noise) {
  const at = k => [k % N * H, Math.floor(k / N) * H];
  const widthAt = a => .7 + 3.1 * Math.sqrt(a / net.maxArea);
  const finish = (nodes, end) => {
    const raw = nodes.map(at); raw.push(end);
    const line = relaxLine(raw, 9), n = line.length, out = [], w = [];
    let phase = r.next() * TAU;
    for (let i = 0; i < n; i++) {
      const k = nodes[Math.min(i, nodes.length - 1)], a = line[Math.max(0, i - 1)], b = line[Math.min(n - 1, i + 1)], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const lazy = smooth(.34, .1, elev[k]) * smooth(0, 6, i) * smooth(0, 5, n - 1 - i);
      phase += .62 + .3 * noise(i / 7, 77);
      const off = lazy * 2.6 * Math.sin(phase);
      out.push([line[i][0] - (b[1] - a[1]) / len * off, line[i][1] + (b[0] - a[0]) / len * off]);
      w.push(widthAt(net.area[k]) * lerp(.35, 1, smooth(0, 14, i)));
    }
    for (let i = 1; i < n; i++) w[i] = Math.max(w[i], w[i - 1]);           // never narrower downstream
    for (let q = 0; q < 6; q++) for (let i = 1; i < n - 1; i++) w[i] = (w[i - 1] + 2 * w[i] + w[i + 1]) / 4;
    const pts = [], widths = [], P = i => out[clamp(i, 0, n - 1)];
    for (let i = 0; i < n; i++) {
      pts.push([round(out[i][0]), round(out[i][1])]); widths.push(round(w[i]));
      if (i < n - 1) { pts.push(midpoint(P, i).map(round)); widths.push(round((w[i] + w[i + 1]) / 2)); }
    }
    return { pts, widths };
  };
  const rivers = net.stems.map(path => {
    const m = path[path.length - 1], sea = net.to[m], t = s[m] / (s[m] - s[sea]), a = at(m), b = at(sea), over = t + .4;
    return { ...finish(path, [lerp(a[0], b[0], over), lerp(a[1], b[1], over)]), flow: round(net.area[m] / net.maxArea) };
  });
  const tributaries = net.tribs.map(({ path, join, into }) => {
    // End on the drawn line of the stem, not on the lattice.
    const j = at(join); let best = null, bd = 1e9;
    for (const p of rivers[into].pts) { const d = Math.hypot(p[0] - j[0], p[1] - j[1]); if (d < bd) { bd = d; best = p; } }
    return { ...finish(path, best.slice()), into, flow: round(net.area[path[path.length - 1]] / net.maxArea) };
  });
  return { rivers, tributaries };
}

// ---------------------------------------------------------------- sites

function makeSites(land, geo, water, plan, massif, r, noise) {
  const { s, mass, sizes } = land, { coastDist, steep, elev, uplift, ridgeDist } = geo, { riverDist } = water;
  const main = sizes.indexOf(Math.max(...sizes)), landArea = [...mass].filter(m => m >= 0).length * H * H;
  const target = clamp(Math.round(landArea / 8750), 59, 65);
  const cand = [];
  for (let k = 0; k < NN; k++) if (s[k] > 0 && coastDist[k] >= 17 && riverDist[k] >= 7 && ridgeDist[k] >= 9 && steep[k] < .55) cand.push(k);
  const X = Float32Array.from(cand, k => k % N * H), Y = Float32Array.from(cand, k => Math.floor(k / N) * H), M = cand.length;
  // Squared throughout: preference, distance to the nearest site as labels feel it, true distance.
  const want = new Float32Array(M), room = new Float32Array(M).fill(1e9), near = new Float32Array(M).fill(1e9);
  for (let i = 0; i < M; i++) {
    const k = cand[i], bank = riverDist[k] < 14 ? 1 : 0, beach = coastDist[k] < 25 ? 1 : 0;
    const rich = .16 * bank + .1 * beach + .08 * smooth(.45, .2, elev[k]) - .1 * smooth(.3, .7, steep[k]);
    want[i] = ((1 + rich) * (1 + .14 * noise(X[i] / 210 + 13, Y[i] / 210 + 21))) ** 2;
  }
  const chosen = [];
  const add = i => {
    chosen.push(i);
    // Labels are wider than tall, so neighbours side by side need more room than neighbours above and below.
    for (let q = 0; q < M; q++) {
      const dx = X[q] - X[i], dy = Y[q] - Y[i], xx = dx * dx, yy = dy * dy, a = xx * .85 + yy * 1.19, e = xx + yy;
      if (a < room[q]) room[q] = a;
      if (e < near[q]) near[q] = e;
    }
  };
  const bestOf = f => { let b = -1, v = 0; for (let i = 0; i < M; i++) { const x = f(i); if (x > v) { v = x; b = i; } } return b; };

  // The homeland first: beside a good river, low, well inside the land, away from the high massif.
  const home = bestOf(i => {
    const k = cand[i], far = Math.hypot(X[i] - massif[0], Y[i] - massif[1]);
    if (mass[k] !== main || riverDist[k] > 14 || uplift[k] > .3) return 0;
    return smooth(50, 150, coastDist[k]) * smooth(200, 310, far) * (1.3 - elev[k]) * (1 - .6 * uplift[k]) * (.4 + water.riverSize[k]) * smooth(440, 180, Math.hypot(X[i] - 500, Y[i] - 500));
  });
  if (home < 0) return null;
  add(home);
  // Every real island is lived on.
  sizes.forEach((n, m) => { if (m !== main && n * H * H > 3600) { const i = bestOf(q => mass[cand[q]] === m ? coastDist[cand[q]] * (.7 + .6 * r.next()) : 0); if (i >= 0) add(i); } });
  while (chosen.length < target) {
    const i = bestOf(q => near[q] < (mass[cand[q]] === main ? 68 * 68 : 56 * 56) ? 0 : room[q] * want[q]);
    if (i < 0) break;
    add(i);
  }
  const sites = chosen.map((i, id) => {
    const k = cand[i], coastal = coastDist[k] < 34, river = riverDist[k] < 18, e = elev[k];
    const feature = e > .5 || uplift[k] > .5 ? 'highland' : coastal ? 'coast' : river ? 'river' : water.wooded(X[i], Y[i]) > .12 ? 'forest' : 'plain';
    return { id, x: X[i], y: Y[i], coastal, river, elev: round(e), feature };
  });
  return { sites, nodes: chosen.map(i => cand[i]), main };
}

// ---------------------------------------------------------------- territories

// Each node of land goes to the site that reaches it most cheaply. Crests and rivers are dear to cross, so borders settle on them.
function makeTerritories(land, geo, water, nodes, noise) {
  const { s, mass, sizes } = land, cost = new Float32Array(NN), dist = new Float64Array(NN).fill(1e9), own = new Int32Array(NN).fill(SEA), heap = new Heap();
  for (let k = 0; k < NN; k++) {
    const x = k % N * H, y = Math.floor(k / N) * H;
    cost[k] = s[k] <= 0 ? 7 : 1 + 2.4 * geo.steep[k] + (geo.ridgeDist[k] < 4 ? 2 : 0) + (water.bed[k] ? 4.5 : 0) + .95 * Math.max(-.9, noise.fbm(x / 46, y / 46, 3)) + .5;
  }
  nodes.forEach((k, i) => { dist[k] = 0; own[k] = i; heap.push(0, k); });
  while (heap.size) {
    const k = heap.pop(); if (heap.topKey > dist[k]) continue;
    const i = k % N;
    for (let d = 0; d < 8; d++) {
      if (i + D8[d][0] < 0 || i + D8[d][0] >= N) continue;
      const q = k + STEP8[d]; if (q < 0 || q >= NN) continue;
      const v = heap.topKey + LEN8[d] * (cost[k] + cost[q]) / 2;
      if (v < dist[q]) { dist[q] = v; own[q] = own[k]; heap.push(v, q); }
    }
  }
  // Tidy: one piece per site on its own land mass, one owner per uninhabited islet.
  const siteOn = new Set(nodes.map(k => mass[k])), votes = sizes.map(() => new Map());
  for (let k = 0; k < NN; k++) { const m = mass[k]; if (m < 0) own[k] = SEA; else if (!siteOn.has(m)) votes[m].set(own[k], (votes[m].get(own[k]) || 0) + 1); }
  const islet = votes.map(v => [...v].sort((a, b) => b[1] - a[1])[0]?.[0]);
  for (let k = 0; k < NN; k++) if (mass[k] >= 0 && !siteOn.has(mass[k])) own[k] = islet[mass[k]];
  const part = new Uint8Array(NN), queue = nodes.slice(); for (const k of queue) part[k] = 1;
  for (let h = 0; h < queue.length; h++) { const k = queue[h]; for (let d = 0; d < 4; d++) { const q = k + STEP8[d]; if (!part[q] && own[q] === own[k]) { part[q] = 1; queue.push(q); } } }
  for (let h = 0; h < queue.length; h++) { const k = queue[h]; for (let d = 0; d < 4; d++) { const q = k + STEP8[d]; if (!part[q] && own[q] !== SEA && siteOn.has(mass[q])) { part[q] = 1; own[q] = own[k]; queue.push(q); } } }
  return { own, dist, cost };
}

// Turns the owner of every node into one shared network of curves: marching squares with many labels.
// A curve point sits on each lattice edge whose ends differ, a junction in each square where three owners meet.
function vectorise(s, { own, dist, cost }, nSites) {
  const vid = new Int32Array(2 * NN).fill(-1), X = [], Y = [], coast = [], ends = [], links = [];
  const vertex = (x, y, c, a, b, ax, ay) => { X.push(x); Y.push(y); coast.push(c); ends.push([a, b, ax, ay]); links.push([]); return X.length - 1; };
  const crossing = (k, vertical) => {
    const e = vertical ? NN + k : k; if (vid[e] >= 0) return vid[e];
    const q = vertical ? k + N : k + 1, i = k % N, j = (k - i) / N, wet = s[k] <= 0 || s[q] <= 0;
    // Exact place on the edge: the shoreline of the height field, or the point both owners reach at equal cost.
    const w = H * (cost[k] + cost[q]) / 2, t = wet ? clamp(s[k] / (s[k] - s[q]), .06, .94) : clamp((dist[q] + w - dist[k]) / (2 * w), .06, .94);
    return vid[e] = vertical ? vertex(i * H, (j + t) * H, wet, own[k], own[q], i * H, j * H) : vertex((i + t) * H, j * H, wet, own[k], own[q], i * H, j * H);
  };
  const join = (a, b) => { links[a].push(b); links[b].push(a); };
  for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
    const k = j * N + i, a = own[k], b = own[k + 1], c = own[k + N], d = own[k + N + 1];
    if (a === b && c === d && a === c) continue;
    const top = a !== b ? crossing(k, false) : -1, bottom = c !== d ? crossing(k + N, false) : -1, left = a !== c ? crossing(k, true) : -1, right = b !== d ? crossing(k + 1, true) : -1;
    const v = [top, right, bottom, left].filter(x => x >= 0);
    if (v.length === 2) join(v[0], v[1]);
    else if (v.length === 4 && a === d) { join(top, right); join(left, bottom); }
    else if (v.length === 4 && b === c) { join(top, left); join(right, bottom); }
    else {
      const on = v.some(x => coast[x]) ? v.filter(x => coast[x]) : v;     // where a border meets the sea, the junction lies on the shoreline
      const q = vertex(on.reduce((t, x) => t + X[x], 0) / on.length, on.reduce((t, x) => t + Y[x], 0) / on.length, on.length < v.length || coast[v[0]], 0, 0, 0, 0);
      for (const x of v) join(q, x);
    }
  }
  // Chains between junctions, and closed loops without any.
  const arcs = [], used = new Uint8Array(X.length), sideOf = v => {        // owner on the left when walking v[0] -> v[1]
    const at = links[v[0]].length === 2 ? 0 : 1, [p, q, ax, ay] = ends[v[at]], n = v[at + 1] ?? v[0];
    return (X[n] - X[v[at]]) * (ay - Y[v[at]]) - (Y[n] - Y[v[at]]) * (ax - X[v[at]]) > 0 ? [p, q] : [q, p];
  };
  const isNode = v => links[v].length !== 2;
  const x0 = X.slice(), y0 = Y.slice();
  const walk = (start, next) => { const v = [start]; let prev = start, at = next; while (at !== start && !isNode(at)) { v.push(at); used[at] = 1; const n = links[at][0] === prev ? links[at][1] : links[at][0]; prev = at; at = n; } v.push(at); return v; };
  for (let v = 0; v < X.length; v++) if (isNode(v)) for (const n of links[v]) if (!used[n]) arcs.push(walk(v, n));
  for (let v = 0; v < X.length; v++) if (!used[v] && !isNode(v)) { used[v] = 1; arcs.push(walk(v, links[v][0])); }
  const list = arcs.map(v => { const [l, r] = sideOf(v); return { v, l, r, loop: v[0] === v[v.length - 1] && !isNode(v[0]) }; });

  // Relax: the shore a little (it is already exact), then inner borders more, holding their shore ends.
  const relax = (who, near, rounds) => {
    for (let q = 0; q < rounds; q++) {
      const nx = [], ny = [];
      for (const v of who) { let sx = 0, sy = 0, n = 0; for (const u of links[v]) if (near(u)) { sx += X[u]; sy += Y[u]; n++; } nx.push(X[v] * .45 + sx / n * .55); ny.push(Y[v] * .45 + sy / n * .55); }
      who.forEach((v, i) => { X[v] = nx[i]; Y[v] = ny[i]; });
    }
  };
  const all = [...X.keys()];
  relax(all.filter(v => coast[v]), u => coast[u], 3);
  relax(all.filter(v => !coast[v]), () => true, 7);

  // Shore arcs meet end to end, so they need their neighbour's points for a smooth passage through the junction.
  const shoreFrom = new Map(), P = v => [X[v], Y[v]];
  for (const a of list) {
    a.wet = a.l === SEA || a.r === SEA;
    if (a.r !== SEA && a.l === SEA) { a.v.reverse(); [a.l, a.r] = [a.r, a.l]; }             // land always on the left of a shore arc
    if (a.wet && !a.loop) shoreFrom.set(a.v[0], a);
  }
  for (const a of list) {
    a.even = resample(a.v.map(P), 4);
    if (!a.wet && !a.loop) relaxLine(a.even, 2);
  }
  const before = new Map(); for (const a of list) if (a.wet && !a.loop) before.set(a.v[a.v.length - 1], a);
  for (const a of list) {
    const p = a.even, n = p.length; let first, last;
    if (a.loop) { first = p[n - 2]; last = p[1]; }
    else if (a.wet) { const b = before.get(a.v[0]).even; first = b[b.length - 2]; last = shoreFrom.get(a.v[a.v.length - 1]).even[1]; }
    else { first = [2 * p[0][0] - p[1][0], 2 * p[0][1] - p[1][1]]; last = [2 * p[n - 1][0] - p[n - 2][0], 2 * p[n - 1][1] - p[n - 2][1]]; }
    const get = i => i < 0 ? first : i >= n ? last : p[i], fine = [];
    for (let i = 0; i < n; i++) { fine.push([round(p[i][0]), round(p[i][1])]); if (i < n - 1) fine.push(midpoint(get, i).map(round)); }
    a.pts = a.loop ? closedSimplify(fine, .07) : simplify(fine, .07);
  }

  // Assemble rings: walk each owner's arcs with that owner on the left.
  const ringsOf = label => {
    const from = new Map(), rings = [];
    for (const a of list) {
      if (a.l !== label && a.r !== label) continue;
      const pts = a.l === label ? a.pts : a.pts.slice().reverse(), v = a.v, start = a.l === label ? v[0] : v[v.length - 1], end = a.l === label ? v[v.length - 1] : v[0];
      if (a.loop) rings.push(pts.slice(0, -1)); else from.set(start, { pts, end });
    }
    while (from.size) {
      const start = from.keys().next().value, ring = []; let at = start;
      do { const a = from.get(at); from.delete(at); for (let i = 0; i < a.pts.length - 1; i++) ring.push(a.pts[i]); at = a.end; } while (at !== start);
      rings.push(ring);
    }
    return rings.sort((p, q) => Math.abs(ringArea(q)) - Math.abs(ringArea(p)));
  };
  const cells = Array.from({ length: nSites }, (_, i) => ringsOf(i));
  const shore = ringsOf(SEA).map(ring => ring.reverse());
  const borders = list.map(a => a.wet ? { a: a.l, b: SEA, pts: a.pts } : { a: Math.min(a.l, a.r), b: Math.max(a.l, a.r), pts: a.pts });
  return { coast: shore, cells, borders };
}

function closedSimplify(pts, tol) { // split a loop in two so that Douglas-Peucker has distinct ends
  const m = pts.length >> 1; return [...simplify(pts.slice(0, m + 1), tol), ...simplify(pts.slice(m), tol).slice(1)];
}

// ---------------------------------------------------------------- contacts

function makeLinks(land, geo, water, sites, nodes, own, borders) {
  // Travel for people: easy on rivers, shores and plains, very dear over crests. Measured inside each territory,
  // so the price of a link is site -> best crossing point -> site.
  const cost = new Float32Array(NN), dist = new Float64Array(NN).fill(1e9), wetWay = new Float32Array(NN), heap = new Heap();
  for (let k = 0; k < NN; k++) {
    if (own[k] === SEA) continue;
    const flat = 1 + 4.4 * geo.steep[k] + 1.1 * geo.uplift[k] + (geo.ridgeDist[k] < 5 ? 4 * geo.steep[k] : 0);
    cost[k] = flat * (water.riverDist[k] < 8 ? .62 : geo.coastDist[k] < 24 ? .8 : 1);
  }
  nodes.forEach(k => { dist[k] = 0; heap.push(0, k); });
  while (heap.size) {
    const k = heap.pop(); if (heap.topKey > dist[k]) continue;
    for (let d = 0; d < 8; d++) {
      const q = k + STEP8[d]; if (own[q] !== own[k]) continue;
      const v = heap.topKey + LEN8[d] * (cost[k] + cost[q]) / 2;
      if (v < dist[q]) { dist[q] = v; wetWay[q] = wetWay[k] + (water.riverDist[q] < 8 ? LEN8[d] : 0); heap.push(v, q); }
    }
  }
  const best = new Map(), key = (a, b) => a < b ? a * 1000 + b : b * 1000 + a;
  for (let k = 0; k < NN; k++) {
    if (own[k] === SEA) continue;
    for (const q of [k + 1, k + N]) {
      if (own[q] === SEA || own[q] === own[k]) continue;
      const v = dist[k] + dist[q] + H * (cost[k] + cost[q]) / 2, e = key(own[k], own[q]), old = best.get(e);
      if (!old || v < old.v) best.set(e, { v, wet: wetWay[k] + wetWay[q] });
    }
  }
  const length = new Map();
  for (const b of borders) if (b.b >= 0) { let l = 0; for (let i = 1; i < b.pts.length; i++) l += Math.hypot(b.pts[i][0] - b.pts[i - 1][0], b.pts[i][1] - b.pts[i - 1][1]); length.set(key(b.a, b.b), (length.get(key(b.a, b.b)) || 0) + l); }
  const links = [], spare = [], price = v => round(clamp(v, .7, 5));
  for (const [e, { v, wet }] of best) {
    const a = Math.floor(e / 1000), b = e % 1000, gap = Math.hypot(sites[a].x - sites[b].x, sites[a].y - sites[b].y);
    const link = { a, b, cost: price(v / 92), via: wet > gap * .5 ? 'river' : 'land' };
    ((length.get(e) || 0) > 14 ? links : spare).push(link);
  }
  // Boats: coastal sites that face each other over a short stretch of open water.
  const sea = [];
  for (const a of sites) for (const b of sites) {
    if (b.id <= a.id || best.has(key(a.id, b.id))) continue;
    const gap = Math.hypot(a.x - b.x, a.y - b.y); if (gap > 330) continue;
    let wetLen = 0, dry = 0; const n = Math.ceil(gap / 4);
    for (let i = 0; i <= n; i++) { const k = nodeOf(lerp(a.x, b.x, i / n), lerp(a.y, b.y, i / n)); if (land.s[k] <= 0) wetLen += gap / n; else dry += gap / n; }
    const apart = land.mass[nodes[a.id]] !== land.mass[nodes[b.id]];
    sea.push({ a: a.id, b: b.id, cost: price(1.25 + wetLen / 75 + Math.max(0, dry - 45) / 60), via: 'sea', apart, wetLen, dry, gap });
  }
  sea.sort((p, q) => p.cost - q.cost || p.gap - q.gap);
  const boats = new Map(), count = i => boats.get(i) || 0;
  const strip = ({ a, b, cost: c, via }) => ({ a, b, cost: c, via });
  for (const l of sea) {
    if (!sites[l.a].coastal || !sites[l.b].coastal || l.gap > 190 || l.dry > 85 || l.wetLen < 24 || count(l.a) >= 3 || count(l.b) >= 3) continue;
    if (!l.apart && l.wetLen < 45) continue;       // over a bay, only when the water really is the short way
    links.push(strip(l)); boats.set(l.a, count(l.a) + 1); boats.set(l.b, count(l.b) + 1);
  }
  // Nobody is out of reach: join what is still separate by the cheapest remaining way.
  const root = sites.map((_, i) => i), find = i => root[i] === i ? i : (root[i] = find(root[i]));
  for (const l of links) root[find(l.a)] = find(l.b);
  for (const l of [...spare, ...sea.filter(l => l.apart)]) if (find(l.a) !== find(l.b)) { root[find(l.a)] = find(l.b); links.push(strip(l)); }
  const connected = sites.every((_, i) => find(i) === find(0));
  return { links: links.sort((p, q) => p.a - q.a || p.b - q.b), connected };
}

// The refuge: a contiguous block of the highest sites round the massif, out of reach of the homeland.
function pickHighland(sites, links, massif, home) {
  const near = sites.map(() => []); for (const l of links) if (l.via !== 'sea') { near[l.a].push(l.b); near[l.b].push(l.a); }
  const hops = sites.map(() => 99); hops[home] = 0; for (const q = [home]; q.length;) { const a = q.shift(); for (const b of near[a]) if (hops[b] > hops[a] + 1) { hops[b] = hops[a] + 1; q.push(b); } }
  const rank = i => sites[i].elev - Math.hypot(sites[i].x - massif[0], sites[i].y - massif[1]) / 420;
  const open = i => hops[i] >= 3;
  const start = sites.map(t => t.id).filter(open).sort((a, b) => rank(b) - rank(a))[0];
  if (start === undefined) return [];
  const block = [start];
  while (block.length < 7) {
    const next = [...new Set(block.flatMap(i => near[i]))].filter(i => open(i) && !block.includes(i)).sort((a, b) => rank(b) - rank(a))[0];
    if (next === undefined || (block.length >= 5 && sites[next].elev < .4)) break;
    block.push(next);
  }
  return block;
}

// ---------------------------------------------------------------- sea floor, woods, peaks

function isoRings(f, n, h, ox, oy, level) {        // closed contours of a scalar field; its frame must lie above `level`
  const at = new Map(), next = new Map(), low = k => f[k] < level;
  const put = (k, vertical) => { const e = vertical ? n * n + k : k; if (!at.has(e)) { const q = vertical ? k + n : k + 1, i = k % n, j = (k - i) / n, t = (level - f[k]) / (f[q] - f[k]); at.set(e, vertical ? [ox + i * h, oy + (j + t) * h] : [ox + (i + t) * h, oy + j * h]); next.set(e, []); } return e; };
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const k = j * n + i, a = low(k), b = low(k + 1), c = low(k + n), d = low(k + n + 1); if (a === b && c === d && a === c) continue;
    const T = a !== b ? put(k, false) : -1, B = c !== d ? put(k + n, false) : -1, L = a !== c ? put(k, true) : -1, R = b !== d ? put(k + 1, true) : -1;
    const pair = (p, q) => { next.get(p).push(q); next.get(q).push(p); }, v = [T, R, B, L].filter(x => x >= 0);
    if (v.length === 2) pair(v[0], v[1]); else if (a) { pair(T, L); pair(B, R); } else { pair(T, R); pair(B, L); }
  }
  const rings = [];
  while (next.size) { const start = next.keys().next().value, ring = []; let e = start; while (next.has(e)) { ring.push(at.get(e)); const [p, q] = next.get(e); next.delete(e); e = next.has(p) ? p : q; } if (ring.length > 5) rings.push(ring); }
  return rings;
}

// Three contours of depth. The shelf is narrow under mountains and wide off the lowlands, and each contour is calmer than the last.
function makeDepths(s, coast, geo, noise) {
  const h = 7, pad = 133, n = Math.round((SIZE + 2 * pad) / h) + 1, f = distanceTo(coast.flatMap(r => resample([...r, r[0]], 4)), n, h, -pad, -pad);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = i * h - pad, y = j * h - pad, inside = x >= 0 && y >= 0 && x <= SIZE && y <= SIZE && s[nodeOf(x, y)] > 0;
    f[j * n + i] = inside ? -f[j * n + i] : f[j * n + i] / (1 + .34 * noise.fbm(x / 170 + 50, y / 170, 2));
  }
  const blur = () => { const g = f.slice(); for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) { const k = j * n + i; f[k] = g[k] * .25 + (g[k - 1] + g[k + 1] + g[k - n] + g[k + n]) * .125 + (g[k - n - 1] + g[k - n + 1] + g[k + n - 1] + g[k + n + 1]) * .0625; } };
  return [13, 30, 55].map((level, i) => { for (let q = 0; q < [2, 4, 6][i]; q++) blur(); return isoRings(f, n, h, -pad, -pad, level).map(r => { const at = i => r[(i + r.length) % r.length]; const fine = r.flatMap((p, i) => [p.map(round), midpoint(at, i).map(round)]); return closedSimplify([...fine, fine[0]], .1).slice(0, -1); }); }).reverse();
}

function makeWoods(land, geo, water, sites, r) {
  const woods = [], cell = 12;
  for (let y = cell, row = 0; y < SIZE; y += cell * .87, row++) for (let x = cell * (1 + row % 2 / 2); x < SIZE; x += cell) {
    const px = x + r.range(-4.4, 4.4), py = y + r.range(-4, 4), k = nodeOf(px, py), chance = r.next(), size = r.range(.6, 1);
    if (land.s[k] <= 0 || geo.coastDist[k] < 11 || water.riverDist[k] < 7 || geo.ridgeDist[k] < 13 || geo.steep[k] > .12) continue;
    if (chance > smooth(.14, .4, water.wooded(px, py))) continue;
    if (sites.some(t => ((t.x - px) / 34) ** 2 + ((t.y - py) / 17) ** 2 < 1)) continue;      // leave room for lettering
    woods.push({ x: round(px), y: round(py), size: round(size) });
  }
  return woods;
}

function makePeaks(ridges) {       // summits: local tops along the crests, and the strongest spurs
  const peaks = [];
  for (const g of ridges) {
    if (g.order > 1) continue;
    g.pts.forEach(([x, y, h], i) => {
      if (g.order === 1 && i !== 1) return;
      if (peaks.every(p => Math.hypot(p.x - x, p.y - y) > 17)) peaks.push({ x: round(x), y: round(y), size: round(g.order ? h * .75 : h) });
    });
  }
  return peaks;
}

// ---------------------------------------------------------------- the world

function attempt(seed, tryNo) {
  const r = rng(`${seed}/world/${tryNo}`), noise = makeNoise(r.fork('noise')), plan = makePlan(r.fork('plan'));
  const land = makeLand(plan, noise), { s } = land;
  // One continent and two to five islands worth living on, none of them a second continent.
  const lands = land.sizes.filter(n => n * H * H > 3600).sort((a, b) => b - a);
  if (lands.length < 3 || lands.length > 6 || lands[1] * H * H > 42000) return null;
  const { ridges, massif } = makeRidges(plan, s, r.fork('ridges'), noise);
  if (!massif) return null;
  const geo = makeHeights(s, ridges, noise), net = makeRivers(s, geo, r);
  if (net.stems.length < 5) return null;
  const { rivers, tributaries } = drawRivers(net, s, geo.elev, r.fork('rivers'), noise);

  // A spur ends where a stream cuts it; a crest that a river breaks through opens into a gap.
  const wet = p => { const k = nodeOf(p[0], p[1]); return net.taken[k] || STEP8.some(d => net.taken[k + d]); };
  const shown = ridges.flatMap(g => {
    const runs = [[]];
    g.pts.forEach((p, i) => {
      const q = g.pts[i + 1]; runs[runs.length - 1].push(p);
      if (wet(p)) { runs[runs.length - 1].pop(); runs.push([]); }
      else if (q && [.33, .67].some(t => wet([lerp(p[0], q[0], t), lerp(p[1], q[1], t)]))) runs.push([]);
    });
    return (g.order ? runs.slice(0, 1) : runs).filter(r => r.length > 2).map(pts => ({ ...g, pts }));
  });

  const riverPts = [...rivers, ...tributaries].flatMap(v => v.pts), riverDist = distanceTo(riverPts), riverSize = new Float32Array(NN), bed = new Uint8Array(NN);
  for (const v of rivers) v.pts.forEach(([x, y], i) => { const c = nodeOf(x, y); for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) { const k = c + b * N + a; if (k >= 0 && k < NN) riverSize[k] = Math.max(riverSize[k], v.widths[i] / 4); } });
  for (const path of [...net.stems, ...net.tribs.map(t => t.path)]) path.forEach((k, i) => { bed[k] = 1; const q = path[i + 1]; if (q !== undefined && Math.abs(q - k) !== 1 && Math.abs(q - k) !== N) bed[Math.floor(k / N) * N + q % N] = 1; });
  const wooded = (x, y) => noise.fbm(x / 120 + 200, y / 120 - 90, 2) - .25 * geo.uplift[nodeOf(x, y)];
  const water = { riverDist, riverSize, bed, wooded };

  const placed = makeSites(land, geo, water, plan, massif, r.fork('sites'), noise);
  if (!placed || placed.sites.length < 58) return null;
  const { sites, nodes } = placed, terr = makeTerritories(land, geo, water, nodes, noise), { coast, cells, borders } = vectorise(s, terr, sites.length);
  const { links, connected } = makeLinks(land, geo, water, sites, nodes, terr.own, borders), highland = pickHighland(sites, links, massif, 0);
  if (!connected || highland.length < 5) return null;
  const mean = list => list.reduce((t, i) => t + sites[i].elev, 0) / list.length;
  if (mean(highland) < mean([...sites.keys()]) + .12) return null;

  const world = {
    seed, size: SIZE, coast, rivers, peaks: makePeaks(shown), woods: makeWoods(land, geo, water, sites, r.fork('woods')),
    sites, cells, borders, links, homeland: 0, highland,
    tributaries, ridges: shown.map(g => ({ order: g.order, pts: g.pts.map(p => p.map(round)) })), depths: makeDepths(s, coast, geo, noise),
  };
  // For tests and tools only: the lattice behind the drawing.
  Object.defineProperty(world, 'lattice', { value: { n: N, step: H, level: net.level, steep: geo.steep, own: terr.own, form: plan.form, tries: tryNo + 1 }, enumerable: false });
  return world;
}

export function makeWorld(seed) {
  for (let i = 0; i < 40; i++) { const w = attempt(seed, i); if (w) return w; }
  throw new Error('No liveable continent for seed ' + seed);
}

// ---------------------------------------------------------------- drawing

const cache = new WeakMap();
const paths = world => { let c = cache.get(world); if (!c) cache.set(world, c = {}); return c; };
const trail = (path, pts, close) => { path.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) path.lineTo(pts[i][0], pts[i][1]); if (close) path.closePath(); };
const ringPath = rings => { const p = new Path2D(); for (const r of rings) trail(p, r, true); return p; };

export function paintBase(ctx, world, theme) {
  const c = paths(world);
  c.land ||= ringPath(world.coast);
  c.depths ||= world.depths.map(ringPath);
  ctx.save();
  ctx.fillStyle = theme.sea; ctx.fillRect(-SIZE * 3, -SIZE * 3, SIZE * 7, SIZE * 7);
  c.depths.forEach((p, i) => { ctx.fillStyle = theme.seaShallow[i]; ctx.fill(p); });
  ctx.fillStyle = theme.land; ctx.fill(c.land);
  ctx.restore();
}

// Hachures: strokes that run downhill from a crest and stop in the valley, heavy on the side away from the light.
// They touch at the crest and thin out below, so close up they are the ticks of an engraved survey sheet and on a
// small screen they merge into two flat tones, lit and shaded, that meet in a crisp ridge.
const FALL = 37, GAP = 1.95;        // horizontal run of a slope of height 1; spacing of strokes along a crest
function hachures(world, gap = GAP) {
  const r = rng(world.seed + '/hachures'), dark = new Path2D(), light = new Path2D();
  const bin = 25, bins = SIZE / bin, grid = Array.from({ length: bins * bins }, () => []), binOf = v => clamp(Math.floor(v / bin), 0, bins - 1);
  world.ridges.forEach((g, id) => { for (let i = 1; i < g.pts.length; i++) {
    const a = g.pts[i - 1], b = g.pts[i], ux = b[0] - a[0], uy = b[1] - a[1], seg = { id, x: a[0], y: a[1], ux, uy, uu: ux * ux + uy * uy, h: a[2], dh: b[2] - a[2] };
    const reach = Math.max(a[2], b[2]) * FALL;
    for (let y = binOf(Math.min(a[1], b[1]) - reach); y <= binOf(Math.max(a[1], b[1]) + reach); y++) for (let x = binOf(Math.min(a[0], b[0]) - reach); x <= binOf(Math.max(a[0], b[0]) + reach); x++) grid[y * bins + x].push(seg);
  } });
  // Does another ridge stand higher here? Then this is past the valley floor.
  const past = (x, y, h, self) => {
    const near = grid[binOf(y) * bins + binOf(x)];
    for (let i = 0; i < near.length; i++) {
      const s = near[i]; if (s.id === self) continue;
      const px = x - s.x, py = y - s.y, t = Math.max(0, Math.min(1, (px * s.ux + py * s.uy) / s.uu)), dx = px - t * s.ux, dy = py - t * s.uy, room = (s.h + s.dh * t - h) * FALL;
      if (room > 0 && dx * dx + dy * dy < room * room) return true;
    }
    return false;
  };
  world.ridges.forEach((g, id) => {
    const p = g.pts, n = p.length, dir = p.map((_, i) => { const a = p[Math.max(0, i - 1)], b = p[Math.min(n - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; });
    // A ridge that points straight at the light would have two equal sides and vanish. As engravers do, let the light
    // swing a little there: the ridge as a whole decides which of its sides is the bright one.
    const whole = Math.sign((p[n - 1][1] - p[0][1]) - (p[n - 1][0] - p[0][0])) || 1;
    const labels = world.sites.filter(q => p.some(v => Math.abs(v[0] - q.x) < 75 && Math.abs(v[1] - q.y) < 60));
    for (const side of [1, -1]) {
      let at = 0, beat = 0, group = [];
      const flush = () => { if (group.length > 4) for (const [path, ...q] of group) { path.moveTo(q[0], q[1]); for (let i = 2; i < 10; i += 2) path.lineTo(q[i], q[i + 1]); path.closePath(); } group = []; };
      for (let i = 1; i < n; i++) {
        const [ax, ay, ah] = p[i - 1], [bx, by, bh] = p[i], len = Math.hypot(bx - ax, by - ay), ex = (bx - ax) / len, ey = (by - ay) / len;
        for (; at < len; at += gap) {
          // Direction turns evenly along the crest, so strokes fan round a bend instead of breaking.
          const t = at / len, x = lerp(ax, bx, t), y = lerp(ay, by, t), h = lerp(ah, bh, t), tx = lerp(dir[i - 1][0], dir[i][0], t), ty = lerp(dir[i - 1][1], dir[i][1], t);
          const lean = clamp((ah - bh) * 5, -.35, .35) + (g.order ? .1 : 0) + r.range(-.1, .1);
          let dx = -ty * side + tx * lean, dy = tx * side + ty * lean; const l = Math.hypot(dx, dy); dx /= l; dy /= l;
          const facing = (ty - tx) * side * .7071;             // 1 = faces the light in the north-west
          const bright = (Math.abs(facing) > .3 ? Math.sign(facing) : whole * side) > 0, tone = Math.max(.42, Math.abs(facing));
          const full = h * FALL * (gap < GAP ? r.range(.72, 1) : beat++ % 3 ? r.range(.5, .8) : r.range(.8, 1)); let run = 2;
          while (run < full && !past(x + dx * run, y + dy * run, h - run / FALL, id)) run += 3;
          run = Math.min(run, full); if (run < 5) { flush(); continue; }
          let calm = 9; for (const q of labels) calm = Math.min(calm, ((q.x - x - dx * run / 2) / 30) ** 2 + ((q.y - y - dy * run / 2) / 15) ** 2);
          const w = gap * Math.min(1.04, .3 + 1.1 * tone) * smooth(.3, 1.2, calm) / 2; if (w < .077 * gap) { flush(); continue; }
          // A blade: broad for the first half, so that neighbours close up into a facet, then drawn out to a point.
          const wx = ex * w * side, wy = ey * w * side, mx = x + dx * run * .45, my = y + dy * run * .45;
          group.push([bright ? light : dark, x - wx, y - wy, x + wx, y + wy, mx + wx * .8, my + wy * .8, x + dx * run, y + dy * run, mx - wx * .8, my - wy * .8]);
        }
        at -= len;
      }
      flush();
    }
  });
  return { dark, light };
}

function ribbon(path, { pts, widths }) {           // a line of varying width as one filled shape
  const n = pts.length, left = [], right = [];
  for (let i = 0; i < n; i++) { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / l * widths[i] / 2, ny = (b[0] - a[0]) / l * widths[i] / 2; left.push([pts[i][0] + nx, pts[i][1] + ny]); right.push([pts[i][0] - nx, pts[i][1] - ny]); }
  trail(path, [...left, ...right.reverse()], true);
}

function riverPath(world) {
  const c = paths(world);
  if (!c.rivers) { c.rivers = new Path2D(); for (const v of [...world.rivers, ...world.tributaries]) ribbon(c.rivers, v); }
  return c.rivers;
}
// Rivers again in a lighter ink, for dark territories where the ordinary one drowns. The caller sets the clip.
export function paintRivers(ctx, world, colour) { ctx.fillStyle = colour; ctx.fill(riverPath(world)); }

export function paintRelief(ctx, world, theme) {
  const c = paths(world);
  c.land ||= ringPath(world.coast);
  riverPath(world);
  if (!c.woods) { c.woods = new Path2D(); for (const { x, y, size } of world.woods) { const q = 2.3 * size; c.woods.moveTo(x + q, y); c.woods.arc(x, y, q, 0, TAU); } }
  const scale = ctx.getTransform ? Math.hypot(ctx.getTransform().a, ctx.getTransform().b) || 1 : 1;
  const hach = scale > 2 ? c.fineHach ||= hachures(world, GAP * .42) : c.hach ||= hachures(world);     // close up, a finer needle
  const wide = (units, px) => Math.max(units, px / scale);          // world units, but never thinner than px on the canvas
  ctx.save();
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.fillStyle = theme.wood; ctx.fill(c.woods);
  ctx.fillStyle = theme.reliefLight; ctx.fill(hach.light);
  ctx.fillStyle = theme.relief; ctx.fill(hach.dark);
  ctx.save(); ctx.clip(c.land); ctx.fillStyle = theme.river; ctx.fill(c.rivers); ctx.restore();       // rivers end exactly at the shore
  ctx.strokeStyle = theme.coast; ctx.lineWidth = wide(1.5, .8); ctx.stroke(c.land);
  ctx.restore();
}
