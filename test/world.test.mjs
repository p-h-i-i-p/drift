import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, ringArea } from '../src/world.js';

const COUNT = +process.env.SEEDS || 200;
const times = [], worlds = Array.from({ length: COUNT }, (_, i) => { const t = performance.now(), w = makeWorld(i + 1); times.push(performance.now() - t); return w; });
const each = f => { for (const w of worlds) f(w, `seed ${w.seed}: `); };

const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const inside = (x, y, ring) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [a, b] = ring[i], [p, q] = ring[j]; if (b > y !== q > y && x < (p - a) * (y - b) / (q - b) + a) c = !c; } return c; };
const toSeg = (x, y, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy); };
const edgesOf = ring => ring.map((p, i) => [p, ring[(i + 1) % ring.length]]);
const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const cross = (a, b, c, d) => turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;   // proper crossing only
// All proper crossings among segments, found through a coarse grid. Each segment is [p, q, tag].
function crossings(segs) {
  const bins = new Map(), hits = new Set();
  segs.forEach(([a, b], n) => { for (let y = Math.floor(Math.min(a[1], b[1]) / 10); y <= Math.floor(Math.max(a[1], b[1]) / 10); y++) for (let x = Math.floor(Math.min(a[0], b[0]) / 10); x <= Math.floor(Math.max(a[0], b[0]) / 10); x++) {
    const k = y * 500 + x, bin = bins.get(k) || []; for (const m of bin) if (cross(a, b, segs[m][0], segs[m][1])) hits.add(`${segs[m][2]} x ${segs[n][2]} at ${a.map(Math.round)}`); bin.push(n); bins.set(k, bin);
  } });
  return [...hits];
}
const lineSegs = (pts, tag) => pts.slice(1).map((p, i) => [pts[i], p, tag]);

test('land fills the square and keeps clear of the frame', () => each((w, s) => {
  const area = w.coast.reduce((t, r) => t + Math.abs(ringArea(r)), 0);
  assert.ok(area > 4.8e5 && area < 6.1e5, s + 'land area ' + area);
  assert.ok(w.coast.length >= 3 && w.coast.length <= 9, s + w.coast.length + ' land masses');
  for (const r of w.coast) for (const [x, y] of r) assert.ok(x > 40 && y > 40 && x < 960 && y < 960, s + 'land near the frame ' + [x, y]);
  for (let i = 1; i < w.coast.length; i++) assert.ok(Math.abs(ringArea(w.coast[i])) <= Math.abs(ringArea(w.coast[i - 1])), s + 'biggest first');
}));

test('sites: count, spacing, on dry land', () => each((w, s) => {
  assert.ok(w.sites.length >= 58 && w.sites.length <= 66, s + w.sites.length + ' sites');
  w.sites.forEach((t, i) => {
    assert.equal(t.id, i);
    assert.ok(w.coast.some(r => inside(t.x, t.y, r)), s + `site ${i} is at sea`);
    const shore = Math.min(...w.coast.flatMap(r => edgesOf(r).map(([a, b]) => toSeg(t.x, t.y, a, b))));
    assert.ok(shore >= 14, s + `site ${i} is ${shore.toFixed(1)} from the shore`);
    assert.ok(['coast', 'river', 'highland', 'forest', 'plain'].includes(t.feature) && t.elev >= 0 && t.elev <= 1);
    for (const u of w.sites.slice(i + 1)) assert.ok(Math.hypot(t.x - u.x, t.y - u.y) >= 55, s + `sites ${i} and ${u.id} crowd`);
  });
}));

test('cells: every site has land around it, and together they are exactly the land', () => each((w, s) => {
  const land = w.coast.reduce((t, r) => t + Math.abs(ringArea(r)), 0), sum = w.cells.flat().reduce((t, r) => t + ringArea(r), 0);
  assert.ok(Math.abs(Math.abs(sum) / land - 1) < .01, s + `cells ${sum} land ${land}`);
  w.cells.forEach((rings, i) => {
    assert.ok(rings.length && Math.abs(ringArea(rings[0])) > 1500, s + `cell ${i} has no room`);
    assert.ok(rings.some(r => inside(w.sites[i].x, w.sites[i].y, r)), s + `site ${i} lies outside its own cell`);
  });
}));

test('borders are the very edges of the cells, shared by both sides, and reach the coast', () => each((w, s) => {
  const key = (p, q) => { const a = p.join(), b = q.join(); return a < b ? a + '|' + b : b + '|' + a; }, used = new Map(), shore = new Set();
  w.cells.forEach((rings, i) => rings.forEach(r => edgesOf(r).forEach(([p, q]) => { const k = key(p, q); if (!used.has(k)) used.set(k, []); used.get(k).push(i); })));
  for (const r of w.coast) for (const [p, q] of edgesOf(r)) shore.add(key(p, q));
  const ends = new Map(); let edges = 0;
  for (const b of w.borders) {
    for (const [p, q] of lineSegs(b.pts)) {
      const k = key(p, q); edges++;
      assert.deepEqual([...(used.get(k) || [])].sort((x, y) => x - y), b.b < 0 ? [b.a] : [b.a, b.b], s + `edge of border ${b.a}/${b.b}`);
      assert.equal(shore.has(k), b.b < 0, s + 'shore edges are coast edges');
    }
    if (dist(b.pts[0], b.pts[b.pts.length - 1]) > 0) for (const e of [b.pts[0], b.pts[b.pts.length - 1]]) ends.set(e.join(), (ends.get(e.join()) || 0) + 1);
  }
  assert.equal(edges, used.size, s + 'every cell edge is on a border');
  assert.equal(shore.size, w.borders.filter(b => b.b < 0).reduce((t, b) => t + b.pts.length - 1, 0), s + 'the whole coast is covered');
  for (const [at, n] of ends) assert.ok(n >= 3, s + `border hangs loose at ${at}`);
}));

