// node --test test/history.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from '../src/world.js';
import { simulate, clipName } from '../src/history.js';
import { applyRule, compound, roman, RULE } from '../src/phon.js';
import { CONCEPTS, CONCEPT } from '../src/concepts.js';

const SEEDS = Array.from({ length: 44 }, (_, i) => i < 40 ? i + 1 : ['kanaru', 'atlas', 'drift', 'zz9'][i - 40]);
const IDS = CONCEPTS.map(c => c.id), Y = 3000, STEP = 25;
const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const runs = SEEDS.map(seed => { const world = makeWorld(seed), t0 = performance.now(), h = simulate(world); return { seed, world, h, ms: performance.now() - t0 }; });
const each = f => { for (const r of runs) f(r.h, r.world, `seed ${r.seed}`); };
const wordOf = (h, v, c, y) => h.wordAt(v, c, y)?.word;

// Replay one trace from its first step, using nothing but the public phonology.
function replay(h, steps, id) {
  let word = null;
  steps.forEach((s, i) => {
    const where = `${id} step ${i} ${s.kind} ${s.year}`;
    if (i === 0) assert.ok(['root', 'coin', 'compound'].includes(s.kind), where); else { assert.ok(!['root', 'coin', 'compound'].includes(s.kind), where); assert.equal(s.prev, word, where); assert.ok(s.year >= steps[i - 1].year, where); }
    if (s.kind === 'root') { assert.equal(s.year, 0); word = h.proto[h.villages[s.village].family][s.concept]; }
    else if (s.kind === 'coin') word = s.word;
    else if (s.kind === 'compound') {
      word = compound(s.parts[0].word, s.parts[1].word);
      if (s.full) { assert.equal(word, s.full, where); word = clipName(word); }
      assert.ok(s.literal, where);
      for (const p of s.parts) assert.equal(p.word, wordOf(h, s.village, p.concept, s.year), where + ' part ' + p.concept);
    } else if (s.kind === 'sound') {
      const next = applyRule(s.ruleId, word); assert.notEqual(next, word, where); word = next;
      assert.equal(h.changes[s.changeId].ruleId, s.ruleId, where);
      assert.ok(h.changes[s.changeId].spread.some(([y, v]) => y === s.year && v === s.village), where);
    } else if (s.kind === 'shift') assert.equal(word, wordOf(h, s.village, s.fromConcept, s.year), where);
    else if (s.kind === 'loan') { assert.equal(word, wordOf(h, s.fromVillage, s.concept, s.year), where); assert.notEqual(h.langAt(s.fromVillage, s.year), h.langAt(s.village, s.year), where); }
    else assert.fail(where);
    assert.equal(s.word, word, where);
    assert.equal(wordOf(h, s.village, s.concept, s.year), s.word, where + ' is not what the village said');
  });
  return word;
}

test('every trace replays exactly to the word on the map', () => each((h, w, id) => {
  for (const v of h.villages) for (const y of [Y, 1800]) {
    if (v.founded > y || (y !== Y && v.id % 4)) continue;
    for (const c of [...IDS, '@name']) assert.equal(replay(h, h.trace(v.id, c, y), `${id} v${v.id} ${c}`), wordOf(h, v.id, c, y), `${id} v${v.id} ${c}`);
  }
}));

test('same seed, same history; other seed, other history', () => {
  const print = h => JSON.stringify([h.events, h.languages, h.villages, h.strata, h.changes, h.villages.map(v => IDS.map(c => h.wordAt(v.id, c, Y).id + h.wordAt(v.id, c, Y).word))]);
  for (const s of [1, 2, 'atlas']) { const a = print(simulate(makeWorld(s))); assert.equal(a, print(simulate(makeWorld(s)))); assert.equal(a, print(runs.find(r => r.seed === s).h)); }
  assert.notEqual(print(runs[0].h), print(runs[1].h));
});

