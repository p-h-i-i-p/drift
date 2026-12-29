import test from 'node:test';
import assert from 'node:assert/strict';
import { rng } from '../src/util.js';
import { placeLabels, overlaps, pickVillage, nearestInDirection, clampView, inRings, originRanks } from '../src/mapview.js';

const W = 390, H = 420, SIZE = 13.5;
const WORDS = ['kantu', 'pāra', 'ngo', 'shigīk', 'lī', 'gusānāng', 'tɬa', 'mep', 'rarawa', 'dishu', 'ho', 'biwāte'];
const metrics = text => ({ text, w: [...text].length * SIZE * .47, asc: SIZE * .7, desc: SIZE * .22, size: SIZE });

function scatter(seed, n = 62) {
  const r = rng(seed), pts = [];
  for (let t = 0; t < 20000 && pts.length < n; t++) {
    const x = r.range(16, W - 16), y = r.range(16, H - 16);
    if (pts.every(p => Math.hypot(p.x - x, p.y - y) > 31)) pts.push({ id: pts.length, x, y, r: 2, tier: pts.length % 6 ? 2 : 1, group: pts.length % 6, ...metrics(r.pick(WORDS)) });
  }
  return pts;
}
const opts = items => ({ width: W, height: H, edge: 4, pad: 2, dots: items.map(({ id, x, y, r }) => ({ id, x, y, r })), near: 45 });

test('labels never touch each other, a foreign dot, a blocked corner or the edge', () => {
  for (let s = 0; s < 40; s++) {
    const items = scatter('a' + s), blocked = [{ x0: W - 64, y0: H - 110, x1: W, y1: H }];
    const out = [...placeLabels(items, { ...opts(items), blocked })];
    assert.ok(out.length >= items.length * .6, `only ${out.length} of ${items.length} words placed`);
    for (const [id, a] of out) {
      assert.ok(a.x0 >= 4 && a.y0 >= 4 && a.x1 <= W - 4 && a.y1 <= H - 4);
      assert.ok(!overlaps(a, blocked[0]));
      for (const [other, b] of out) if (other !== id) assert.ok(!overlaps(a, b), `${id} over ${other}`);
      for (const p of items) if (p.id !== id) assert.ok(!(p.x > a.x0 && p.x < a.x1 && p.y > a.y0 && p.y < a.y1), 'word over a dot');
    }
  }
});

test('one representative per language gets room before the rest', () => {
  const seen = [0, 0, 0], shown = [0, 0, 0];
  for (let s = 0; s < 30; s++) {
    const items = scatter('rep' + s).map(i => ({ ...i, w: i.w * 1.5 })), out = placeLabels(items, opts(items));   // long words: not all can fit
    for (const i of items) { seen[i.tier]++; if (out.has(i.id)) shown[i.tier]++; }
  }
  assert.ok(shown[1] / seen[1] > .97 && shown[1] / seen[1] > shown[2] / seen[2], `${shown[1] / seen[1]} against ${shown[2] / seen[2]}`);
});

test('the selected word is always shown, even jammed into a corner', () => {
  const items = scatter('sel');
  items.push({ id: 99, x: 3, y: 3, r: 6, tier: 0, force: true, group: 0, ...metrics('gusānāng') });
  const box = placeLabels(items, opts(items)).get(99);
  assert.ok(box && box.x0 >= 4 && box.y0 >= 4);
});

test('placement is stable: same input keeps every position, one changed word moves few others', () => {
  let moved = 0, kept = 0;
  for (let s = 0; s < 40; s++) {
    const r = rng('st' + s), items = scatter('b' + s);
    const first = placeLabels(items, opts(items));
    const again = items.map(i => ({ ...i, prev: first.get(i.id)?.anchor }));
    const second = placeLabels(again, opts(again));
    for (const [id, b] of first) assert.equal(second.get(id)?.anchor, b.anchor);
    const third = again.map(i => ({ ...i, prev: second.get(i.id)?.anchor }));
    const k = r.int(third.length);
    Object.assign(third[k], metrics(r.pick(WORDS)));
    const after = placeLabels(third, opts(third));
    for (const [id, b] of second) if (id !== k) after.get(id)?.anchor === b.anchor ? kept++ : moved++;
  }
  assert.ok(moved / (moved + kept) < .02, `${moved} of ${moved + kept} bystanders moved`);
});

test('ground cost steers a word to the better side', () => {
  const item = { id: 0, x: 100, y: 100, r: 2, tier: 1, group: 0, ...metrics('kantu') };
  const ground = b => ({ cost: b.y1 < 100 ? 2 : 0 });
  assert.equal(placeLabels([item], { width: 200, height: 200, dots: [], ground }).get(0).anchor, 'below');
});

test('taps: dot, then word, then territory, then thumb reach, else the sea', () => {
  const pts = [{ id: 1, x: 100, y: 100, site: 7 }, { id: 2, x: 140, y: 100, site: 8 }];
  const boxes = new Map([[1, { x0: 80, y0: 80, x1: 128, y1: 94 }]]);
  const pick = (x, y, site) => pickVillage(x, y, pts, boxes, () => site);
  assert.equal(pick(138, 103, 7), 2);              // on a dot, whatever the territory
  assert.equal(pick(125, 86, 8), 1);               // on the word of village 1, over the territory of 2
  assert.equal(pick(175, 130, 8), 2);              // anywhere in the territory
  assert.equal(pick(158, 108, -1), 2);             // just off the coast, within 22 px
  assert.equal(pick(300, 300, -1), null);          // open sea
});

test('arrow keys go to the nearest village in that direction', () => {
  const pts = [{ id: 0, x: 0, y: 0 }, { id: 1, x: 50, y: 5 }, { id: 2, x: 20, y: 60 }, { id: 3, x: -40, y: 0 }, { id: 4, x: 200, y: 0 }];
  assert.equal(nearestInDirection(pts, pts[0], 1, 0).id, 1);
  assert.equal(nearestInDirection(pts, pts[0], -1, 0).id, 3);
  assert.equal(nearestInDirection(pts, pts[0], 0, 1).id, 2);
  assert.equal(nearestInDirection(pts, pts[0], 0, -1), null);
});

test('the view never pans past the land', () => {
  const frame = { x0: 50, y0: 50, x1: 950, y1: 950 }, fit = 390 / 900;
  const far = clampView({ z: 2, x: -999, y: 5000 }, frame, 390, 420, fit);
  assert.ok(Math.abs(far.x - 390 / 2 / (fit * 2) - 50) < 1e-9 && Math.abs(far.y + 420 / 2 / (fit * 2) - 950) < 1e-9);
  assert.deepEqual(clampView({ z: .2, x: 0, y: 0 }, frame, 390, 420, fit), { z: 1, x: 500, y: 500 });
});

test('rings with holes, and origin ranks', () => {
  const sq = (a, b) => [[a, a], [b, a], [b, b], [a, b]];
  assert.ok(inRings([sq(0, 10), sq(4, 6)], 2, 2) && !inRings([sq(0, 10), sq(4, 6)], 5, 5));
  const roots = ['x', 'y', 'y', 'z'];
  const history = { villages: roots.map((_, id) => ({ id, founded: id === 3 ? 500 : 0 })), wordAt: id => ({ root: roots[id] }) };
  assert.deepEqual([...originRanks(history, 'water', 100)], [['y', 0], ['x', 1]]);
});