test('no line in the border network crosses another', () => each((w, s) => {
  assert.deepEqual(crossings(w.borders.flatMap(b => lineSegs(b.pts, `${b.a}/${b.b}`))), [], s + 'crossings');
}));

test('rivers: enough, from high ground down to the sea, never crossing', () => each((w, s) => {
  assert.ok(w.rivers.length >= 5 && w.rivers.length <= 9, s + w.rivers.length + ' rivers');
  const { n, step, level } = w.lattice, at = ([x, y]) => level[Math.round(y / step) * n + Math.round(x / step)];
  for (const r of w.rivers) {
    let low = at(r.pts[0]); const drop = low;
    for (const p of r.pts) { const h = at(p); assert.ok(h < low + .06, s + `river climbs from ${low} to ${h} at ${p}`); low = Math.min(low, h); }
    assert.ok(drop > .15 && low < .06, s + `river drops only from ${drop} to ${low}`);
    const mouth = r.pts[r.pts.length - 1], shore = Math.min(...w.coast.flatMap(c => edgesOf(c).map(([a, b]) => toSeg(mouth[0], mouth[1], a, b))));
    assert.ok(shore < 5, s + 'mouth misses the shore by ' + shore);
    assert.equal(r.widths.length, r.pts.length); assert.ok(r.widths[0] < r.widths[r.widths.length - 1]);
  }
  const all = [...w.rivers.map((r, i) => lineSegs(r.pts, 'river ' + i)), ...w.tributaries.map((r, i) => lineSegs(r.pts.slice(0, -3), 'trib ' + i))].flat();
  assert.deepEqual(crossings(all), [], s + 'rivers cross');
  const crests = w.ridges.flatMap((g, i) => lineSegs(g.pts, 'ridge ' + i)), tags = crossings([...all, ...crests]).filter(h => /(river|trib).*ridge/.test(h));
  assert.deepEqual(tags, [], s + 'river over a ridge');
}));

test('links: one connected graph; ranges are dear, rivers cheap; boats only on short water', () => {
  let over = [], easy = [], plain = [];
  each((w, s) => {
    const root = w.sites.map(t => t.id), find = i => root[i] === i ? i : (root[i] = find(root[i])), seen = new Set();
    for (const l of w.links) {
      assert.ok(l.a !== l.b && !seen.has(l.a + '-' + l.b) && !seen.has(l.b + '-' + l.a), s + 'doubled link'); seen.add(l.a + '-' + l.b);
      assert.ok(l.cost >= .7 && l.cost <= 5 && ['land', 'river', 'sea'].includes(l.via)); root[find(l.a)] = find(l.b);
      const p = [w.sites[l.a].x, w.sites[l.a].y], q = [w.sites[l.b].x, w.sites[l.b].y];
      if (l.via === 'sea') { assert.ok(dist(p, q) < 260, s + 'long voyage ' + dist(p, q)); continue; }
      const crest = w.ridges.some(g => g.order === 0 && lineSegs(g.pts).some(([a, b]) => cross(p, q, a, b)));
      (crest ? over : l.via === 'river' ? easy : plain).push(l.cost);
    }
    assert.ok(w.sites.every(t => find(t.id) === find(0)), s + 'someone is out of reach');
  });
  const mean = a => a.reduce((t, x) => t + x, 0) / a.length;
  console.log(`mean cost: river ${mean(easy).toFixed(2)}, land ${mean(plain).toFixed(2)}, over a range ${mean(over).toFixed(2)}`);
  assert.ok(mean(over) > 2.5 * mean(easy) && mean(over) > 2 * mean(plain) && mean(easy) < mean(plain));
});

test('homeland is fertile, low and inland; the highland is one high block far from it', () => each((w, s) => {
  const home = w.sites[w.homeland]; assert.ok(home.river && home.elev < .45 && !home.coastal, s + JSON.stringify(home));
  assert.ok(w.highland.length >= 5 && w.highland.length <= 7, s + w.highland.length);
  const got = new Set([w.highland[0]]); for (let i = 0; i < 7; i++) for (const l of w.links) if (l.via !== 'sea' && w.highland.includes(l.a) && w.highland.includes(l.b) && (got.has(l.a) || got.has(l.b))) got.add(l.a).add(l.b);
  assert.equal(got.size, w.highland.length, s + 'highland is not contiguous');
  const mean = a => a.reduce((t, x) => t + x, 0) / a.length;
  assert.ok(mean(w.highland.map(i => w.sites[i].elev)) > mean(w.sites.map(t => t.elev)) + .08, s + 'highland is not high');
  for (const i of w.highland) assert.ok(Math.hypot(w.sites[i].x - home.x, w.sites[i].y - home.y) > 130, s + 'highland next door to the homeland');
}));

test('same seed, same world; other seed, other world', () => {
  for (const w of worlds.slice(0, 6)) assert.equal(JSON.stringify(makeWorld(w.seed)), JSON.stringify(w));
  assert.notEqual(JSON.stringify(worlds[0].sites), JSON.stringify(worlds[1].sites));
  assert.ok(makeWorld('any text').sites.length >= 58);
});

test('fast enough', () => {
  const sorted = times.slice().sort((a, b) => a - b); console.log(`generation: median ${sorted[COUNT >> 1].toFixed(0)} ms, worst ${sorted[COUNT - 1].toFixed(0)} ms, retries ${worlds.filter(w => w.lattice.tries > 1).length}`);
  assert.ok(sorted[COUNT >> 1] < 400);
});