test('no village is ever without words, a name and a language', () => each((h, w, id) => {
  const sites = new Set(h.villages.map(v => v.site));
  assert.equal(sites.size, h.villages.length);
  h.villages.forEach((v, i) => {
    assert.equal(v.id, i);
    if (v.founded > 0) { assert.equal(h.wordAt(i, 'water', v.founded - 1), null); assert.equal(h.langAt(i, v.founded - STEP), null); }
    if (v.family === 'main' && i) assert.ok(h.villages[v.parent].founded < v.founded);
    for (let y = v.founded; y <= Y; y += 250) {
      for (const c of IDS) { const n = h.wordAt(i, c, y); assert.ok(n && n.word && n.root && n.kind !== undefined && n.id !== undefined, `${id} v${i} ${c} ${y}`); }
      assert.ok(h.nameAt(i, y).gloss, `${id} v${i} name`); assert.ok(h.languages.some(l => l.id === h.langAt(i, y)));
    }
    assert.ok(v.voice.pitch >= 95 && v.voice.pitch <= 230 && v.voice.tract >= 1 && v.voice.tract <= 1.2 && v.voice.rate > .9 && v.voice.rate < 1.1);
  });
}));

test('strata add up and agree with langAt', () => each((h, w, id) => {
  assert.equal(h.strata.length, Y / STEP + 1);
  for (const s of h.strata) {
    const counts = {}; for (const v of h.villages) { const l = h.langAt(v.id, s.year); if (l) counts[l] = (counts[l] || 0) + 1; }
    assert.deepEqual(s.counts, counts, `${id} ${s.year}`);
    assert.equal(Object.values(s.counts).reduce((a, b) => a + b, 0), h.villages.filter(v => v.founded <= s.year).length);
  }
}));

test('languages form a clean tree', () => each((h, w, id) => {
  const by = Object.fromEntries(h.languages.map(l => [l.id, l])), names = h.languages.map(l => l.name);
  assert.equal(new Set(names).size, names.length, `${id} names ${names}`);
  for (const l of h.languages) {
    assert.match(l.name, /^([A-Z][a-z]+ )?\p{Lu}\p{Ll}{2,11}$/u, `${id} ${l.name}`);
    assert.ok(l.order >= 0 && l.order <= 1);
    if (l.parent !== null) { assert.ok(by[l.parent].born <= l.born); assert.equal(by[l.parent].depth + 1, l.depth); assert.equal(by[l.parent].family, l.family); }
    const lives = h.strata.filter(s => s.counts[l.id]);
    assert.ok(lives.length, `${id} ${l.name} was never spoken`);
    assert.equal(lives[0].year, l.born); if (l.died !== null) assert.ok(lives.at(-1).year < l.died); else assert.equal(lives.at(-1).year, Y);
    assert.equal(lives.length, (lives.at(-1).year - lives[0].year) / STEP + 1, 'no gaps');
  }
  const order = h.languages.filter(l => l.died === null && l.family === 'main').map(l => l.order);
  assert.equal(new Set(order).size, order.length);
}));

test('events refer to real things and quote real forms', () => each((h, w, id) => {
  const kinds = new Set(['arrive', 'settle', 'voyage', 'sound', 'split', 'coin', 'compound', 'shift', 'loan', 'clash', 'court']), langs = new Set(h.languages.map(l => l.id));
  assert.ok(h.events.length >= 60 && h.events.length <= 140, `${id} ${h.events.length} events`);
  let y = 0;
  for (const e of h.events) {
    const at = `${id} ${e.year} ${e.text}`;
    assert.ok(e.year >= y && e.year <= Y, at); y = e.year;
    assert.ok(kinds.has(e.kind), at); assert.ok(e.villages.length && e.villages.every(v => h.villages[v]), at);
    if (e.concept) assert.ok(CONCEPT[e.concept], at);
    // The other way round: anything in the text that looks like a word of Drift must be one of the checked forms.
    const known = [...e.quotes.map(q => q.form), ...h.languages.map(l => l.name)].flatMap(f => f.split(' ')).map(f => f.toLowerCase());
    for (const s of e.text.split(/[.?:] "?/)) s.split(/[\s,;:.?"()]+/).forEach((word, i) => {
      const odd = /[^\x00-\x7f]/.test(word) && !/^[ÜÖə]$/.test(word), name = i > 0 && /^\p{Lu}[\p{Ll}’]/u.test(word);
      if (odd || name) assert.ok(known.includes(word.toLowerCase()), `${at} has an unchecked form ${word}`);
    });
    if (e.changeId !== undefined) assert.ok(h.changes[e.changeId], at);
    if (e.language !== undefined) assert.ok(langs.has(e.language), at);
    assert.ok(e.text.length > 30 && /[.?]$/.test(e.text) && !/[—–!]|undefined|null|NaN|\s\s/.test(e.text), at);
    assert.ok(e.quotes.length, at); assert.ok(h.villages[e.villages[0]].founded <= e.year, at);
    if (e.concept && e.kind !== 'court') assert.ok(e.quotes.some(q => q.village === e.villages[0] && q.concept === e.concept && q.year === e.year), at + ' first village');
    for (const q of e.quotes) {
      const n = h.wordAt(q.village, q.concept, q.year), r = roman(n.word);
      assert.equal(q.form.toLowerCase(), r.toLowerCase(), at); assert.ok(e.text.includes(q.form), at + ' misses ' + q.form);
    }
  }
  assert.ok(h.events.filter(e => e.kind === 'arrive').length === 2);
}));

