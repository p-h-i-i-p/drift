// node --test test/shell.test.mjs     Pure logic of the page: histomap layout, puzzles, colours in the HTML.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { makeWorld } from '../src/world.js'; import { simulate } from '../src/history.js';
import { parse, roman, ipa, RULES } from '../src/phon.js';
import { layoutBands, labelSpot, descent } from '../src/histomap.js';
import { makePuzzle, explain, letters, fates, puzzleCount } from '../src/puzzle.js';
import { createFacts } from '../src/panels.js';
import { CONCEPTS } from '../src/concepts.js'; import { THEMES } from '../src/theme.js';

const SEEDS = Array.from({ length: 30 }, (_, i) => 1 + i * 331);
const worlds = new Map();
const history = seed => { if (!worlds.has(seed)) worlds.set(seed, simulate(makeWorld(seed), { seed })); return worlds.get(seed); };

test('histomap: bands add up to the number of villages, never overlap, never go negative', () => {
  for (const seed of SEEDS.slice(0, 12)) {
    const h = history(seed), l = layoutBands(h, { smooth: 0 }), soft = layoutBands(h);
    h.strata.forEach((s, t) => {
      const total = Object.values(s.counts).reduce((a, b) => a + b, 0);
      assert.ok(Math.abs(l.mainTotal[t] + l.highTotal[t] - total) < 1e-6);
      for (const part of [soft.main, soft.highland]) {
        let edge = part.length ? part[0].top[t] : 0;
        for (const b of part) { assert.ok(b.size[t] >= 0); assert.ok(Math.abs(b.top[t] - edge) < 1e-6); edge = b.bottom[t]; assert.ok(edge >= b.top[t] - 1e-9); }
      }
      assert.ok(Math.abs(soft.main.reduce((a, b) => a + b.size[t], 0) - soft.mainTotal[t]) < 1e-6);
    });
    const last = h.strata.at(-1).counts;
    for (const lang of h.languages) if (lang.born > 0) {
      const band = [...soft.main, ...soft.highland].find(b => b.id === lang.id), t = Math.floor(lang.born / h.step) - 1;
      assert.equal(band.size[t], 0, 'no band before the language is born');
    }
    assert.ok(Object.keys(last).length >= 3);
  }
});
test('histomap: label spots are wide and thick enough', () => {
  assert.equal(labelSpot([1, 1, 1], 1, 5), null);
  assert.deepEqual(labelSpot([0, 9, 9, 9, 2], 2, 5), { at: 1, low: 9 });
});
test('line of descent covers all of time without gaps', () => {
  const h = history(1), years = h.strata.map(s => s.year);
  for (const v of h.villages.filter(v => v.id % 7 === 0)) {
    const runs = descent(h, v.id, years);
    assert.equal(runs[0].from, 0); assert.equal(runs.at(-1).to, years.length - 1);
    runs.slice(1).forEach((r, i) => assert.equal(r.from, runs[i].to));
  }
});

test('letters: one piece per sound, joined they give the spelling back', () => {
  let words = 0, whole = 0;
  for (const seed of SEEDS.slice(0, 5)) { const h = history(seed);
    for (const v of h.villages) for (const c of CONCEPTS) { const w = h.wordAt(v.id, c.id, 3000)?.word; if (!w) continue; words++;
      for (const [script, spell] of [['roman', roman], ['ipa', ipa]]) {
        const cut = letters(w, script); if (!cut) { whole++; continue; }
        assert.equal(cut.join(''), spell(w)); assert.equal(cut.length, parse(w).length);
      } } }
  assert.ok(whole / words < .02, `${whole} of ${words} words could not be cut into letters`);
});

test('puzzles: exactly one right answer, four different options, same root, explained from real traces', () => {
  let fair = 0, all = 0; const samples = [];
  for (const seed of SEEDS) {
    const h = history(seed), nameOf = id => h.languages.find(l => l.id === id).name;
    assert.ok(puzzleCount(h) >= 8, `seed ${seed}: only ${puzzleCount(h)} puzzles`);
    for (let i = 0; i < 8; i++) {
      const p = makePuzzle(h, i);
      assert.equal(p.options.length, 4);
      assert.equal(new Set(p.options.map(o => o.roman)).size, 4, 'options look different');
      assert.equal(p.options.filter(o => o.word === h.proto.main[p.concept]).length, 1);
      assert.equal(p.options[p.right].word, h.proto.main[p.concept]);
      for (const o of p.options) assert.ok(parse(o.word).some(t => t.stress), 'options are well formed');
      assert.equal(p.kin.length, 4); assert.equal(new Set(p.kin.map(k => k.language)).size, 4);
      assert.ok(new Set(p.kin.map(k => k.roman)).size >= 3);
      assert.equal(new Set(p.kin.map(k => h.wordAt(k.village, p.concept, 3000).root)).size, 1);
      p.kin.forEach((k, n) => {
        const f = fates(k.steps); assert.equal(f.length, parse(p.truth).length);
        assert.ok(f.every(x => (x.final == null) === (x.at == null)));
        const live = parse(k.word).map(t => t.s); for (const x of f) if (x.at != null) assert.equal(live[x.at], x.final);
        assert.deepEqual(p.fate[n].map(x => x.final), f.map(x => x.final));
      });
      p.options.forEach((o, c) => {
        const e = explain(p, c, { nameOf }); assert.equal(e.right, c === p.right); assert.ok(e.lines.length >= 1 && e.lines.every(l => l && !/undefined|null|NaN|—/.test(l)), e.lines.join(' | '));
        if (seed === SEEDS[0] && i < 3) samples.push(`${e.title} | ${e.lines.join(' ')}`);
        if (c !== p.right) { all++; if (o.fair) fair++; }
      });
      assert.deepEqual(makePuzzle(h, i).options.map(o => o.word), p.options.map(o => o.word), 'deterministic');
    }
  }
  console.log(samples.join('\n')); console.log(`refutable from the four words: ${fair} of ${all}`);
  assert.ok(fair / all > .9);
});

test('facts: people of an unfounded village are found in the village they came from', () => {
  const h = history(1), f = createFacts(h);
  for (const v of h.villages) for (const y of [0, 700, 3000]) { const home = f.home(v.id, y); assert.ok(home != null && h.villages[home].founded <= y); }
});

test('colours in index.html are the tokens of theme.js', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const blocks = { light: /:root \{([\s\S]*?)\n\}/.exec(html)[1], dark: /\n:root\[data-theme="dark"\] \{([\s\S]*?)\n\}/.exec(html)[1], media: /:root:not\(\[data-theme="light"\]\) \{([\s\S]*?)\n {2}\}/.exec(html)[1] };
  const names = { sea: 'sea', 'sea-ink': 'seaInk', 'sea-deep': 'coast', page: 'page', ink: 'ink', soft: 'soft', line: 'line', field: 'field', isolate: 'isolate', 'isolate-word': 'isolateWord', word: 'word', fault: 'fault' };
  for (const [block, css] of Object.entries(blocks)) for (const [name, token] of Object.entries(names)) {
    const m = new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`).exec(css); assert.equal(m?.[1], THEMES[block === 'light' ? 'light' : 'dark'][token], `${block} --${name}`);
  }
  const text = html.replace(/<style>[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, '');
  assert.ok(!/—|!(?!DOCTYPE|--)|·|→/.test(text.replace(/<!--[\s\S]*?-->/g, '').replace('<!DOCTYPE html>', '')), 'house style');
  assert.ok(/name="description" content="([^"]{100,300})"/.test(html));
});
test('every rule can be told', () => { for (const r of RULES) assert.ok(r.name && r.plain && r.parallel, r.id); });
