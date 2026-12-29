import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rng } from '../src/util.js';
import { CONCEPTS } from '../src/concepts.js';
import * as P from '../src/phon.js';

const { applyRule, RULES, RULE, distance } = P;

// ruleId: [[before, after] ...]; equal strings mean "this word must stay as it is"
const CASES = {
  'voice-stops': [["v.'iː.t.a", "v.'iː.d.a"], ["'a.kʷ.a", "'a.gʷ.a"], ["k.'a.n.t.u", "k.'a.n.t.u"], ["m.'a.t.t.a", "m.'a.t.t.a"], ["p.'a.k.a.t.i.p", "p.'a.g.a.d.i.p"]],
  'soften-stops': [["n.'a.d.a", "n.'a.ð.a"], ["l.'a.g.u.b.i", "l.'a.ɣ.u.β.i"], ["'a.gʷ.a", "'a.w.a"], ["b.'a.n.d.a", "b.'a.n.d.a"]],
  'lose-soft': [["k.r.'e.ð.e.r", "k.r.'eː.r"], ["l.'a.ɣ.o", "l.'a.o"], ["s.'a.ɣ.a", "s.'aː"], ["ð.'a.n.a", "ð.'a.n.a"]],
  'voice-hiss': [["r.'o.s.a", "r.'o.z.a"], ["'e.θ.a.f.i", "'e.ð.a.v.i"], ["s.'a.s", "s.'a.s"], ["k.'a.ʃ.u", "k.'a.ʒ.u"]],
  'rhotacism': [["'a.r.b.o.s.e.m", "'a.r.b.o.r.e.m"], ["f.l.'o.z.i.s", "f.l.'o.r.i.s"], ["s.'a.s.t.a", "s.'a.s.t.a"]],
  's-to-h': [["s.'e.p.t.e", "h.'e.p.t.e"], ["n.'a.s.u.s", "n.'a.h.u.s"], ["s.t.'a.n", "s.t.'a.n"], ["p.'a.n.s.a", "p.'a.n.s.a"]],
  'coda-s': [["f.'e.s.t.e", "f.'eː.t.e"], ["'a.h.t.u", "'aː.t.u"], ["m.'a.s", "m.'a.s"], ["m.'a.s.s.a", "m.'a.s.s.a"], ["s.t.'a.n", "s.t.'a.n"]],
  'x-to-h': [["x.a.m.'o.n", "h.a.m.'o.n"], ["xʷ.'a.x.i", "h.'a.h.i"], ["l.'o.x", "l.'o.x"], ["x.n.'a.x.t", "x.n.'a.x.t"]],
  'w-to-v': [["w.'iː.n.u", "v.'iː.n.u"], ["'a.β.i", "'a.v.i"], ["s.'u.l.w.a", "s.'u.l.v.a"], ["t.w.'a.n", "t.w.'a.n"]],
  'th-to-t': [["θ.r.'iː", "t.r.'iː"], ["'e.ð.a.θ", "'e.d.a.t"], ["s.'a.n", "s.'a.n"]],
  'ch-to-sh': [["tʃ.'e.f", "ʃ.'e.f"], ["dʒ.'u.dʒ.a", "ʒ.'u.ʒ.a"], ["l.'a.t.tʃ.o", "l.'a.ʃ.ʃ.o"], ["'a.s.tʃ.i", "'a.ʃ.i"]],
  'ts-to-s': [["ts.'e.n.t", "s.'e.n.t"], ["'a.dz.a", "'a.z.a"], ["p.'e.t.ts.a", "p.'e.s.s.a"], ["t.'a.s", "t.'a.s"]],
  'h-loss': [["h.a.b.'eː.r.e", "a.b.'eː.r.e"], ["s.'i.h.i.t.a", "s.'iː.t.a"], ["h.'a", "h.'a"], ["x.'a.n", "x.'a.n"]],
  'glottal-loss': [["r.'a.ʔ.s", "r.'aː.s"], ["ʔ.'a.m.a", "'a.m.a"], ["q.'a.ʔ", "q.'aː"], ["ʔ.'a", "ʔ.'a"]],
  'final-devoice': [["h.'u.n.d", "h.'u.n.t"], ["g.'a.z", "g.'a.s"], ["b.'a.b.a", "b.'a.b.a"], ["l.'a.n", "l.'a.n"], ["t.'a.z.d", "t.'a.s.t"]],
  'final-loss': [["'a.m.a.t", "'a.m.a"], ["l.'o.s", "l.'o"], ["m.'o.l.t", "m.'o.l.t"], ["b.'o.n", "b.'o.n"], ["'a.t", "'a.t"]],
  'final-vowel': [["n.'aː.m.a", "n.'aː.m"], ["k.'a.t.r.u", "k.'a.t.r.ə"], ["s.'u.l.w.a", "s.'u.l.u"], ["k.'a", "k.'a"], ["m.'a.t.uː", "m.'a.t.uː"], ["k.'a.w.a", "k.'a.u"]],
  'final-iu': [["d.'e.s.u", "d.'e.s"], ["t.'a.n.i", "t.'a.n"], ["t.'a.n.a", "t.'a.n.a"], ["p.'a.t.r.i", "p.'a.t.r.ə"]],
  'syncope': [["k.'a.l.i.d.o", "k.'a.l.d.o"], ["k.a.n.'a.r.u", "k.a.n.'a.r.u"], ["k.'a.n.t.i.d.o", "k.'a.n.t.i.d.o"], ["m.'a.b.i.t.a", "m.'a.p.t.a"], ["l.'a.u.r.i.t.a", "l.'a.u.r.t.a"]],
  'pretonic-loss': [["k.o.r.'oː.n.a", "k.r.'oː.n.a"], ["m.a.t.'u.k.a", "m.a.t.'u.k.a"], ["s.a.r.'u.m.a", "s.r.'u.m.a"], ["k.'o.r.o", "k.'o.r.o"]],
  'schwa-loss': [["s.'a.m.ə.d.i", "s.'a.m.d.i"], ["k.ə.n.'a.r.ə", "k.n.'a.r"], ["m.ə.t.'a.t.r.ə", "m.ə.t.'a.t.r.ə"], ["k.'ə.t", "k.'ə.t"], ["t.'a.k.ə.n.ə.t.ə", "t.'a.k.ə.n.t"]],
  'final-cluster': [["m.'o.l.t", "m.'o.l"], ["kʷ.'u.t.q", "kʷ.'u.t"], ["ʔ.'i.ʁ.s", "ʔ.'i.ʁ.s"], ["k.'a.t", "k.'a.t"]],
  'degeminate': [["g.'u.t.t.a", "g.'u.t.a"], ["l.'a.t.tʃ.o", "l.'a.tʃ.o"], ["'a.k.t.a", "'a.k.t.a"]],
  'r-loss': [["k.'a.r.d", "k.'aː.d"], ["f.'a.r", "f.'aː"], ["k.'a.r.a", "k.'a.r.a"], ["f.'e.r.r.o", "f.'e.r.r.o"], ["ʔ.'i.ʁ.s", "ʔ.'iː.s"]],
  'blur': [["b.a.n.'a.n.a", "b.ə.n.'a.n.ə"], ["'a.m.i.k.o", "'a.m.i.k.ə"], ["a.m.'a", "a.m.'a"], ["t.'e.a", "t.'e.a"]],
  'length-loss': [["m.'aː.t.eː.r", "m.'a.t.e.r"], ["m.'a.t.a", "m.'a.t.a"], ["k.'ãː˩", "k.'ã˩"]],
  'vowel-shift': [["m.'oː.n.a", "m.'uː.n.a"], ["h.'uː.s", "h.'a.u.s"], ["n.'aː.m.ə", "n.'æː.m.ə"], ["f.'eː.t", "f.'iː.t"], ["m.'iː.n.a", "m.'a.i.n.a"], ["m.'o.n.a", "m.'o.n.a"]],
  'break-high': [["w.'iː.n", "w.'a.i.n"], ["h.'uː.s", "h.'a.u.s"], ["f.'eː.t", "f.'eː.t"], ["s.'i.n", "s.'i.n"]],
  'a-to-o': [["s.a.l.'aː.m", "s.a.l.'oː.m"], ["s.'a.l", "s.'a.l"]],
  'smooth': [["'a.u.r.u", "'oː.r.u"], ["k.'e.i.t", "k.'eː.t"], ["m.a.'i.t.a", "m.a.'i.t.a"], ["r.'o.u", "r.'oː"], ["l.'o.i.m.u", "l.'o.i.m.u"]],
  'u-to-y': [["l.'uː.n.a", "l.'yː.n.a"], ["'a.u.t.u", "'a.u.t.y"]],
  'unround': [["k.'y.r.i.o.s", "k.'i.r.i.o.s"], ["f.'øː.t", "f.'eː.t"], ["f.'u.t", "f.'u.t"]],
  'umlaut': [["f.'oː.t.i", "f.'øː.t.i"], ["m.'uː.s.i", "m.'yː.s.i"], ["g.'a.s.t.i", "g.'æ.s.t.i"], ["f.'oː.t.a", "f.'oː.t.a"], ["k.'a.t.j.a", "k.'æ.t.j.a"]],
  'raise-before-i': [["h.'e.l.p.i.t", "h.'i.l.p.i.t"], ["k.'o.r.i", "k.'u.r.i"], ["h.'e.l.p.a", "h.'e.l.p.a"]],
  'open-short': [["b.'u.k.k.a", "b.'o.k.k.a"], ["p.'i.s.k.i", "p.'e.s.k.i"], ["l.'uː.n.a", "l.'uː.n.a"]],
  'break-mid': [["b.'o.n.u", "b.w.'o.n.u"], ["p.'e.d.e", "p.j.'e.d.e"], ["p.'o.r.t.a", "p.'o.r.t.a"], ["t.r.'e.m.a", "t.r.'e.m.a"], ["b.'oː.n.u", "b.'oː.n.u"], ["'e.r.b.a", "'e.r.b.a"], ["'e.r.u", "j.'e.r.u"]],
  'merge-vowels': [["t.i.m.'a.e.t.e", "t.i.m.'aː.t.e"], ["l.'a.ə", "l.'aː"], ["d.'u.a", "d.'u.a"], ["k.e.'a.t", "k.'aː.t"]],
  'l-to-u': [["'a.l.t.e.r", "'a.u.t.e.r"], ["b.r.a.z.'i.l", "b.r.a.z.'i.u"], ["'a.l.a", "'a.l.a"], ["'a.l.l.a", "'a.l.l.a"], ["k.'u.l.t.a", "k.'uː.t.a"]],
  'k-to-ch': [["k.'e.n.t.u", "tʃ.'e.n.t.u"], ["g.'e.l.k.i", "dʒ.'e.l.tʃ.i"], ["k.'a.n.t.u", "k.'a.n.t.u"], ["b.'a.k.k.i", "b.'a.t.tʃ.i"], ["'a.ŋ.k.i", "'a.n.tʃ.i"], ["kʷ.'i.s", "kʷ.'i.s"], ["k.j.'a.r.a", "tʃ.'a.r.a"]],
  'k-to-ts': [["r.'u.k.e", "r.'u.ts.e"], ["g.'i.n.a", "dz.'i.n.a"], ["r.'u.k.a", "r.'u.k.a"]],
  't-to-ch': [["t.'i.a", "tʃ.'i.a"], ["d.'i.s.i", "dʒ.'i.ʃ.i"], ["t.'e.a", "t.'e.a"], ["n.a.t.j.'u.r", "n.a.tʃ.'u.r"]],
  'n-to-ny': [["v.'i.n.j.a", "v.'i.ɲ.a"], ["l.'i.n.a", "ʎ.'i.n.a"], ["n.'e.l.o", "n.'e.l.o"]],
  'grimm-open': [["p.'a.t.e.r", "f.'a.θ.e.r"], ["t.r.'eː.s", "θ.r.'eː.s"], ["s.t.'e.l.k.a", "s.t.'e.l.x.a"], ["m.'a.t.t.a", "m.'a.t.t.a"], ["kʷ.'o.d", "xʷ.'o.d"]],
  'grimm-harden': [["d.'e.k.e.m", "t.'e.k.e.m"], ["b.'u.g.a.gʷ.a", "p.'u.k.a.kʷ.a"], ["m.'a.n.a", "m.'a.n.a"]],
  't-to-ts': [["t.'e.n.t.a", "ts.'e.n.t.a"], ["t.r.'a.t.a", "t.r.'a.t.a"], ["'a.t.a", "'a.t.a"]],
  'kw-to-p': [["'a.kʷ.a", "'a.p.a"], ["l.'i.n.gʷ.a", "l.'i.n.b.a"], ["k.'a.p.a", "k.'a.p.a"]],
  'kw-to-k': [["kʷ.'a.t.r.e", "k.'a.t.r.e"], ["xʷ.'a.gʷ.i", "x.'a.g.i"]],
  'q-to-k': [["q.'a.l.b", "k.'a.l.b"], ["k.'a.l", "k.'a.l"]],
  'q-to-catch': [["q.'a.l.b", "ʔ.'a.l.b"], ["n.'a.q", "n.'a.ʔ"], ["kʷ.'u.t.q", "kʷ.'u.t.q"]],
  'lh-to-l': [["ɬ.'uː.d", "l.'uː.d"], ["q.'a.ɬ", "q.'a.l"], ["l.'a.s", "l.'a.s"]],
  'rh-to-h': [["ʁ.'i.u", "h.'i.u"], ["t.'a.ʁ.a", "t.'a.h.a"], ["t.'a.ʁ", "t.'a.ʁ"], ["t.ʁ.'a.n", "t.ʁ.'a.n"]],
  'nasal-vowels': [["b.'o.n", "b.'õ"], ["k.'a.m.p.o", "k.'ã.p.o"], ["b.'o.n.a", "b.'o.n.a"], ["'a.n.n.a", "'a.n.n.a"], ["'aː.ŋ.k.a", "'ãː.k.a"]],
  'nasal-place': [["i.n.p.'o.s", "i.m.p.'o.s"], ["'a.m.t.a", "'a.n.t.a"], ["'a.n.k.u", "'a.ŋ.k.u"], ["'a.m.r.a", "'a.m.r.a"]],
  'nd-to-n': [["p.a.l.'u.m.b.a", "p.a.l.'u.m.a"], ["l.'a.n.d", "l.'a.n"], ["k.'a.n.t.a", "k.'a.n.t.a"]],
  'nt-to-tt': [["d.r.'i.ŋ.k.a", "d.r.'i.k.k.a"], ["k.'a.m.p.o", "k.'a.p.p.o"], ["k.'a.n.d.a", "k.'a.n.d.a"], ["k.'a.n.t", "k.'a.n.t"], ["'a.ŋ.kʷ.a", "'a.k.kʷ.a"]],
  'e-before-s': [["s.k.'o.l.a", "e.s.k.'o.l.a"], ["s.'o.l.a", "s.'o.l.a"], ["ʃ.m.'a.n", "ʃ.m.'a.n"]],
  'echo-vowel': [["'a.l.b.a", "'a.l.a.b.a"], ["g.'o.r.m", "g.'o.r.o.m"], ["'a.l.t.a", "'a.l.t.a"], ["'aː.l.b.a", "'aː.l.b.a"], ["s.'u.l.w.a", "s.'u.l.w.a"]],
  'glide-between': [["d.'u.a", "d.'u.w.a"], ["t.'i.a", "t.'i.j.a"], ["m.'a.i", "m.'a.i"], ["l.'a.o", "l.'a.w.o"]],
  'vowel-to-glide': [["f.'iː.l.i.a", "f.'iː.l.j.a"], ["k.u.'a.n.a", "k.w.'a.n.a"], ["t.'i.a", "t.'i.a"], ["m.a.r.t.i.'a", "m.a.r.t.i.'a"], ["n.i.'a.t.u", "n.j.'a.t.u"]],
  'metathesis': [["g.'o.r.d", "g.r.'o.d"], ["'a.l.b.a", "l.'a.b.a"], ["m.'i.l.k", "m.'i.l.k"], ["k.'a.r.a", "k.'a.r.a"], ["p.'e.r.t.a", "p.r.'e.t.a"]],
  'clash-to-double': [["'o.k.t.o", "'o.t.t.o"], ["s.'a.k.s.o", "s.'a.s.s.o"], ["'a.p.tʃ.a", "'a.t.tʃ.a"], ["'a.s.t.a", "'a.s.t.a"], ["'a.t.r.a", "'a.t.r.a"]],
  'stress-first': [["s.a.g.'a", "s.'aː.g.a"], ["k.a.n.t.'a.r.i", "k.'a.n.t.a.r.i"], ["s.'aː.g.a", "s.'aː.g.a"], ["k.'a.n.t.u", "k.'a.n.t.u"]],
  'tone-birth': [["g.'oː.r.a", "k.'oː˩.r.a"], ["k.'oː.r.a", "k.'oː˥.r.a"], ["m.'oː.r.a", "m.'oː.r.a"], ["d.a.m.'a.n", "t.a.m.'a˩.n"], ["k.'a˩.n", "k.'a˩.n"]],
};