test('the averages are what the atlas needs, and no seed is a disaster', () => {
  const rows = runs.map(({ h, seed, ms }) => {
    const main = h.villages.filter(v => v.family === 'main'), alive = h.languages.filter(l => l.died === null), ml = alive.filter(l => l.family === 'main');
    const basic = CONCEPTS.filter(c => c.stability >= .7), rep = ml.map(l => main.find(v => h.langAt(v.id, Y) === l.id)), sh = [];
    for (let i = 0; i < rep.length; i++) for (let j = i + 1; j < rep.length; j++) sh.push(mean(IDS.map(c => +(h.wordAt(rep[i].id, c, Y).root === h.wordAt(rep[j].id, c, Y).root))));
    const roots = IDS.map(c => new Set(main.map(v => h.wordAt(v.id, c, Y).root)).size);
    const older = main.map(v => { const s = new Set(); for (const c of IDS) for (const st of h.trace(v.id, c, Y)) if (st.kind === 'sound') s.add(st.changeId); return s.size; });
    return { seed, ms, langs: ml.length, high: alive.length - ml.length, changes: mean(older), steps: mean(main.flatMap(v => basic.map(c => h.trace(v.id, c.id, Y)).filter(x => x[0].kind === 'root').map(x => x.filter(s => s.kind === 'sound').length))),
      shared: mean(sh), minShared: Math.min(...sh), roots: mean(roots), maxRoots: Math.max(...roots), empty: main.length };
  });
  const avg = k => mean(rows.map(r => r[k]));
  console.log(Object.fromEntries(['ms', 'langs', 'high', 'changes', 'steps', 'shared', 'roots'].map(k => [k, +avg(k).toFixed(2)])));
  assert.ok(avg('langs') >= 9 && avg('langs') <= 15); assert.ok(avg('changes') >= 9.5 && avg('changes') <= 15.5, 'changes ' + avg('changes'));
  assert.ok(avg('steps') >= 3.7 && avg('steps') <= 7, 'steps ' + avg('steps')); assert.ok(avg('shared') >= .55 && avg('shared') <= .85, 'shared ' + avg('shared'));
  for (const r of rows) {
    assert.ok(r.langs >= 7 && r.langs <= 17, `seed ${r.seed} has ${r.langs} languages`); assert.ok(r.high >= 1 && r.high <= 3, `seed ${r.seed} highland ${r.high}`);
    assert.ok(r.shared > .5 && r.shared < .92 && r.minShared > .35, `seed ${r.seed} shared ${r.shared} ${r.minShared}`); assert.ok(r.maxRoots <= 9, `seed ${r.seed} roots ${r.maxRoots}`);
  }
});

test('lookups are quick enough to run every frame', () => {
  const { h } = runs[0], n = h.villages.length; let sum = 0;
  const t0 = performance.now();
  for (let f = 0; f < 3000; f++) for (let v = 0; v < n; v++) { const y = f; sum += (h.wordAt(v, 'water', y) ? 1 : 0) + (h.langAt(v, y) ? 1 : 0) + (h.nameAt(v, y) ? 1 : 0); }
  const perFrame = (performance.now() - t0) / 3000;
  assert.ok(sum > 0 && perFrame < .5, `${perFrame} ms per frame`);
});

test('relatedness is symmetric, 1 at home, and falls with time apart', () => {
  const { h } = runs[1];
  assert.equal(h.relatedness(0, 0, Y), 1); assert.equal(h.relatedness(0, 9, Y), h.relatedness(9, 0, Y));
  const main = h.villages.filter(v => v.family === 'main'), high = h.villages.find(v => v.family === 'highland');
  assert.ok(h.relatedness(0, high.id, Y) < .2);
  const late = mean(main.slice(1).map(v => h.relatedness(0, v.id, Y))), early = mean(main.filter(v => v.founded && v.founded <= 500).map(v => h.relatedness(0, v.id, 500)));
  assert.ok(late < early, `${late} < ${early}`);
});