test('every rule does what it says, and only that', () => {
  for (const r of RULES) assert.ok(CASES[r.id]?.length, 'no cases for ' + r.id);
  for (const [id, cases] of Object.entries(CASES)) {
    assert.ok(RULE[id], 'unknown rule ' + id);
    for (const [from, to] of cases.map(c => c.map(w => w.normalize('NFD')))) {
      assert.ok(P.isLegal(from), `${id}: test word ${from} is not legal`);
      assert.equal(applyRule(id, from), to, `${id}: ${from}`);
    }
    assert.ok(cases.some(([a, b]) => a !== b), id + ' needs a case that changes');
  }
});

test('rule cards are complete and plainly written', () => {
  const families = new Set(['lenition', 'loss', 'vowel', 'palatal', 'chain', 'nasal', 'add', 'tone', 'other']);
  assert.equal(new Set(RULES.map(r => r.id)).size, RULES.length);
  assert.equal(new Set(RULES.map(r => r.name)).size, RULES.length);
  for (const r of RULES) {
    for (const k of ['id', 'name', 'plain', 'notation', 'parallel', 'family']) assert.ok(typeof r[k] === 'string' && r[k].length > 2, r.id + ' ' + k);
    assert.ok(families.has(r.family), r.id + ' family');
    assert.ok(r.weight > 0 && r.weight <= 1, r.id + ' weight');
    assert.ok(!/[!…—]/.test(r.name + r.plain + r.parallel), r.id + ' punctuation');
    assert.ok(/[.]$/.test(r.plain) && /[."]$/.test(r.parallel), r.id + ' full stop');
    assert.ok(!/obstruent|fricative|vocalic|syllabic|phoneme|allophone|lenition|voiceless stop/i.test(r.name + r.plain), r.id + ' jargon');
    for (const f of r.feeds || []) assert.ok(RULE[f], `${r.id} feeds unknown ${f}`);
    assert.equal(r.apply("k.'a.n.t.u"), applyRule(r.id, "k.'a.n.t.u"));
  }
});

test('segments: every one has features', () => {
  const C = 'p b t d k g q ʔ kʷ gʷ ɸ β f v θ ð s z ʃ ʒ x ɣ xʷ h ts dz tʃ dʒ m n ɲ ŋ l ʎ ɬ r ʁ w j'.split(' ');
  const V = 'i y ɨ u e ø ə o ɛ ɔ æ a'.split(' ');
  assert.deepEqual([...P.CONSONANTS].sort(), [...C].sort());
  assert.deepEqual([...P.VOWELS].sort(), [...V].sort());
  for (const s of C) assert.equal(P.SEG[s].type, 'C');
  for (const s of V) assert.equal(P.SEG[s].type, 'V');
  const f = P.featuresOf('ẽː˩'.normalize('NFD'));
  assert.deepEqual([f.base, f.nasal, f.long, f.tone, f.front], ['e', true, true, '˩', true]);
  assert.equal(P.featuresOf('?'), undefined);
});

test('parse and build are inverse; illegal words are left alone', () => {
  for (const w of ["k.'a.n.t.u", "p.'aː.r.a", "s.'ẽː˩".normalize('NFD')]) assert.equal(P.build(P.parse(w)), w);
  assert.deepEqual(P.parse("k.'a"), [{ s: 'k', stress: false }, { s: 'a', stress: true }]);
  for (const w of ['', 'k', "'a", 'k.a', "k.'a.'a", "k.'a.%"]) {
    assert.equal(P.isLegal(w), false, w);
    for (const r of RULES) assert.equal(applyRule(r.id, w), w);
  }
});

test('ipa: stress mark before the syllable, none on one-syllable words', () => {
  const t = [["k.'a.n.t.u", 'ˈkantu'], ["k.a.n.'a.r.u", 'kaˈnaru'], ["k.'a.n", 'kan'], ["'a.m.a", 'ˈama'], ["a.s.t.'a.r.a", 'aˈstara'], ["a.k.t.'a.r.a", 'akˈtara'], ["a.t.t.'a.k", 'atˈtak'],
    ["k.a.n.t.r.'a.m", 'kanˈtram'], ["m.'a.i", 'mai'], ["m.a.'i", 'maˈi'], ["m.'i.a", 'ˈmia'], ["s.u.l.w.'a", 'sulˈwa'], ["k.'a.u.n.a", 'ˈkauna'], ["b.'õ".normalize('NFD'), 'bõ'], ["k.'a˥.n.i", 'ˈka˥ni']];
  for (const [w, x] of t) assert.equal(P.ipa(w), x.normalize('NFC'), w);
});

test('roman: readable spelling', () => {
  const t = [["k.'a.n.t.u", 'kantu'], ["m.'iː.t.a", 'mīta'], ["s.'u.l.w.a", 'sulwa'], ["q.'a.ɬ", 'qalh'], ["ʔ.'i.ʁ.s", '’irhs'], ["kʷ.'u.t.q", 'kwutq'], ["l.'a.t.tʃ.o", 'latcho'], ["'a.ʃ.ʃ.a", 'assha'],
    ["'a.ŋ.k.a", 'anka'], ["'a.ŋ.a", 'anga'], ["'a.ŋ.g.a", 'angga'], ["f.'yː.t.i", 'fǖti'], ["b.'õ".normalize('NFD'), 'bõ'], ["k.'aː˥", 'káa'], ["k.'a˩.j.ə", 'kàyë']];
  for (const [w, x] of t) assert.equal(P.roman(w), x.normalize('NFC'), w);
});

test('distance is symmetric, zero only for the same word, and calibrated', () => {
  const near = [["k.'a.n.t.u", "k.'a.n.d.u"], ["k.'a.n.t.u", "k.'a.n.t"], ["v.'iː.t.a", "v.'iː.d.a"], ["k.'e.n.t.u", "tʃ.'e.n.t.u"], ["s.'e.p.t.a", "h.'e.p.t.a"], ["k.'a.m.p.o", "k.'ã.p.o".normalize('NFD')], ["w.'i.n.u", "v.'i.n.u"], ["'a.kʷ.a", "'a.p.a"]];
  for (const [a, b] of near) { const d = distance(a, b); assert.ok(d > 0.01 && d < 0.28, `${a} ${b} ${d}`); assert.equal(d, distance(b, a)); }
  const far = [["k.'a.n.t.u", "s.'i.l.e.m.o"], ["m.'a.r.i", "t.'u.k.o.s"], ["q.'a.ɬ", "m.'i.n.u"]];
  for (const [a, b] of far) assert.ok(distance(a, b) > 0.6, `${a} ${b} ${distance(a, b)}`);
  assert.equal(distance("k.'a.n", "k.'a.n"), 0);
});

test('align pairs sounds up and marks what changed', () => {
  assert.deepEqual(P.align("k.'e.n.t.u", "tʃ.'e.n.t"), [['k', 'tʃ', true], ['e', 'e', false], ['n', 'n', false], ['t', 't', false], ['u', null, true]]);
  assert.deepEqual(P.align("s.k.'o.l.a", "e.s.k.'o.l.a")[0], [null, 'e', true]);
  const r = rng('align'), words = Object.values(P.makeProto(r));
  for (let i = 0; i < 300; i++) {
    const a = r.pick(words), b = r.pick(words), p = P.align(a, b);
    assert.equal(p.map(x => x[0]).filter(Boolean).join('.'), a.replace("'", ''));
    assert.equal(p.map(x => x[1]).filter(Boolean).join('.'), b.replace("'", ''));
  }
});

const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const len = w => w.split('.').length;

test('proto lexicons: complete, legal, sayable, distinct, each in its own style', () => {
  for (const style of ['main', 'highland']) for (let s = 0; s < 40; s++) {
    const p = P.makeProto(rng('p' + s), style), w = Object.values(p);
    assert.deepEqual(Object.keys(p), CONCEPTS.map(c => c.id));
    assert.equal(new Set(w).size, w.length, 'homophones');
    assert.equal(new Set(w.map(P.roman)).size, w.length, 'spelled alike');
    for (const x of w) assert.ok(P.isSayable(x) && !P.isRude(x), x);
    const m = mean(w.map(len)), inv = P.inventory(w);
    if (style === 'main') { assert.ok(m > 4.2 && m < 5.8, 'mean ' + m); assert.ok(!inv.has('q') && !inv.has('ɬ') && !inv.has('ʁ')); }
    else { assert.ok(m > 3.2 && m < 4.4, 'mean ' + m); assert.ok(inv.has('q') && inv.has('ɬ') && inv.has('ʔ') && !inv.has('b')); assert.ok([...inv].filter(x => P.SEG[x]?.type === 'V').length <= 4); }
    let close = 0;
    for (let i = 0; i < w.length; i++) for (let j = 0; j < i; j++) if (distance(w[i], w[j]) < 0.2) close++;
    assert.ok(close <= 4, `${close} near-homophones`);
  }
});

test('coined words are new, legal and use only sounds the language has', () => {
  for (const style of ['main', 'highland']) {
    const r = rng('coin' + style), words = Object.values(P.makeProto(r, style)), inv = P.inventory(words);
    for (let i = 0; i < 200; i++) {
      const w = P.coin(r, words);
      assert.ok(P.isSayable(w) && !words.includes(w), w);
      for (const s of P.inventory([w])) assert.ok(inv.has(s), `${w} has ${s}`);
    }
    assert.ok(P.isLegal(P.coin(r, words.slice(0, 2))));
    assert.ok(P.isLegal(P.coin(r, [])));
  }
});

test('compounds: one stress, on the first part; short enough; both parts recognisable', () => {
  for (const style of ['main', 'highland']) {
    const r = rng('comp' + style), words = Object.values(P.makeProto(r, style)), syl = [];
    for (let i = 0; i < 1500; i++) {
      const a = r.pick(words), b = r.pick(words), w = P.compound(a, b);
      assert.ok(P.isSayable(w), `${a} + ${b} = ${w}`);
      const head = a.split('.').slice(0, a.startsWith("'") ? 1 : 2).join('.');   // the start of the first word is untouched
      assert.ok(w.startsWith(head), `${a} + ${b} = ${w}`);
      assert.ok(len(w) >= Math.max(len(a), 4), `${a} + ${b} = ${w}`);
      syl.push(P.syllableCount(w));
    }
    assert.ok(Math.max(...syl) <= 5 && syl.filter(x => x > 4).length < 0.03 * syl.length, 'syllables ' + Math.max(...syl));
  }
});

// Random histories: 20 plausible laws in a row
function history(style, k, steps = 20) {
  const r = rng(`${style}/${k}`), proto = Object.values(P.makeProto(r, style)), log = [];
  let words = proto;
  for (let i = 0; i < steps; i++) {
    const ok = RULES.filter(x => !log.slice(-4).includes(x.id) && P.isPlausible(x.id, words));
    if (!ok.length) break;
    const rule = r.weighted(ok, x => x.weight);
    log.push(rule.id);
    const next = words.map(w => applyRule(rule.id, w));
    next.forEach((w, j) => { if (!P.isLegal(w)) assert.fail(`${rule.id}: ${words[j]} -> ${w}`); if (w !== words[j] && !P.isSayable(w)) assert.fail(`${rule.id} left something unsayable: ${words[j]} -> ${w}`); });
    words = next;
  }
  return { proto, words, log };
}

test('300 random histories of 20 laws never break a word or wreck a language', () => {
  const lengths = [], homo = [], far = [];
  for (const style of ['main', 'highland']) for (let k = 0; k < 150; k++) {
    const { proto, words, log } = history(style, k);
    assert.ok(log.length >= 6, `${style} ${k} got stuck after ${log.length}`);
    const m = mean(words.map(len)), h = 1 - new Set(words).size / words.length;
    assert.ok(m >= 2.9 && m <= 7, `${style} ${k}: mean length ${m}`);
    assert.ok(h <= 0.14, `${style} ${k}: homophones ${h}`);
    lengths.push(m); homo.push(h); far.push(mean(words.map((w, i) => distance(w, proto[i]))));
  }
  assert.ok(mean(homo) < 0.03, 'homophones on average ' + mean(homo));
  assert.ok(mean(far) > 0.25 && mean(far) < 0.6, 'distance to the ancestor on average ' + mean(far));
});

test('distances over a whole lexicon: strangers far, cousins near', () => {
  const strangers = [], once = [];
  for (let k = 0; k < 10; k++) {
    const r = rng('dist' + k), w = Object.values(P.makeProto(r));
    for (let i = 0; i < 300; i++) { const a = r.pick(w), b = r.pick(w); if (a !== b) strangers.push(distance(a, b)); }
    for (const rule of RULES) for (const x of w) { const y = applyRule(rule.id, x); if (y !== x) once.push(distance(x, y)); }
  }
  assert.ok(strangers.filter(d => d > 0.6).length > 0.8 * strangers.length);
  assert.ok(once.filter(d => d >= 0.01 && d <= 0.3).length > 0.9 * once.length);
});

test('no law touches a word outside its own business: idle laws return the very same string', () => {
  const w = "m.'a.n";
  for (const id of ['voice-stops', 'rhotacism', 'q-to-k', 'smooth', 'metathesis', 'tone-birth']) assert.equal(applyRule(id, w), w);
});

test('plausibility: refuses laws with nothing to do and laws that would wreck the lexicon', () => {
  const words = Object.values(P.makeProto(rng('plaus')));
  assert.equal(P.isPlausible('q-to-k', words), false);
  assert.equal(P.isPlausible('degeminate', words), false);
  assert.equal(P.isPlausible('no-such-law', words), false);
  assert.equal(P.isPlausible('final-vowel', []), false);
  assert.ok(P.isPlausible('soften-stops', words) || P.isPlausible('voice-stops', words));
  assert.ok(P.ruleImpact('final-vowel', words) > 0.5);
  // words told apart only by their last vowel must not lose it
  const twins = ['t', 'k', 'm', 'n', 's', 'l'].flatMap(c => ['a', 'i', 'u'].map(v => `${c}.'a.r.${v}`));
  assert.equal(P.isPlausible('final-vowel', twins), false);
});

test('deterministic', () => {
  for (const style of ['main', 'highland']) {
    assert.deepEqual(P.makeProto(rng(7), style), P.makeProto(rng(7), style));
    assert.deepEqual(history(style, 3).words, history(style, 3).words);
  }
  const w = Object.values(P.makeProto(rng(7)));
  assert.equal(P.coin(rng(1), w), P.coin(rng(1), w));
});

test('fast enough', () => {
  const w = Object.values(P.makeProto(rng('speed'))).slice(0, 60);
  const fresh = [];
  for (let k = 0; k < 40; k++) fresh.push(Object.values(P.makeProto(rng('speed' + k))).slice(0, 60));
  let t = performance.now();
  for (const l of fresh) for (const r of RULES) for (const x of l) applyRule(r.id, x);
  const perLexicon = (performance.now() - t) / (fresh.length * RULES.length);
  assert.ok(perLexicon < 0.7, `applyRule over 60 new words: ${perLexicon.toFixed(3)} ms`);
  t = performance.now();
  let n = 0;
  for (let k = 0; k < 30; k++) for (const a of w) for (const b of w) { distance(a, b); n++; }
  assert.ok(n / (performance.now() - t) > 200, 'distance: fewer than 200k per second');
});
