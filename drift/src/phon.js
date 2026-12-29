// Drift's historical linguistics: sounds, sound laws, and what words look like.
//
// A word is a plain string of IPA segments joined by "." with "'" in front of its one stressed vowel: k.'a.n.t.u
// Internally a word is split into tokens, and a stressed vowel keeps its "'" so stress travels with the vowel.
//
// How a sound law works here:
//   1. every segment looks at the ORIGINAL word and decides what it becomes (one simultaneous pass, no exceptions);
//   2. tidy() applies the same few housekeeping habits to every changed word (see tidy);
//   3. if the result would not be a word at all (fewer than two sounds), the word stays as it was.

// ---------------------------------------------------------------------------------------------------------------
// Segments and features
// ---------------------------------------------------------------------------------------------------------------

import { CONCEPTS } from './concepts.js';

const NASAL = '\u0303', LONG = 'ː', HIGH = '˥', LOW = '˩';

// place, manner, voiced, sonority (1 closed … 5 almost a vowel)
const C_TABLE = {
  p: ['labial', 'stop', 0], b: ['labial', 'stop', 1], t: ['alveolar', 'stop', 0], d: ['alveolar', 'stop', 1],
  k: ['velar', 'stop', 0], g: ['velar', 'stop', 1], q: ['uvular', 'stop', 0], ʔ: ['glottal', 'stop', 0],
  kʷ: ['velar', 'stop', 0], gʷ: ['velar', 'stop', 1],
  ɸ: ['labial', 'fricative', 0], β: ['labial', 'fricative', 1], f: ['labiodental', 'fricative', 0], v: ['labiodental', 'fricative', 1],
  θ: ['dental', 'fricative', 0], ð: ['dental', 'fricative', 1], s: ['alveolar', 'fricative', 0], z: ['alveolar', 'fricative', 1],
  ʃ: ['postalveolar', 'fricative', 0], ʒ: ['postalveolar', 'fricative', 1], x: ['velar', 'fricative', 0], ɣ: ['velar', 'fricative', 1],
  xʷ: ['velar', 'fricative', 0], h: ['glottal', 'fricative', 0],
  ts: ['alveolar', 'affricate', 0], dz: ['alveolar', 'affricate', 1], tʃ: ['postalveolar', 'affricate', 0], dʒ: ['postalveolar', 'affricate', 1],
  m: ['labial', 'nasal', 1], n: ['alveolar', 'nasal', 1], ɲ: ['palatal', 'nasal', 1], ŋ: ['velar', 'nasal', 1],
  l: ['alveolar', 'lateral', 1], ʎ: ['palatal', 'lateral', 1], ɬ: ['alveolar', 'fricative', 0],
  r: ['alveolar', 'rhotic', 1], ʁ: ['uvular', 'rhotic', 1], w: ['labial', 'glide', 1], j: ['palatal', 'glide', 1],
};
// height 0 (open) … 3 (close), back 0 (front) … 2 (back), rounded
const V_TABLE = {
  i: [3, 0, 0], y: [3, 0, 1], ɨ: [3, 1, 0], u: [3, 2, 1], e: [2, 0, 0], ø: [2, 0, 1], ə: [1.5, 1, 0], o: [2, 2, 1],
  ɛ: [1, 0, 0], ɔ: [1, 2, 1], æ: [0.4, 0, 0], a: [0, 1, 0],
};
const SONORITY = { stop: 1, affricate: 1.5, fricative: 2, nasal: 3, lateral: 4, rhotic: 4, glide: 5 };

export const CONSONANTS = Object.keys(C_TABLE);
export const VOWELS = Object.keys(V_TABLE);

/** Features of every plain segment. Vowels with nasal / long / tone marks: use featuresOf(). */
export const SEG = {};
// Every token that can occur in a word, stressed vowels included: "a", "'a", "ãː˥" … -> features
const FEAT = new Map();

for (const s of CONSONANTS) {
  const [place, manner, voiced] = C_TABLE[s];
  const sonorant = SONORITY[manner] >= 3;
  SEG[s] = Object.freeze({
    seg: s, type: 'C', place, manner, voiced: !!voiced, sonorant, obstruent: !sonorant, sonority: SONORITY[manner],
    round: s === 'w' || s.endsWith('ʷ'), lateral: 'lʎɬ'.includes(s), nasal: manner === 'nasal',
    stop: manner === 'stop', fricative: manner === 'fricative', affricate: manner === 'affricate',
    liquid: manner === 'lateral' || manner === 'rhotic', glide: manner === 'glide',
    palatal: place === 'palatal' || place === 'postalveolar', stress: false,
  });
  FEAT.set(s, SEG[s]);
}
for (const base of VOWELS) {
  const [height, back, round] = V_TABLE[base];
  for (const stress of [false, true]) for (const nasal of [false, true]) for (const long of [false, true]) for (const tone of ['', HIGH, LOW]) {
    const seg = base + (nasal ? NASAL : '') + (long ? LONG : '') + tone;
    const f = Object.freeze({
      seg, type: 'V', base, height, back, round: !!round, nasal, long, tone, stress,
      front: back === 0, high: height === 3, voiced: true, sonorant: true, sonority: 6,
      plain: !nasal && !long && !tone,
    });
    FEAT.set((stress ? "'" : '') + seg, f);
    if (seg === base && !stress) SEG[base] = f;
  }
}
Object.freeze(SEG);

const EDGE = Object.freeze({ seg: '#', type: '#', sonority: 0 });     // what lies beyond either end of a word

/** Features of any segment, vowel marks included. Unknown segment -> undefined. */
export function featuresOf(seg) { return FEAT.get(seg) || FEAT.get(seg.normalize('NFD')); }

/** The same vowel with some properties changed; stress and everything not named is kept. */
function vowel(f, ch) {
  const pick = k => (k in ch ? ch[k] : f[k]);
  return (pick('stress') ? "'" : '') + pick('base') + (pick('nasal') ? NASAL : '') + (pick('long') ? LONG : '') + pick('tone');
}
const longer = f => vowel(f, { long: true });

// Voiceless / voiced partners
const VOICE = { p: 'b', t: 'd', k: 'g', kʷ: 'gʷ', f: 'v', ɸ: 'β', θ: 'ð', s: 'z', ʃ: 'ʒ', x: 'ɣ', ts: 'dz', tʃ: 'dʒ' };
const DEVOICE = Object.fromEntries(Object.entries(VOICE).map(([a, b]) => [b, a]));

// ---------------------------------------------------------------------------------------------------------------
// Reading and writing words
// ---------------------------------------------------------------------------------------------------------------

/** A Map that forgets everything once it grows too big, so long sessions cannot eat memory. */
class Cache extends Map { set(k, v) { if (this.size > 60000) this.clear(); return super.set(k, v); } }

const WORDS = new Cache();
/** word -> {t: tokens, f: features, n} or null when the word is not legal. Shared and read-only. */
function read(word) {
  let c = WORDS.get(word);
  if (c === undefined) { c = analyse(String(word).split('.')); WORDS.set(word, c); }
  return c;
}
function analyse(t) {
  const f = new Array(t.length);
  let stresses = 0;
  for (let i = 0; i < t.length; i++) {
    f[i] = FEAT.get(t[i]);
    if (!f[i]) return null;
    if (f[i].stress) stresses++;
  }
  return stresses === 1 && t.length >= 2 ? { t, f, n: t.length } : null;
}

/** true for a well-formed word: known segments, one stressed vowel, at least two segments. */
export const isLegal = word => typeof word === 'string' && read(word) !== null;

export function parse(word) {
  return word.split('.').map(x => (x[0] === "'" ? { s: x.slice(1), stress: true } : { s: x, stress: false }));
}
export function build(tokens) {
  return tokens.map(x => (x.stress ? "'" : '') + x.s).join('.');
}

/** Is the vowel at i+1 just the tail of a diphthong that starts at i (a.i, e.u …)? */
function isDiphthong(f, i) {
  const a = f[i], b = f[i + 1];
  return !!a && !!b && a.type === 'V' && b.type === 'V' && b.high && !b.long && !b.stress && a.base !== b.base
    && !(f[i + 2] && f[i + 2].type === 'V') && !(f[i - 1] && f[i - 1].type === 'V');
}

// ---------------------------------------------------------------------------------------------------------------
// What can be said: consonant clusters
// ---------------------------------------------------------------------------------------------------------------

const S = s => new Set(s.split(' '));
const has = { hiss: S('s ʃ'), buzz: S('z ʒ'), beforeN: S('k g p x f s ʃ z'), beforeM: S('s ʃ z x'), hard: S('p t k q kʷ') };

/** Can these two consonants open a word? */
function opens2(a, b) {
  const x = a.seg, y = b.seg;
  if (a.sonorant && !b.glide) return false;
  if (x === 'h' || x === 'ʔ') return b.glide;
  if (b.glide) return !a.glide && !(y === 'j' && a.palatal) && !(y === 'w' && a.round);
  if (b.liquid) return !a.affricate && x !== 'ɬ';
  if (y === 'v') return a.place !== 'labial' && a.place !== 'labiodental' && x !== 'ɬ';        // tv, dv, sv as in Slavic
  if (y === 'n' || y === 'ɲ') return has.beforeN.has(x);
  if (y === 'm') return has.beforeM.has(x);
  if (has.hiss.has(x)) return has.hard.has(y) || y === 'tʃ' || y === 'x' || y === 'f';
  if (x === 'ɬ') return has.hard.has(y) || b.affricate;
  if (has.buzz.has(x)) return y === 'b' || y === 'd' || y === 'g' || y === 'gʷ';
  if (y === 'ɬ') return x === 't' || x === 'k' || x === 'q' || x === 'p';
  if (y === 's' || y === 'ʃ') return x === 'p' || x === 'k' || x === 'q';
  if (y === 't') return x === 'p' || x === 'k' || x === 'q' || x === 'x' || x === 'f';
  if (y === 'd') return x === 'b' || x === 'g';
  return false;
}
/** Can this run of consonants open a word? */
function canOpen(run) {
  if (run.length < 2) return true;
  if (run.length === 2) return opens2(run[0], run[1]);
  return run.length === 3 && has.hiss.has(run[0].seg) && has.hard.has(run[1].seg) && (run[2].liquid || run[2].glide) && opens2(run[1], run[2]);
}
function closes2(a, b) {
  const x = a.seg, y = b.seg;
  if (b.glide || y === 'ʔ' || y === 'h' || a.glide || a.affricate) return false;
  if (a.liquid) return (!b.liquid && y !== 'ŋ') || (a.manner === 'rhotic' && y === 'l');
  if (a.nasal) return b.obstruent;
  if (b.sonorant) return false;
  if (x === 'h') return !b.voiced;
  if (x === 'ʔ') return true;
  if (b.voiced !== a.voiced && VOICE[x]) return false;
  if (a.fricative) return b.stop || (y === 's' && x !== 'ʃ' && x !== 's');
  if (y === 's' || y === 'ʃ' || y === 'ɬ') return x !== 't' || y === 'ɬ';
  return b.stop && (y === 't' || y === 'd' || x === 't' || x === 'd');
}
/** Can this run of consonants close a word? */
function canClose(run) {
  if (run.length < 2) return !run[0] || !run[0].glide;
  if (run.length === 2) return closes2(run[0], run[1]);
  if (run.length > 3) return false;
  const [a, b, c] = run;
  if (!closes2(a, b) || !closes2(b, c)) return false;
  return a.sonorant ? b.obstruent && (c.seg === 't' || c.seg === 's' || (b.seg === 's' && c.stop)) : a.stop && b.seg === 's' && c.seg === 't';
}
/** Can this run of consonants stand between vowels? (some end of one syllable + some start of the next) */
function canLink(run) {
  if (run.length <= 2) return true;
  // Four or more only as in "monstrous": one consonant, then s + stop + r
  for (let k = 0; k <= (run.length > 3 ? 1 : 2); k++) if (canClose(run.slice(0, k)) && canOpen(run.slice(k))) return true;
  return false;
}
function clusterOk(run, atStart, atEnd) { return atStart ? canOpen(run) : atEnd ? canClose(run) : canLink(run); }

// ---------------------------------------------------------------------------------------------------------------
// Housekeeping after a sound law
// ---------------------------------------------------------------------------------------------------------------

/**
 * The same few habits, shared by every language and applied to every word a sound law has touched. All of them are
 * regular and all are common in real languages; most changes never need them.
 *   glides       j w with no vowel after them become the vowels i u              (k.a.w -> k.a.u)
 *   lone breaths h after a consonant falls silent; ʔ needs a vowel beside it
 *   fusing       t+s is ts, t+ʃ is tʃ, s+ʃ is ʃ; j is absorbed by palatals, w by kʷ;
 *                after a consonant ji is i and wu is u
 *   lip rounding kʷ gʷ xʷ are plain k g x unless a vowel follows
 *   voicing      in a cluster the first consonant copies the voicing of the second  (b.t -> p.t)
 *   doubles      long consonants survive only between vowels
 *   vowels       twin vowels are one long vowel; a long vowel is short before a vowel; of three vowels in a row
 *                the middle one turns into a glide (i u) or drops
 *   clusters     a faint ə slips into a cluster nobody could say                  (k.a.t.r -> k.a.t.ə.r)
 * Takes and returns a token array.
 */
function tidy(t) {
  for (let pass = 0; pass < 8; pass++) {
    const before = t.join('.');
    t = tidyConsonants(t); t = tidyVowels(t); t = tidyClusters(t);
    if (t.join('.') === before) break;
  }
  return t;
}
const F = t => FEAT.get(t) || EDGE;

function tidyConsonants(t) {
  const out = [];
  for (let i = 0; i < t.length; i++) {
    const s = t[i], f = F(s), next = i + 1 < t.length ? F(t[i + 1]) : EDGE, prev = out.length ? F(out[out.length - 1]) : EDGE;
    if (f.type !== 'C') { out.push(s); continue; }
    if (f.glide && next.type !== 'V') { out.push(s === 'j' ? 'i' : 'u'); continue; }
    if (s === 'h' && prev.type === 'C') continue;
    if (s === 'ʔ' && prev.type === 'C' && next.type !== 'V') continue;
    if (prev.type === 'C') {
      const p = prev.seg;
      if ((p === 't' && (s === 's' || s === 'ʃ')) || (p === 'd' && (s === 'z' || s === 'ʒ'))) { out[out.length - 1] = p + s; continue; }
      if ((p === 's' && s === 'ʃ') || (p === 'z' && s === 'ʒ')) { out[out.length - 1] = s; continue; }
      if ((s === 'j' && (prev.palatal || next.base === 'i')) || (s === 'w' && (prev.round || next.base === 'u'))) continue;
    }
    if (f.round && !f.glide && next.type !== 'V' && next.seg !== s) { out.push(s[0]); continue; }
    if (next.type === 'C' && f.obstruent && next.obstruent && f.voiced !== next.voiced && next.seg !== 'v' && next.seg !== 'β' && next.seg !== 'ʔ' && next.seg !== 'h') {
      const swap = (next.voiced ? VOICE : DEVOICE)[s];
      if (swap) { out.push(swap); continue; }
    }
    if (next.type === 'C' && isDouble(s, next.seg)) {
      const after = i + 2 < t.length ? F(t[i + 2]) : EDGE;
      if (prev.type !== 'V' || after.type !== 'V') continue;       // keep only the second half
    }
    out.push(s);
  }
  return out;
}
// t.t, and also t.tʃ, t.ts: a long affricate is a long closure
function isDouble(a, b) { return a === b || ((a === 't' || a === 'd') && b.length === 2 && b[0] === a && b !== 'tʷ'); }

function tidyVowels(t) {
  const out = [];
  for (let i = 0; i < t.length; i++) {
    const f = F(t[i]);
    const prev = out.length ? F(out[out.length - 1]) : EDGE;
    if (f.type === 'V' && prev.type === 'V') {
      if (f.base === prev.base) {
        out[out.length - 1] = vowel(prev, { long: true, nasal: prev.nasal || f.nasal, tone: prev.tone || f.tone, stress: prev.stress || f.stress });
        continue;
      }
      if (prev.long) out[out.length - 1] = vowel(prev, { long: false });
      const next = i + 1 < t.length ? F(t[i + 1]) : EDGE;
      if (next.type === 'V' && next.base !== f.base) {              // three in a row: the middle one gives way
        if (f.high && !f.stress) { out.push(f.round ? 'w' : 'j'); continue; }
        if (!f.stress) continue;
        if (prev.high && out.length > 1 && F(out[out.length - 2]).type === 'C' && !prev.stress) out[out.length - 1] = prev.round ? 'w' : 'j';
        else out.pop();
      }
    }
    out.push(t[i]);
  }
  return out;
}

function tidyClusters(t) {
  for (let i = 0; i < t.length;) {
    if (F(t[i]).type !== 'C') { i++; continue; }
    let j = i; const run = [];
    while (j < t.length && F(t[j]).type === 'C') run.push(F(t[j++]));
    const start = i === 0, end = j === t.length;
    if (run.length > 1 && !clusterOk(run, start, end)) {
      // Put ə where it leaves both halves sayable: as late as possible, except at the start of a word.
      const spots = run.map((_, k) => k).slice(1);
      if (!start) spots.reverse();
      const k = spots.find(k => clusterOk(run.slice(0, k), start, false) && clusterOk(run.slice(k), false, end)) || spots[0];
      return [...t.slice(0, i + k), 'ə', ...t.slice(i + k)];         // tidy() loops until nothing is left to mend
    }
    i = j;
  }
  return t;
}

// ---------------------------------------------------------------------------------------------------------------
// Sound laws
// ---------------------------------------------------------------------------------------------------------------

/**
 * Turns a per-segment function into a whole-word pass. fn(f, i, c) sees only the original word and returns
 *   undefined  keep      null  delete      "x"  replace      ["x","y"]  replace with several
 * If a stressed vowel melts into its neighbour, the neighbour takes the stress.
 */
const each = fn => c => {
  let out = null, homeless = false;
  for (let i = 0; i < c.n; i++) {
    const r = fn(c.f[i], i, c);
    if (r !== undefined && !out) out = c.t.slice(0, i);
    if (!out) continue;
    if (r === undefined) out.push(c.t[i]);
    else if (r === null) {
      if (c.f[i].stress) {
        const p = out.length ? F(out[out.length - 1]) : EDGE;
        if (p.type === 'V' && c.f[i - 1] && c.f[i - 1].type === 'V') out[out.length - 1] = vowel(p, { stress: true });
        else homeless = true;
      }
      continue;
    } else if (typeof r === 'string') out.push(r);
    else out.push(...r);
    if (homeless) {
      const l = F(out[out.length - 1]);
      if (l.type === 'V') { out[out.length - 1] = vowel(l, { stress: true }); homeless = false; }
    }
  }
  return out;
};

const at = (c, i) => c.f[i] || EDGE;
const isV = f => f.type === 'V', isC = f => f.type === 'C', isEdge = f => f === EDGE;
const between = (c, i) => isV(at(c, i - 1)) && isV(at(c, i + 1));                     // V_V
const swap = map => f => (f.type === 'C' && Object.hasOwn(map, f.seg) ? map[f.seg] : undefined);
const swapIf = (map, test) => (f, i, c) => (f.type === 'C' && Object.hasOwn(map, f.seg) && test(c, i) ? map[f.seg] : undefined);
/** Vowel quality change that keeps length, nasality, tone and stress. */
const quality = (map, test) => (f, i, c) => (f.type === 'V' && Object.hasOwn(map, f.base) && test(f, i, c) ? vowel(f, { base: map[f.base] }) : undefined);
const alone = (c, i) => !isV(at(c, i - 1)) && !isV(at(c, i + 1));                     // not part of a vowel sequence
const openSyllable = (c, i) => isC(at(c, i + 1)) && isV(at(c, i + 2));
/** A front vowel (or j) follows. */
const beforeFront = (c, i) => { const n = at(c, i + 1); return (isV(n) && n.front) || n.seg === 'j'; };
/** An i or j stands in the next syllable, after one or two consonants. */
const iAhead = (c, i) => {
  if (!isC(at(c, i + 1))) return false;
  const k = at(c, i + 1).seg === 'j' ? i + 1 : isC(at(c, i + 2)) ? (at(c, i + 2).seg === 'j' ? i + 2 : i + 3) : i + 2;
  const g = at(c, k);
  return g.seg === 'j' || (isV(g) && g.base === 'i');
};
/** A consonant lost from the end of a syllable leaves its time to the vowel: lost(c,i) says which consonants go. */
const lostWithLength = lost => each((f, i, c) => {
  if (isV(f) && lost(c, i + 1) && !f.long && !isV(at(c, i - 1))) return longer(f);
  if (lost(c, i)) return null;
});
const closing = (c, i) => isV(at(c, i - 1)) && (isEdge(at(c, i + 1)) || (isC(at(c, i + 1)) && at(c, i + 1).seg !== at(c, i).seg));  // V_C, V_#

/** Softening before i/e. The j that caused it is absorbed, and a preceding k or ŋ keeps in step (k.k.i -> t.tʃ.i). */
const softening = (map, test) => each((f, i, c) => {
  const hit = k => at(c, k).type === 'C' && Object.hasOwn(map, at(c, k).seg) && test(c, k);
  if (hit(i)) return map[f.seg];
  if (f.seg === 'j' && hit(i - 1)) return null;
  if (hit(i + 1) && f.seg === at(c, i + 1).seg) return map[f.seg].length === 2 ? map[f.seg][0] : map[f.seg];
  if (hit(i + 1) && f.seg === 'ŋ') return 'n';
});

/** After weak vowels go: which consonants would meet, and can they? `gone` marks vowels already dropped. */
function canDrop(c, i, gone) {
  let a = i - 1, b = i + 1;
  while (a >= 0 && (gone.has(a) || isC(c.f[a]))) a--;
  while (b < c.n && (gone.has(b) || isC(c.f[b]))) b++;
  let run = [];
  for (let k = a + 1; k < b; k++) if (k !== i && !gone.has(k)) run.push(c.f[k]);
  run = run.filter((f, k) => !(k && f.seg === run[k - 1].seg && (a < 0 || b >= c.n || run.length > 2)));   // doubles simplify anyway
  if (b >= c.n && run.length > 1 && run[run.length - 1].glide) return true;                        // final w j turn into u i
  if (b >= c.n && run.length === 1) return true;
  return clusterOk(run, a < 0, b >= c.n);
}

const RISE = { a: 'æ', æ: 'e', ɛ: 'e', e: 'i', ø: 'y', ɔ: 'o', o: 'u' };
const PLACE_NASAL = { labial: 'm', labiodental: 'm', dental: 'n', alveolar: 'n', postalveolar: 'n', velar: 'ŋ', uvular: 'ŋ' };

// `feeds` (optional) names laws that history often lets follow this one, step by step: t -> d -> ð -> nothing.
const RAW = [
  // --- consonants wear down -------------------------------------------------------------------------------------
  {
    id: 'voice-stops', feeds: ['soften-stops'], family: 'lenition', weight: 1,
    name: 'P, T and K turn into B, D and G between vowels',
    plain: 'Caught between two vowels, P, T and K relax into B, D and G.',
    notation: 'p t k kʷ → b d g gʷ / V_V',
    parallel: 'Latin vita, "life", became Spanish vida.',
    run: each(swapIf({ p: 'b', t: 'd', k: 'g', kʷ: 'gʷ' }, between)),
  },
  {
    id: 'soften-stops', feeds: ['lose-soft', 'w-to-v', 'th-to-t'], family: 'lenition', weight: 0.9,
    name: 'B, D and G go soft between vowels',
    plain: 'Between two vowels, B, D and G no longer close fully: B only hums, D becomes the th of this, G a gentle gargle, and GW just W.',
    notation: 'b d g gʷ → β ð ɣ w / V_V',
    parallel: 'Spanish nada, "nothing", is written with a D but said with the th of English this.',
    run: each(swapIf({ b: 'β', d: 'ð', g: 'ɣ', gʷ: 'w' }, between)),
  },
  {
    id: 'lose-soft', feeds: ['merge-vowels', 'glide-between', 'vowel-to-glide'], family: 'loss', weight: 0.65,
    name: 'Soft D and G vanish between vowels',
    plain: 'The soft D (as in this) and soft G between two vowels wear away completely. Vowels left side by side then settle: a long one shortens before the next, two alike melt into one long one, and in a row of three one becomes Y or W or drops.',
    notation: 'ð ɣ → ∅ / V_V',
    parallel: 'Latin credere, "believe", became Spanish creer.',
    run: each((f, i, c) => ((f.seg === 'ð' || f.seg === 'ɣ') && between(c, i) ? null : undefined)),
  },
  {
    id: 'voice-hiss', feeds: ['rhotacism'], family: 'lenition', weight: 0.55,
    name: 'S and F start to buzz between vowels',
    plain: 'Between two vowels, S, F, TH and SH pick up a buzz and become Z, V, the th of this, and ZH.',
    notation: 's f θ ʃ → z v ð ʒ / V_V',
    parallel: 'Latin causa, "cause", became French chose, "thing", said with a Z.',
    run: each(swapIf({ s: 'z', f: 'v', θ: 'ð', ʃ: 'ʒ' }, between)),
  },
  {
    id: 'rhotacism', family: 'lenition', weight: 0.35,
    name: 'S turns into R between vowels',
    plain: 'An S or Z between two vowels turns into R.',
    notation: 's z → r / V_V',
    parallel: 'Old Latin arbosem, "tree", became arborem.',
    run: each(swapIf({ s: 'r', z: 'r' }, between)),
  },
  {
    id: 's-to-h', feeds: ['h-loss'], family: 'lenition', weight: 0.4,
    name: 'S fades to H before a vowel',
    plain: 'An S right before a vowel, at the start of a word or after another vowel, loses its hiss and becomes a breath of H.',
    notation: 's → h / #_V, V_V',
    parallel: 'Latin has septem for "seven"; Greek, which turned S into H, has hepta.',
    run: each(swapIf({ s: 'h' }, (c, i) => isV(at(c, i + 1)) && !isC(at(c, i - 1)))),
  },
  {
    id: 'coda-s', family: 'loss', weight: 0.5,
    name: 'S melts away before a consonant',
    plain: 'An S, Z or H after a vowel and before a different consonant disappears. The vowel stretches to fill the gap, unless two vowels already stand there.',
    notation: 'V{s z h} → Vː / _C',
    parallel: 'Old French feste, "feast", became fête.',
    run: lostWithLength((c, i) => { const f = at(c, i); return (f.seg === 's' || f.seg === 'z' || f.seg === 'h') && closing(c, i) && isC(at(c, i + 1)); }),
  },
  {
    id: 'x-to-h', feeds: ['h-loss'], family: 'lenition', weight: 0.6,
    name: 'KH softens to H before a vowel',
    plain: 'The rasping KH (as in Scottish loch) softens to a plain H right before a vowel, at the start of a word or after another vowel.',
    notation: 'x xʷ → h / #_V, V_V',
    parallel: 'Caribbean Spanish says jamón, "ham", with a plain H where Madrid has a rasp.',
    run: each(swapIf({ x: 'h', xʷ: 'h' }, (c, i) => isV(at(c, i + 1)) && !isC(at(c, i - 1)))),
  },
  {
    id: 'w-to-v', family: 'lenition', weight: 0.6,
    name: 'W tightens into V',
    plain: 'W before a vowel tightens into V, unless a consonant opens the word right in front of it. The soft, humming B becomes V too.',
    notation: 'w → v / _V (not #C_V); β → v',
    parallel: 'Latin vinum, "wine", began with a W sound. Italian vino begins with a V.',
    run: each((f, i, c) => (f.seg === 'β' || (f.seg === 'w' && isV(at(c, i + 1)) && !(i === 1 && isC(at(c, 0)))) ? 'v' : undefined)),
  },
  {
    id: 'th-to-t', family: 'other', weight: 0.6,
    name: 'TH hardens to T or D',
    plain: 'The th of thing becomes T, and the th of this becomes D.',
    notation: 'θ ð → t d',
    parallel: 'English three is tre in Swedish, where TH became T.',
    run: each(swap({ θ: 't', ð: 'd' })),
  },
  {
    id: 'ch-to-sh', family: 'lenition', weight: 0.5,
    name: 'CH smooths out into SH',
    plain: 'CH loses its opening T and becomes SH; in the same way J becomes the middle sound of measure. An S right in front melts into the new SH.',
    notation: 'tʃ dʒ → ʃ ʒ',
    parallel: 'French chef once began with the CH still heard in its English twin, chief.',
    run: each((f, i, c) => {
      const map = { tʃ: 'ʃ', dʒ: 'ʒ' }, n = at(c, i + 1).seg;
      return map[f.seg] || (map[n] && isDouble(f.seg, n) ? map[n] : undefined);
    }),
  },
  {
    id: 'ts-to-s', family: 'lenition', weight: 0.5,
    name: 'TS smooths out into S',
    plain: 'TS loses its opening T and becomes S; in the same way DZ becomes Z.',
    notation: 'ts dz → s z',
    parallel: 'French cent, "hundred", began with a TS sound in the Middle Ages.',
    run: each((f, i, c) => {
      const map = { ts: 's', dz: 'z' }, n = at(c, i + 1).seg;
      return map[f.seg] || (map[n] && isDouble(f.seg, n) ? map[n] : undefined);
    }),
  },

  // --- sounds disappear -----------------------------------------------------------------------------------------
  {
    id: 'h-loss', feeds: ['merge-vowels', 'glide-between', 'vowel-to-glide'], family: 'loss', weight: 0.75,
    name: 'H falls silent',
    plain: 'Every H disappears, unless only one sound would be left. Vowels left side by side then settle: a long one shortens before the next, two alike melt into one long one, and in a row of three one becomes Y or W or drops.',
    notation: 'h → ∅',
    parallel: 'Latin habere, "have", became Italian avere.',
    run: each(f => (f.seg === 'h' ? null : undefined)),
  },
  {
    id: 'glottal-loss', family: 'loss', weight: 0.5,
    name: 'The catch in the throat vanishes',
    plain: 'The little catch in the throat, as in uh-oh, disappears. The vowel before it stretches if no other vowel follows. If one does, two alike melt into one long one, and a long first one shortens.',
    notation: 'Vʔ → Vː / _C, _#; ʔ → ∅ elsewhere',
    parallel: 'Classical Arabic raʔs, "head", is said rās in most spoken Arabic.',
    run: each((f, i, c) => {
      if (f.seg === 'ʔ') return null;
      if (isV(f) && at(c, i + 1).seg === 'ʔ' && closing(c, i + 1) && !f.long && !isV(at(c, i - 1))) return longer(f);
    }),
  },
  {
    id: 'final-devoice', family: 'other', weight: 0.7,
    name: 'Final B, D and G harden to P, T and K',
    plain: 'At the end of a word, voiced sounds such as B, D, G and Z, alone or in a cluster, lose their buzz and become P, T, K and S.',
    notation: 'b d g z v → p t k s f / _#',
    parallel: 'German Hund, "dog", ends in a T sound.',
    run: each(swapIf(DEVOICE, (c, i) => isEdge(at(c, i + 1)))),
  },
  {
    id: 'final-loss', family: 'loss', weight: 0.35,
    name: 'Final consonants fall silent',
    plain: 'A lone stop or hiss (sounds like P, D, K, S or F) after the last vowel of a word falls silent.',
    notation: '[stop, affricate, fricative] → ∅ / V_#',
    parallel: 'Latin amat, "loves", became Italian ama.',
    run: each((f, i, c) => (f.obstruent && isEdge(at(c, i + 1)) && isV(at(c, i - 1)) ? null : undefined)),
  },
  {
    id: 'final-vowel', feeds: ['final-devoice', 'nasal-vowels', 'final-loss'], family: 'loss', weight: 0.3,
    name: 'Final vowels drop',
    plain: 'A short, unstressed vowel after the last consonant of a word wears away, or fades to a faint ə where the rest would be too hard to say. Left at the end, Y and W turn into I and U, and KW into K.',
    notation: 'V → ∅ / C_# (unstressed)',
    parallel: 'Old English nama had two syllables. Its last vowel is gone: the E of name is silent.',
    run: each((f, i, c) => {
      if (!isV(f) || f.stress || f.long || !isEdge(at(c, i + 1)) || !isC(at(c, i - 1))) return undefined;
      return canDrop(c, i, NONE) ? null : 'ə';
    }),
  },
  {
    id: 'final-iu', feeds: ['final-devoice'], family: 'loss', weight: 0.4,
    name: 'Final I and U drop',
    plain: 'A short, unstressed I or U after the last consonant of a word wears away, or fades to a faint ə where the rest would be too hard to say. Left at the end, Y and W turn into I and U, and KW into K.',
    notation: 'i u → ∅ / C_# (unstressed)',
    parallel: 'Japanese desu, "is", usually sounds like des, its U barely whispered.',
    run: each((f, i, c) => {
      if (!isV(f) || (f.base !== 'i' && f.base !== 'u') || f.stress || f.long || !isEdge(at(c, i + 1)) || !isC(at(c, i - 1))) return undefined;
      return canDrop(c, i, NONE) ? null : 'ə';
    }),
  },
  {
    id: 'syncope', feeds: ['clash-to-double', 'nasal-place'], family: 'loss', weight: 0.8,
    name: 'Weak middle vowels get swallowed',
    plain: 'The short vowel right after the stressed syllable drops out if a single consonant and a vowel follow. The consonants that now meet adapt: the first buzzes only if the second does, an H is lost, and a Y or W in front becomes I or U.',
    notation: 'V → ∅ / ˈVC_CV (unstressed)',
    parallel: 'Latin calidus, "hot", became Italian caldo.',
    run: each((f, i, c) => {
      const afterStress = isC(at(c, i - 1)) && (at(c, i - 2).stress || (at(c, i - 3).stress && isDiphthong(c.f, i - 3)));
      return isV(f) && !f.stress && !f.long && afterStress && openSyllable(c, i) ? null : undefined;
    }),
  },
  {
    id: 'pretonic-loss', family: 'loss', weight: 0.4,
    name: 'Weak first vowels collapse',
    plain: 'A short first vowel, right before the stressed one, drops out when the single consonants on either side of it can start a word together. A KW in front then loses its W.',
    notation: 'V → ∅ / #C_CˈV',
    parallel: 'Latin corona became English crown, by way of French.',
    run: each((f, i, c) => (i === 1 && isV(f) && !f.stress && !f.long && isC(at(c, 0)) && isC(at(c, 2)) && at(c, 3).stress && opens2(at(c, 0), at(c, 2)) ? null : undefined)),
  },
  {
    id: 'schwa-loss', family: 'loss', weight: 0.9,
    name: 'The faint ə disappears',
    plain: 'The faint, unstressed ə (the A of sofa) drops out wherever the sounds around it can be said without it, starting from the end of the word. What is left may adapt: Y and W become I and U, KW becomes K, two alike become one.',
    notation: 'ə → ∅ (unstressed)',
    parallel: 'French samedi, "Saturday", is usually said samdi.',
    run(c) {
      const gone = new Set();
      for (let i = c.n - 1; i >= 0; i--) {
        const f = c.f[i];
        if (isV(f) && f.base === 'ə' && !f.stress && (isV(at(c, i - 1)) || isV(at(c, i + 1)) || canDrop(c, i, gone))) gone.add(i);
      }
      return gone.size ? c.t.filter((_, i) => !gone.has(i)) : null;
    },
  },
  {
    id: 'final-cluster', family: 'loss', weight: 0.5,
    name: 'Final clusters lose their last stop',
    plain: 'When a word ends in two consonants and the last is a stop such as P, T or K, that stop falls silent.',
    notation: '[stop] → ∅ / C_#',
    parallel: 'In Barcelona, Catalan molt, "much", is said mol.',
    run: each((f, i, c) => (f.stop && isEdge(at(c, i + 1)) && isC(at(c, i - 1)) ? null : undefined)),
  },
  {
    id: 'degeminate', family: 'loss', weight: 0.6,
    name: 'Double consonants become single',
    plain: 'A consonant held long, as in Italian notte, is cut to normal length.',
    notation: 'CC → C (same consonant)',
    parallel: 'Latin gutta, "drop", became Spanish gota.',
    run: each((f, i, c) => (isC(f) && isC(at(c, i + 1)) && isDouble(f.seg, at(c, i + 1).seg) ? null : undefined)),
  },
  {
    id: 'r-loss', family: 'loss', weight: 0.45,
    name: 'R fades after a vowel',
    plain: 'An R after a vowel, at the end of a word or before a different consonant, fades away. The vowel stretches in its place, unless two vowels already stand there.',
    notation: 'V{r ʁ} → Vː / _C, _#',
    parallel: 'London English says card and far with a long A and no R.',
    run: lostWithLength((c, i) => at(c, i).manner === 'rhotic' && closing(c, i)),
  },

  // --- vowels move ----------------------------------------------------------------------------------------------
  {
    id: 'blur', feeds: ['schwa-loss'], family: 'vowel', weight: 0.4,
    name: 'Weak A, E and O blur to ə',
    plain: 'Between two consonants, or after the last one of a word, short unstressed A, E, O, Ä and Ö lose their colour and become ə, the A of sofa. Vowels said through the nose keep theirs.',
    notation: 'a e o → ə / C_C, C_# (unstressed)',
    parallel: 'In English banana, only the middle A keeps its full sound.',
    run: each((f, i, c) => (isV(f) && f.plain && !f.stress && !f.high && f.base !== 'ə' && isC(at(c, i - 1)) && !isV(at(c, i + 1)) ? 'ə' : undefined)),
  },
  {
    id: 'length-loss', family: 'vowel', weight: 0.4,
    name: 'Long vowels shorten',
    plain: 'Every long vowel is cut to normal length, so long and short vowels sound alike.',
    notation: 'Vː → V',
    parallel: 'Latin told long vowels from short ones. Spanish no longer does.',
    run: each(f => (f.long ? vowel(f, { long: false }) : undefined)),
  },
  {
    id: 'vowel-shift', feeds: ['smooth'], family: 'chain', weight: 0.35,
    name: 'Long vowels climb one step',
    plain: 'Every long vowel is said with the mouth a little more closed: A moves to Ä, Ä to E, E to I and O to U. I, Ü and U have nowhere left to go. Unless another vowel stands beside them they break in two: I and Ü into AI, U into AU.',
    notation: 'aː æː eː iː yː → æː eː iː ai ai; oː øː uː → uː yː au',
    parallel: 'Old English mona, said with a long O, became moon, and hus became house.',
    run: each((f, i, c) => {
      if (!isV(f) || !f.long) return undefined;
      if (f.high) return alone(c, i) && f.base !== 'ɨ' ? [vowel(f, { base: 'a', long: false }), f.base === 'u' ? 'u' : 'i'] : undefined;
      return RISE[f.base] && vowel(f, { base: RISE[f.base] });
    }),
  },
  {
    id: 'break-high', feeds: ['smooth'], family: 'vowel', weight: 0.35,
    name: 'Long I and U break in two',
    plain: 'Long I splits into AI, as in wine, and long U into AU, as in house, unless another vowel stands right beside them.',
    notation: 'iː uː → ai au (not beside a vowel)',
    parallel: 'Old English win and hus, both with long vowels, became wine and house.',
    run: each((f, i, c) => (isV(f) && f.long && (f.base === 'i' || f.base === 'u') && alone(c, i) ? [vowel(f, { base: 'a', long: false }), f.base] : undefined)),
  },
  {
    id: 'a-to-o', family: 'vowel', weight: 0.35,
    name: 'Long A rounds into O',
    plain: 'Long A is said with rounded lips and becomes long O.',
    notation: 'aː → oː',
    parallel: 'Arabic salam, "peace", is shalom in Hebrew, where long A became O.',
    run: each(quality({ a: 'o' }, f => f.long)),
  },
  {
    id: 'smooth', family: 'vowel', weight: 0.6,
    name: 'AI and AU melt into E and O',
    plain: 'The gliding vowels AI and EI settle into one long E, and AU and OU into one long O.',
    notation: 'ai æi ei → eː; au ou → oː',
    parallel: 'Latin aurum, "gold", became Italian oro.',
    run: each((f, i, c) => {
      const glide = k => isDiphthong(c.f, k) && ((c.f[k + 1].base === 'i' && 'aæɛe'.includes(c.f[k].base)) || (c.f[k + 1].base === 'u' && 'aɔo'.includes(c.f[k].base)));
      if (isV(f) && glide(i)) return vowel(f, { base: c.f[i + 1].base === 'i' ? 'e' : 'o', long: true, nasal: f.nasal || c.f[i + 1].nasal });
      if (isV(f) && i > 0 && glide(i - 1)) return null;
    }),
  },
  {
    id: 'u-to-y', feeds: ['unround'], family: 'vowel', weight: 0.16,
    name: 'U slides forward to Ü',
    plain: 'U moves to the front of the mouth and becomes Ü: the lips say OO while the tongue says EE. Right after another vowel, as in AU, it stays as it was.',
    notation: 'u → y (not after a vowel)',
    parallel: 'Latin luna, "moon", became French lune.',
    run: each(quality({ u: 'y' }, (f, i, c) => !isV(at(c, i - 1)))),
  },
  {
    id: 'unround', family: 'vowel', weight: 0.5,
    name: 'Ü and Ö lose their rounding',
    plain: 'The lips stop rounding: Ü becomes I and Ö becomes E. A new I may melt into an I or Y right beside it.',
    notation: 'y ø → i e',
    parallel: 'Ancient Greek kyrios, "lord", had an Ü sound. Modern Greek says kirios.',
    run: each(quality({ y: 'i', ø: 'e' }, () => true)),
  },
  {
    id: 'umlaut', feeds: ['final-iu', 'unround'], family: 'vowel', weight: 0.55,
    name: 'Vowels lean forward before I',
    plain: 'When the next syllable has an I or Y sound, A, O and U shift towards it and become Ä, Ö and Ü. Vowels that stand side by side, as in AU, stay as they were.',
    notation: 'a o u → æ ø y / _C(C){i j} (not beside a vowel)',
    parallel: 'German Fuß, "foot", has the plural Füße because the old ending once had an I.',
    run: each(quality({ a: 'æ', o: 'ø', u: 'y' }, (f, i, c) => !isV(at(c, i - 1)) && iAhead(c, i))),
  },
  {
    id: 'raise-before-i', family: 'vowel', weight: 0.3,
    name: 'E and O rise before I',
    plain: 'When the next syllable has an I or Y sound, E closes to I and O closes to U. Vowels that stand side by side stay as they were.',
    notation: 'e o → i u / _C(C){i j} (not beside a vowel)',
    parallel: 'German helfen, "to help", has hilft, "helps", because the old ending once had an I.',
    run: each(quality({ e: 'i', o: 'u' }, (f, i, c) => !isV(at(c, i - 1)) && iAhead(c, i))),
  },
  {
    id: 'open-short', family: 'vowel', weight: 0.3,
    name: 'Short I and U open to E and O',
    plain: 'A short, stressed I relaxes into E, and a short, stressed U into O.',
    notation: 'i u → e o (short, stressed)',
    parallel: 'Latin bucca, "cheek", became Italian bocca, "mouth".',
    run: each(quality({ i: 'e', u: 'o' }, f => f.stress && !f.long)),
  },
  {
    id: 'break-mid', family: 'vowel', weight: 0.4,
    name: 'Stressed E and O grow a glide',
    plain: 'A short, stressed E or O before one consonant and another vowel grows a glide: E becomes YE, O becomes WO. Not after a vowel, a Y or W, or two consonants, and no YE after sounds like CH or SH. After KW the glide takes the place of the W.',
    notation: 'e o → je wo / _CV (stressed)',
    parallel: 'Latin bonus, "good", became Italian buono.',
    run: each((f, i, c) => {
      if (!isV(f) || !f.stress || f.long || !openSyllable(c, i) || isV(at(c, i - 1)) || (isC(at(c, i - 1)) && isC(at(c, i - 2)))) return undefined;
      const p = at(c, i - 1);
      if (p.glide) return undefined;
      return f.base === 'e' || f.base === 'ɛ' ? ['j', c.t[i]] : f.base === 'o' || f.base === 'ɔ' ? ['w', c.t[i]] : undefined;
    }),
  },
  {
    id: 'merge-vowels', family: 'vowel', weight: 0.9,
    name: 'Meeting vowels merge',
    plain: 'When two vowels meet and neither is a close one like I or U, the more open one swallows the other and grows long.',
    notation: 'V₁V₂ → Vː (neither one i, u, y)',
    parallel: 'Greek timaete, "you honour", became timate, with one long A.',
    run: each((f, i, c) => {
      const pair = k => k >= 0 && isV(at(c, k)) && isV(at(c, k + 1)) && !at(c, k).high && !at(c, k + 1).high && !(k > 0 && isV(at(c, k - 1)));
      if (pair(i)) { const g = c.f[i + 1], w = g.height < f.height ? g : f; return vowel(w, { long: true, stress: f.stress || g.stress, nasal: f.nasal || g.nasal, tone: f.tone || g.tone }); }
      if (pair(i - 1)) return null;
    }),
  },
  {
    id: 'l-to-u', feeds: ['smooth'], family: 'vowel', weight: 0.4,
    name: 'L opens into U',
    plain: 'An L after a vowel, at the end of a word or before a different consonant, opens up into U. After a U the two become one long U; otherwise a long vowel in front shortens, and the I of AI turns into Y.',
    notation: 'l → u / V_C, V_#',
    parallel: 'Latin alter, "other", became French autre.',
    run: each((f, i, c) => (f.seg === 'l' && closing(c, i) ? 'u' : undefined)),
  },

  // --- softening before i and e ---------------------------------------------------------------------------------
  {
    id: 'k-to-ch', feeds: ['ch-to-sh'], family: 'palatal', weight: 0.9,
    name: 'K softens to CH before I and E',
    plain: 'Before Y, or a vowel made at the front of the mouth such as I or E, K becomes CH and G becomes J. The Y melts into the new sound, and an NG in front becomes N.',
    notation: 'k g → tʃ dʒ / _[front vowel, j]',
    parallel: 'Latin centum, "hundred", began with a K. Italian cento begins with CH.',
    run: softening({ k: 'tʃ', g: 'dʒ' }, beforeFront),
  },
  {
    id: 'k-to-ts', feeds: ['ts-to-s'], family: 'palatal', weight: 0.35,
    name: 'K sharpens to TS before I and E',
    plain: 'Before Y, or a vowel made at the front of the mouth such as I or E, K becomes TS and G becomes DZ. The Y melts into the new sound, and an NG in front becomes N.',
    notation: 'k g → ts dz / _[front vowel, j]',
    parallel: 'Czech for "hand" is ruka, but "in the hand" is v ruce, said with a TS.',
    run: softening({ k: 'ts', g: 'dz' }, beforeFront),
  },
  {
    id: 't-to-ch', feeds: ['ch-to-sh'], family: 'palatal', weight: 0.6,
    name: 'T, D and S soften before I',
    plain: 'Before I or a Y sound, T becomes CH, D becomes J and S becomes SH. The Y melts into the new sound.',
    notation: 't d s → tʃ dʒ ʃ / _{i j}',
    parallel: 'In Rio de Janeiro, tia, "aunt", is said with a CH.',
    run: softening({ t: 'tʃ', d: 'dʒ', s: 'ʃ' }, (c, i) => at(c, i + 1).base === 'i' || at(c, i + 1).seg === 'j'),
  },
  {
    id: 'n-to-ny', family: 'palatal', weight: 0.3,
    name: 'N and L soften before I',
    plain: 'Before I or a Y sound, N becomes NY, as in canyon, and L becomes LY, as in million. A Y that was already there melts in, so the spelling may look the same.',
    notation: 'n l → ɲ ʎ / _{i j}',
    parallel: 'Latin vinea, "vineyard", became Spanish viña.',
    run: softening({ n: 'ɲ', l: 'ʎ' }, (c, i) => at(c, i + 1).base === 'i' || at(c, i + 1).seg === 'j'),
  },

  // --- whole series move ----------------------------------------------------------------------------------------
  {
    id: 'grimm-open', feeds: ['grimm-harden', 'voice-hiss', 'x-to-h', 'th-to-t'], family: 'chain', weight: 0.28,
    name: 'P, T and K open into F, TH and KH',
    plain: 'P, T and K stop closing fully and become F, TH and KH everywhere, except when doubled or next to a hiss or another stop.',
    notation: 'p t k kʷ → f θ x xʷ (not next to an obstruent)',
    parallel: 'Latin piscis and tres match English fish and three.',
    run: each((f, i, c) => {
      const map = { p: 'f', t: 'θ', k: 'x', kʷ: 'xʷ' };
      return map[f.seg] && !at(c, i - 1).obstruent && !at(c, i + 1).obstruent ? map[f.seg] : undefined;
    }),
  },
  {
    id: 'grimm-harden', family: 'chain', weight: 0.35,
    name: 'B, D and G harden to P, T and K',
    plain: 'B, D and G lose their voice everywhere and become P, T and K. A buzzing sound right in front, such as Z, loses its voice with them.',
    notation: 'b d g gʷ → p t k kʷ',
    parallel: 'Latin duo and decem match English two and ten.',
    run: each(swap({ b: 'p', d: 't', g: 'k', gʷ: 'kʷ' })),
  },
  {
    id: 't-to-ts', feeds: ['ts-to-s'], family: 'chain', weight: 0.35,
    name: 'T sharpens to TS at the start',
    plain: 'A T that opens a word, right before a vowel, gains a hiss and becomes TS.',
    notation: 't → ts / #_V',
    parallel: 'English ten and tongue are zehn and Zunge in German, both said with a TS.',
    run: each((f, i, c) => (i === 0 && f.seg === 't' && isV(at(c, 1)) ? 'ts' : undefined)),
  },
  {
    id: 'kw-to-p', family: 'chain', weight: 0.4,
    name: 'KW closes to P',
    plain: 'The rounded lips of KW close completely and it becomes P. GW becomes B in the same way.',
    notation: 'kʷ gʷ → p b',
    parallel: 'Latin aqua, "water", became Romanian apă.',
    run: each(swap({ kʷ: 'p', gʷ: 'b' })),
  },
  {
    id: 'kw-to-k', feeds: ['k-to-ch'], family: 'chain', weight: 0.4,
    name: 'KW loses its W',
    plain: 'The lips stop rounding: KW becomes K, GW becomes G and KHW becomes KH.',
    notation: 'kʷ gʷ xʷ → k g x',
    parallel: 'Latin quattuor, "four", is quatre in French, said with a plain K.',
    run: each(swap({ kʷ: 'k', gʷ: 'g', xʷ: 'x' })),
  },
  {
    id: 'q-to-k', family: 'chain', weight: 0.4,
    name: 'Deep Q moves up to K',
    plain: 'Q, a K made far back in the throat, moves forward and becomes an ordinary K.',
    notation: 'q → k',
    parallel: 'Modern Hebrew says the old letter qof as a plain K.',
    run: each(swap({ q: 'k' })),
  },
  {
    id: 'q-to-catch', feeds: ['glottal-loss'], family: 'chain', weight: 0.4,
    name: 'Deep Q shrinks to a catch in the throat',
    plain: 'Q, a K made far back in the throat, slips even further back and becomes the catch heard in uh-oh, unless it touches another consonant.',
    notation: 'q → ʔ (not next to a consonant)',
    parallel: 'Classical Arabic qalb, "heart", is said ʔalb in Cairo.',
    run: each(swapIf({ q: 'ʔ' }, (c, i) => !isC(at(c, i - 1)) && !isC(at(c, i + 1)))),
  },
  {
    id: 'lh-to-l', family: 'other', weight: 0.4,
    name: 'Breathy LH becomes plain L',
    plain: 'LH, an L made of nothing but breath (as in Welsh Llanelli), gains a voice and becomes L.',
    notation: 'ɬ → l',
    parallel: 'Old English hlud, "loud", probably began with a breathy L. Today its L is a plain one.',
    run: each(swap({ ɬ: 'l' })),
  },
  {
    id: 'rh-to-h', feeds: ['h-loss'], family: 'lenition', weight: 0.4,
    name: 'Throaty RH thins out to H',
    plain: 'RH, the R at the back of the throat, thins out to H right before a vowel, at the start of a word or after another vowel.',
    notation: 'ʁ → h / #_V, V_V',
    parallel: 'Many Brazilians say the R of Rio as an H.',
    run: each(swapIf({ ʁ: 'h' }, (c, i) => isV(at(c, i + 1)) && !isC(at(c, i - 1)))),
  },

  // --- nasals ---------------------------------------------------------------------------------------------------
  {
    id: 'nasal-vowels', family: 'nasal', weight: 0.5,
    name: 'N sinks into the vowel before it',
    plain: 'An M, N, NY or NG after a vowel, at the end of a word or before a consonant other than M, N, W or Y, vanishes. The vowel is now said through the nose.',
    notation: 'VN → Ṽ / _C, _#',
    parallel: 'French bon, "good", ends in a nasal vowel: the N itself is gone.',
    run: each((f, i, c) => {
      const sinks = k => { const n = at(c, k), x = at(c, k + 1); return isC(n) && n.nasal && isV(at(c, k - 1)) && (isEdge(x) || (isC(x) && !x.nasal && !x.glide)); };
      if (isV(f) && sinks(i + 1)) return vowel(f, { nasal: true });
      if (sinks(i)) return null;
    }),
  },
  {
    id: 'nasal-place', family: 'nasal', weight: 0.4,
    name: 'N copies its neighbour',
    plain: 'M, N and NG move to where the next hard or hissing sound is made: M before P, B, F and V, N before T, D and S, NG before K, G and KH. Before K and KH the NG is still written N, as in sink.',
    notation: 'N → m n ŋ / _[labial, alveolar, velar]',
    parallel: 'Latin in- "not" turns into im- in impossibilis.',
    run: each((f, i, c) => {
      const x = at(c, i + 1);
      if (!isC(f) || !f.nasal || !x.obstruent || !PLACE_NASAL[x.place]) return undefined;
      return PLACE_NASAL[x.place] === f.seg ? undefined : PLACE_NASAL[x.place];
    }),
  },
  {
    id: 'nd-to-n', family: 'nasal', weight: 0.55,
    name: 'B, D and G dissolve after M and N',
    plain: 'A B, D, G or GW right after M, N or NG disappears.',
    notation: 'b d g gʷ → ∅ / N_',
    parallel: 'Latin palumba, "wood pigeon", became Spanish paloma, "dove".',
    run: each((f, i, c) => (f.stop && f.voiced && at(c, i - 1).nasal && isC(at(c, i - 1)) ? null : undefined)),
  },
  {
    id: 'nt-to-tt', feeds: ['degeminate'], family: 'nasal', weight: 0.5,
    name: 'N hardens into the next consonant',
    plain: 'Between vowels, an M, N or NG right before P, T, K or Q turns into a copy of it: MP becomes PP, NT becomes TT, NK becomes KK.',
    notation: 'mp nt ŋk ŋq → pp tt kk qq / V_V',
    parallel: 'English drink is drekka in Icelandic.',
    run: each((f, i, c) => {
      const x = at(c, i + 1);
      return isC(f) && f.nasal && isV(at(c, i - 1)) && x.stop && !x.voiced && x.seg !== 'ʔ' && isV(at(c, i + 2)) ? x.seg[0] : undefined;
    }),
  },

  // --- sounds added or moved ------------------------------------------------------------------------------------
  {
    id: 'e-before-s', family: 'add', weight: 0.5,
    name: 'E steps in before S and a consonant',
    plain: 'Words that begin with S plus another consonant gain an E in front.',
    notation: '∅ → e / #_sC',
    parallel: 'Latin schola, "school", became Spanish escuela.',
    run: each((f, i, c) => (i === 0 && f.seg === 's' && isC(at(c, 1)) ? ['e', 's'] : undefined)),
  },
  {
    id: 'echo-vowel', family: 'add', weight: 0.4,
    name: 'An echo vowel splits L and R clusters',
    plain: 'After a single short vowel, when L or R meets a consonant made with the lips or the back of the tongue (other than W), the vowel repeats itself in between.',
    notation: '∅ → Vᵢ / Vᵢ{l r}_[labial, velar, uvular]',
    parallel: 'Scottish Gaelic Alba, "Scotland", is said with an extra vowel after the L.',
    run: each((f, i, c) => {
      const v = at(c, i - 1), x = at(c, i + 1);
      if ((f.seg !== 'l' && f.seg !== 'r') || !isV(v) || v.long || isV(at(c, i - 2)) || !isC(x) || x.glide) return undefined;
      return ['labial', 'labiodental', 'velar', 'uvular'].includes(x.place) ? [f.seg, v.base] : undefined;
    }),
  },
  {
    id: 'glide-between', family: 'add', weight: 0.6,
    name: 'A glide slips between two vowels',
    plain: 'Where two vowels meet without blending, a Y slips in beside I, E, Ä, Ö or Ü, and a W beside U or O. The first vowel decides; if it is A or ə, the second does.',
    notation: '∅ → j w / V_V',
    parallel: 'Malay dua, "two", is often said with a faint W between its two vowels.',
    run: each((f, i, c) => {
      const g = at(c, i + 1);
      if (!isV(f) || !isV(g) || isDiphthong(c.f, i) || (i > 0 && isDiphthong(c.f, i - 1))) return undefined;
      const colour = x => (x.front ? 'j' : x.back === 2 ? 'w' : null);
      const gl = colour(f) || colour(g);
      return gl ? [vowel(f, { long: f.long }), gl] : undefined;
    }),
  },
  {
    id: 'vowel-to-glide', family: 'other', weight: 0.9,
    name: 'I and U shrink to Y and W before a vowel',
    plain: 'Before another vowel that it does not blend with, a short unstressed I or E squeezes into a Y sound, and U or O into W, if a single consonant that can carry it stands in front.',
    notation: 'i e → j, u o → w / C_V (unstressed)',
    parallel: 'Latin filia, "daughter", slid from fi-li-a to filya on its way to Italian figlia.',
    run: each((f, i, c) => {
      const p = at(c, i - 1);
      if (!isV(f) || f.stress || f.long || !isV(at(c, i + 1)) || !isC(p) || isC(at(c, i - 2)) || p.glide || isDiphthong(c.f, i)) return undefined;
      const g = f.base === 'i' || f.base === 'e' ? 'j' : f.base === 'u' || f.base === 'o' ? 'w' : undefined;
      return g && (i > 1 || opens2(p, SEG[g]) || p.palatal || p.round) ? g : undefined;
    }),
  },
  {
    id: 'metathesis', family: 'other', weight: 0.35,
    name: 'L and R jump ahead of the vowel',
    plain: 'When a vowel is followed by L or R and another consonant, the L or R hops in front of the vowel, if the sounds before it allow that. A KW in front then loses its W.',
    notation: 'V{l r} → {l r}V / _C',
    parallel: 'Early Slavic gord, "town", became Serbian grad, as in Belgrade.',
    run(c) {
      const t = c.t.slice(); let hit = false;
      for (let i = 0; i + 2 < c.n; i++) {
        const v = c.f[i], l = c.f[i + 1], x = c.f[i + 2], p = at(c, i - 1);
        if (!isV(v) || (l.seg !== 'l' && l.seg !== 'r') || !isC(x) || x.seg === l.seg || isV(p) || isC(at(c, i - 2))) continue;
        if (isC(p) && !(p.obstruent && opens2(p, l))) continue;
        t[i] = c.t[i + 1]; t[i + 1] = c.t[i]; hit = true;
      }
      return hit ? t : null;
    },
  },
  {
    id: 'clash-to-double', feeds: ['degeminate'], family: 'other', weight: 0.9,
    name: 'Clashing consonants merge into a double',
    plain: 'When a stop (P, T, K, Q, B, D or G) meets a different stop or hiss between vowels, the first copies the second: KT becomes TT.',
    notation: 'C₁C₂ → C₂C₂ / V_V (C₁ a stop, C₂ a stop or fricative)',
    parallel: 'Latin octo, "eight", became Italian otto.',
    run: each((f, i, c) => {
      const x = at(c, i + 1);
      if (!f.stop || f.seg === 'ʔ' || !x.obstruent || x.seg === 'ʔ' || x.seg === 'h' || isDouble(f.seg, x.seg) || !isV(at(c, i - 1)) || !isV(at(c, i + 2))) return undefined;
      return x.affricate || x.round ? x.seg[0] : x.seg;
    }),
  },
  {
    id: 'stress-first', feeds: ['syncope', 'blur'], family: 'other', weight: 0.22,
    name: 'The beat moves to the first syllable',
    plain: 'Every word is now stressed on its first syllable. That vowel stretches if a single consonant and another vowel follow, unless it is the faint ə. Everyday spelling shows the stretching but not the beat.',
    notation: 'V → ˈVː / #(C)_CV; V → ˈV / #(C)_',
    parallel: 'English banana has its beat in the middle. Icelandic banani has it at the start, on a long A.',
    run(c) {
      const k = c.f.findIndex(isV), f = c.f[k];
      const stretch = !f.long && f.base !== 'ə' && openSyllable(c, k);
      if (f.stress && !stretch) return null;
      return c.t.map((x, i) => (i === k ? vowel(f, { stress: true, long: f.long || stretch }) : c.f[i].stress ? vowel(c.f[i], { stress: false }) : x));
    },
  },
  {
    id: 'tone-birth', family: 'tone', weight: 0.25,
    name: 'Voicing turns into tone',
    plain: 'Words that began with B, D, G or another buzzing sound now begin with P, T, K or its like, and their stressed vowel is sung low. Words that already began with a sound like P, T, K, S or H take a high tone.',
    notation: '#[voiced]…ˈV → #[voiceless]…ˈV˩; #[voiceless]…ˈV → ˈV˥',
    parallel: 'In Laos, the word for "stone" is glaang in eastern Khmu. Northern Khmu says klaang, with a low tone.',
    run(c) {
      const a = c.f[0], k = c.f.findIndex(f => f.stress);
      if (a.type !== 'C' || !a.obstruent || c.f[k].tone || (a.voiced && !DEVOICE[a.seg])) return null;
      const t = c.t.slice();
      if (a.voiced) t[0] = DEVOICE[a.seg];
      t[k] = vowel(c.f[k], { tone: a.voiced ? LOW : HIGH });
      return t;
    },
  },
];
const NONE = new Set();

export const RULES = RAW.map(({ run, ...r }) => ({ ...r, apply: word => applyRule(r.id, word) }));
export const RULE = Object.fromEntries(RULES.map(r => [r.id, r]));

const RUN = Object.fromEntries(RAW.map(r => [r.id, r.run]));
const DONE = Object.fromEntries(RAW.map(r => [r.id, new Cache()]));

/** Apply one sound law to one word. Returns the same string if nothing changes. */
export function applyRule(ruleId, word) {
  const memo = DONE[ruleId];
  if (!memo) return word;
  let out = memo.get(word);
  if (out === undefined) {
    out = word;
    const c = read(word), t = c && RUN[ruleId](c);
    if (t) {
      const w = tidy(t).join('.');
      if (w !== word && read(w)) out = w;
    }
    memo.set(word, out);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Looking at a whole lexicon
// ---------------------------------------------------------------------------------------------------------------

/** The set of segments in use (without stress marks). */
export function inventory(words) {
  const set = new Set();
  for (const w of words) { const c = read(w); if (c) for (const f of c.f) set.add(f.seg); }
  return set;
}

/** Share of the words that this law would change. */
export function ruleImpact(ruleId, words) {
  if (!words.length) return 0;
  let n = 0;
  for (const w of words) if (applyRule(ruleId, w) !== w) n++;
  return n / words.length;
}

const SHAPE = new Cache();
/** What one word contributes to the health of a lexicon. */
function shapeOf(word) {
  let s = SHAPE.get(word);
  if (s) return s;
  s = { n: 0, v: 0, hiatus: 0, schwa: 0, brick: 0, marks: 0, long: 0, tone: 0, hard: 0, soft: 0, bases: [], cons: [] };
  const c = read(word);
  if (c) {
    s.n = c.n;
    let run = 0;
    c.f.forEach((f, i) => {
      if (f.type === 'V') {
        run = 0; s.v++; s.bases.push(f.base);
        if (f.base === 'ə') s.schwa++;
        if (f.long) s.long++;
        if (f.tone) s.tone++;
        if (f.long + f.nasal + !!f.tone > 1) s.marks++;
        if (isV(at(c, i + 1)) && !isDiphthong(c.f, i)) s.hiatus++;
      } else {
        s.cons.push(f.seg);
        if (++run === 3) s.brick++;
        if (i === 0 && f.stop) { if (f.voiced) s.soft++; else s.hard++; }
      }
    });
  }
  SHAPE.set(word, s);
  return s;
}
let lastKey = '', lastHealth = null;                                   // callers usually try many laws on one lexicon
function healthOf(words, remember) {
  if (remember) {
    const key = words.join(' ');
    if (key !== lastKey) { lastHealth = healthOf(words); lastKey = key; }
    return lastHealth;
  }
  const h = { count: words.length, distinct: new Set(words).size, len: 0, v: 0, hiatus: 0, schwa: 0, schwaPile: 0, brick: 0, marks: 0, long: 0, tone: 0, hard: 0, soft: 0, topV: 0, topC: 0, tiny: 0 };
  const vs = {}, cs = {};
  let nc = 0;
  for (const w of words) {
    const s = shapeOf(w);
    h.len += s.n; h.v += s.v; h.hiatus += s.hiatus > 0; h.schwa += s.schwa; h.schwaPile += s.schwa > 1; h.brick += s.brick > 0;
    h.marks += s.marks > 0; h.long += s.long; h.tone += s.tone; h.hard += s.hard; h.soft += s.soft; h.tiny += s.n < 3;
    for (const b of s.bases) vs[b] = (vs[b] || 0) + 1;
    for (const x of s.cons) { cs[x] = (cs[x] || 0) + 1; nc++; }
  }
  h.topV = Math.max(0, ...Object.values(vs)) / (h.v || 1);
  h.topC = Math.max(0, ...Object.values(cs)) / (nc || 1);
  for (const k of ['len', 'hiatus', 'schwaPile', 'brick', 'marks', 'tone', 'hard', 'soft', 'tiny']) h[k] /= h.count || 1;
  h.schwa /= h.v || 1; h.long /= h.v || 1;
  return h;
}

/** Extra conditions on the state of the language, for laws that only make sense at certain moments. */
const WHEN = {
  // B D G harden once P T K have moved out of the way (this is how a chain shift works)
  'grimm-harden': h => h.soft > h.hard,
  'tone-birth': h => h.tone === 0 && h.soft > 0.05,
  'length-loss': h => h.long > 0.1,
};

const LIMITS = {          // [worst acceptable share of words, after the change]
  hiatus: 0.22, schwaPile: 0.1, brick: 0.12, marks: 0.1, tiny: 0.2,
};

/**
 * Would this law make sense for this lexicon now? It needs enough to act on, and it must leave the language usable:
 * words still tell each other apart, are not worn to stumps, and do not turn into vowel soup or consonant bricks.
 */
export function isPlausible(ruleId, words) {
  if (!DONE[ruleId] || !words.length) return false;
  let hits = 0;
  const after = words.map(w => { const x = applyRule(ruleId, w); if (x !== w) hits++; return x; });
  if (hits < Math.max(1, 0.06 * words.length)) return false;
  const h0 = healthOf(words, true);
  if (WHEN[ruleId] && !WHEN[ruleId](h0)) return false;
  const h1 = healthOf(after);
  const merged = (h0.distinct - h1.distinct) / h0.distinct;
  if (merged > 0.06 || (merged > 0 && h1.distinct < 0.9 * h1.count)) return false;
  if (h1.len < 3.2 && h1.len < h0.len) return false;
  if (h1.len > 6.8 && h1.len > h0.len) return false;
  for (const k in LIMITS) if (h1[k] > LIMITS[k] && h1[k] > h0[k]) return false;
  if (h1.schwa > 0.34 && h1.schwa > h0.schwa) return false;
  if (h1.topV > 0.5 && h1.topV > h0.topV) return false;
  if (h1.topC > 0.24 && h1.topC > h0.topC) return false;
  for (let i = 0; i < words.length; i++) if (after[i] !== words[i] && isRude(after[i])) return false;
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// How alike are two words?
// ---------------------------------------------------------------------------------------------------------------

const PLACE = { labial: 0, labiodental: 0.3, dental: 1, alveolar: 1.1, postalveolar: 1.6, palatal: 2.1, velar: 3, uvular: 3.5, glottal: 4.2 };
// How far apart two ways of making a sound are
const MANNER = { stop: 0, affricate: 0.5, fricative: 1, glide: 1.9, rhotic: 1.9, lateral: 2, nasal: 2.6 };
// Pairs that history joins although the features look far apart (kʷ and p, s and h …)
const KIN = { 'kʷ p': 0.35, 'gʷ b': 0.35, 's h': 0.35, 'x h': 0.2, 'f h': 0.35, 'q ʔ': 0.3, 'w v': 0.18, 'w β': 0.18, 'gʷ w': 0.25, 'z r': 0.3, 's r': 0.4, 'k tʃ': 0.28, 'g dʒ': 0.28, 'k ts': 0.32, 'g dz': 0.32, 'tʃ x': 0.4, 'ɬ l': 0.15, 'r ʁ': 0.15, 'ʁ h': 0.35, 'j i': 0.2, 'w u': 0.2, 'l u': 0.45, 'h ʔ': 0.25, 'n ŋ': 0.15, 'n m': 0.2, 'n ɲ': 0.12, 'l ʎ': 0.12, 'θ t': 0.2, 'ð d': 0.18, 'ð z': 0.2 };
const kin = new Map();
for (const [k, v] of Object.entries(KIN)) { const [a, b] = k.split(' '); kin.set(a + ' ' + b, v); kin.set(b + ' ' + a, v); }

function segmentCost(a, b) {
  if (a.seg === b.seg) return 0;
  const known = kin.get((a.base || a.seg) + ' ' + (b.base || b.seg));
  if (known !== undefined) return known;
  if (a.type !== b.type) return 1.6;                                  // dearer than dropping one and adding the other
  if (a.type === 'V') {
    const q = 0.17 * Math.abs(a.height - b.height) + 0.14 * Math.abs(a.back - b.back) + 0.08 * (a.round !== b.round);
    return Math.min(0.75, q) + 0.1 * (a.long !== b.long) + 0.12 * (a.nasal !== b.nasal) + 0.08 * (a.tone !== b.tone);
  }
  const p = Math.min(1, Math.abs(PLACE[a.place] - PLACE[b.place]) / 2);
  const m = Math.min(1, Math.abs(MANNER[a.manner] - MANNER[b.manner]) / 2);
  return Math.min(1, 0.55 * p + 0.5 * m + 0.12 * (a.voiced !== b.voiced) + 0.1 * (a.round !== b.round) + 0.1 * (a.lateral !== b.lateral));
}
function dropCost(f, prev, next) {
  if (f.type === 'V') return f.base === 'ə' ? 0.3 : isV(prev) ? 0.4 : 0.55;
  if (f.nasal && !isV(next)) return 0.35;                             // easily swallowed by the vowel before it
  if (f.seg === prev.seg) return 0.2;                                 // half of a double consonant
  return f.seg === 'h' || f.seg === 'ʔ' ? 0.4 : f.glide ? 0.5 : 0.65;
}

const IDS = new Map(), BY_ID = [];
for (const f of FEAT.values()) if (!f.stress) { IDS.set(f.seg, BY_ID.length); BY_ID.push(f); }
const N_SEG = BY_ID.length;
const COST = new Float32Array(N_SEG * N_SEG);
for (let i = 0; i < N_SEG; i++) for (let j = 0; j < N_SEG; j++) COST[i * N_SEG + j] = segmentCost(BY_ID[i], BY_ID[j]);

const CODED = new Cache();
function encode(word) {
  let e = CODED.get(word);
  if (!e) {
    const f = word.split('.').map(x => FEAT.get(x) || EDGE).filter(x => x !== EDGE);
    e = { n: f.length, ids: Uint8Array.from(f, x => IDS.get(x.seg)), drop: Float32Array.from(f, (x, i) => dropCost(x, f[i - 1] || EDGE, f[i + 1] || EDGE)), total: 0 };
    for (const d of e.drop) e.total += d;
    CODED.set(word, e);
  }
  return e;
}

const SCALE = 0.85;
const ROW = new Float64Array(64);
/** 0 = the same word, around 0.1-0.25 after a change or two, mostly above 0.6 for words with nothing in common. */
export function distance(a, b) {
  if (a === b) return 0;
  const A = encode(a), B = encode(b), n = A.n, m = Math.min(B.n, 63);
  if (!n || !m) return 1;
  ROW[0] = 0;
  for (let j = 1; j <= m; j++) ROW[j] = ROW[j - 1] + B.drop[j - 1];
  for (let i = 1; i <= n; i++) {
    const base = A.ids[i - 1] * N_SEG, da = A.drop[i - 1];
    let diag = ROW[0];
    ROW[0] += da;
    for (let j = 1; j <= m; j++) {
      const up = ROW[j];
      let best = diag + COST[base + B.ids[j - 1]];
      if (up + da < best) best = up + da;
      const left = ROW[j - 1] + B.drop[j - 1];
      if (left < best) best = left;
      ROW[j] = best; diag = up;
    }
  }
  return scaled(ROW[m], A, B);
}
function scaled(cost, A, B) { return Math.min(1, SCALE * cost / Math.max(1.5, (A.total + B.total) / 2)); }

/** Line two words up sound by sound: [[segA|null, segB|null, changed]]. Segments come without stress marks. */
export function align(a, b) {
  const A = encode(a), B = encode(b), n = A.n, m = B.n, w = m + 1;
  const D = new Float64Array((n + 1) * w);
  for (let j = 1; j <= m; j++) D[j] = D[j - 1] + B.drop[j - 1];
  for (let i = 1; i <= n; i++) {
    D[i * w] = D[(i - 1) * w] + A.drop[i - 1];
    for (let j = 1; j <= m; j++) {
      D[i * w + j] = Math.min(D[(i - 1) * w + j - 1] + COST[A.ids[i - 1] * N_SEG + B.ids[j - 1]], D[(i - 1) * w + j] + A.drop[i - 1], D[i * w + j - 1] + B.drop[j - 1]);
    }
  }
  const out = [];
  let i = n, j = m;
  while (i || j) {
    const here = D[i * w + j], near = x => Math.abs(x - here) < 1e-6;
    if (i && j && near(D[(i - 1) * w + j - 1] + COST[A.ids[i - 1] * N_SEG + B.ids[j - 1]])) {
      const x = BY_ID[A.ids[--i]].seg, y = BY_ID[B.ids[--j]].seg;
      out.push([x, y, x !== y]);
    } else if (i && near(D[(i - 1) * w + j] + A.drop[i - 1])) out.push([BY_ID[A.ids[--i]].seg, null, true]);
    else out.push([null, BY_ID[B.ids[--j]].seg, true]);
  }
  return out.reverse();
}

// ---------------------------------------------------------------------------------------------------------------
// Syllables, IPA and everyday spelling
// ---------------------------------------------------------------------------------------------------------------

/** Clusters that ordinarily start a syllable inside a word: tr, kw, st … (kt or ps are split between syllables). */
const syllableStart = run => run.length < 2 || (run.length === 2 && run[0].obstruent && opens2(run[0], run[1]) && (run[1].liquid || run[1].glide || (has.hiss.has(run[0].seg) && run[1].stop)))
  || (run.length === 3 && canOpen(run));

/** Where each syllable starts and where its vowel is: [{start, vowel, stress}]. */
function syllables(c) {
  const out = [];
  for (let i = 0; i < c.n; i++) {
    if (!isV(c.f[i])) continue;
    let start = 0;
    if (out.length) {
      let p = i;
      while (p > 0 && isC(c.f[p - 1])) p--;
      start = p;
      while (start < i && !syllableStart(c.f.slice(start, i))) start++;
    }
    const tail = isDiphthong(c.f, i);
    out.push({ start, vowel: i, stress: c.f[i].stress });
    if (tail) i++;
  }
  return out;
}
export function syllableCount(word) { const c = read(word); return c ? syllables(c).length : 0; }

/** "k.a.n.'a.r.u" -> "kaˈnaru" */
export function ipa(word) {
  const c = read(word);
  if (!c) return String(word).replace(/[.']/g, '');
  const syl = syllables(c), mark = syl.length > 1 ? syl.find(s => s.stress).start : -1;
  return c.f.map((f, i) => (i === mark ? 'ˈ' : '') + f.seg).join('').normalize('NFC');       // tone keeps its IPA letter: ka˥
}

const SPELL = {
  p: 'p', b: 'b', t: 't', d: 'd', k: 'k', g: 'g', q: 'q', ʔ: '’', kʷ: 'kw', gʷ: 'gw', ɸ: 'ph', β: 'bh', f: 'f', v: 'v', θ: 'th', ð: 'dh',
  s: 's', z: 'z', ʃ: 'sh', ʒ: 'zh', x: 'kh', ɣ: 'gh', xʷ: 'khw', h: 'h', ts: 'ts', dz: 'dz', tʃ: 'ch', dʒ: 'j', m: 'm', n: 'n', ɲ: 'ny', ŋ: 'ng',
  l: 'l', ʎ: 'ly', ɬ: 'lh', r: 'r', ʁ: 'rh', w: 'w', j: 'y',
  i: 'i', y: 'ü', ɨ: 'î', u: 'u', e: 'e', ø: 'ö', ə: 'ë', o: 'o', ɛ: 'ẹ', ɔ: 'ọ', æ: 'ä', a: 'a',
};
/** A readable spelling: "m.'iː.t.a" -> "mīta". Long ā, nasal ã, high á, low à; a long vowel that already has a mark is doubled: áa. */
export function roman(word) {
  const c = read(word);
  if (!c) return String(word).replace(/[.']/g, '');
  let out = '';
  c.f.forEach((f, i) => {
    const next = at(c, i + 1);
    if (f.type === 'C') {
      const s = SPELL[f.seg];
      if (next.seg === f.seg) out += s[0];                                            // tth, ssh, nny
      else if (f.seg === 'ŋ' && next.type === 'C' && next.place !== 'labial' && !(next.seg[0] === 'g')) out += 'n';   // nk, as in sink
      else out += s;
      return;
    }
    let v = SPELL[f.base].normalize('NFD');
    const busy = f.nasal || f.tone || f.base === 'ə' || f.base === 'ɨ';
    if (f.nasal) v = f.base === 'ə' ? 'e' + NASAL : 'yøæ'.includes(f.base) ? v[0] + '\u0328' + v.slice(1) : v + NASAL;   // ų̈: a hook, so marks do not pile up
    if (f.tone) v += f.tone === HIGH ? '\u0301' : '\u0300';
    if (f.long) v += busy ? v[0] : '\u0304';
    out += v;
  });
  return out.normalize('NFC');
}

// Spellings an English reader would stumble over. Checked on the letters alone, with doubled letters made single.
const RUDE = /^(fuk.*|f[ao]k[aeiou]?|k[ou]nt[aeiou]?|kunt.*|shit.*|sit[aeiou]?|dik[aeiou]?|kok[aeiou]?|kak[aeiou]?|pis[aeiou]?|tit[aeiou]?|tits|put[ao]|nig[aeou]?|n[ie]g[aeou]?r.*|nik[aeou]r?|fag.*|kum|anus|anal|sek?s|seksi?|nazi|pedo|slut.*|kike?|guk|spik|kun|paki|pusi?|pop[ou]?|pipi|porn.*|rap|rape|hor|hore|homo|jap|as|ars|arse|bum|dum|fart|tard|wank|twat|klit|semen|jizm?|gay|hel|dam|damn|hitler|penis.*|vagin.*|bobs?|shag|turd|snot|f[ao]kh|dikh|yid|goyim|negro|kafir|klan|gulag|daesh|osama|taliban|jihad|islam|alah|jesus|satan|israel|zion|gaza|stalin|lenin|putin|trump|aids|ebola|kovid)$/;
// The same, wherever they stand in a longer word (and whether written with K or KH).
const RUDE_INSIDE = /wank|fuk|hamas|nazi|hitler|jihad|kunt|shit(?!h)|tits|pusi|anus|porn|slut|penis|vagin|arse$|(^|[aeiou])homo|^isis/;
const RUDE_MEMO = new Cache();
export function isRude(word) {
  let bad = RUDE_MEMO.get(word);
  if (bad === undefined) RUDE_MEMO.set(word, bad = looksRude(word));
  return bad;
}
function looksRude(word) {
  const s = roman(word).normalize('NFD').replace(/[^a-z]/g, '').replace(/[cq]/g, 'k').replace(/ph/g, 'f').replace(/(.)\1+/g, '$1');
  return RUDE.test(s) || RUDE_INSIDE.test(s.replace(/kh/g, 'k'));
}

// ---------------------------------------------------------------------------------------------------------------
// Making words
// ---------------------------------------------------------------------------------------------------------------

const table = s => s.split(' ').map(x => { const [k, w] = x.split(':'); return [k, +w]; });
const draw = (rng, t) => rng.weighted(t, x => x[1])[0];

const MAIN = {
  first: table('t:9 k:10 m:9 n:7 s:10 p:8 l:6 r:4 b:5 d:5 g:4 w:5 j:3 h:5 kʷ:4 gʷ:1.5'),
  inner: table('t:9 k:9 m:7 n:9 s:6 p:6 l:8 r:11 b:3 d:4 g:4 w:3.5 j:2 h:1.5 kʷ:2 gʷ:1 ŋ:2'),
  vowel: table('a:32 i:20 u:19 e:15 o:14'),
  last: table('a:34 i:22 u:22 e:12 o:10'),
};
const HIGHLAND = {
  first: table('q:10 kʷ:7 ʔ:7 t:8 k:6 p:4 ts:6 tʃ:3 s:6 ʃ:4 ɬ:8 x:6 xʷ:4 ʁ:6 h:2 m:6 n:6 l:3 w:4 j:3'),
  last: table('q:9 t:8 k:7 p:4 ʔ:3 ts:4 s:8 ʃ:5 ɬ:9 x:7 ʁ:7 m:6 n:7 ŋ:3 l:5'),
  open2: ['s.q', 's.t', 's.k', 's.p', 's.kʷ', 's.n', 's.m', 't.ɬ', 'k.ɬ', 'q.ɬ', 'x.n', 'ʃ.m', 'p.s', 'k.s', 's.w', 'q.w', 't.w', 'x.l', 't.ʁ', 'p.ʁ'],
  close2: ['ʁ.s', 't.q', 'ɬ.q', 'ɬ.t', 'ŋ.q', 'n.t', 's.q', 's.t', 'x.t', 'q.s', 'p.s', 'k.s', 'm.s', 'ʁ.t', 'ʁ.q', 'l.q', 'l.s', 'n.x', 'l.t', 'ʁ.n', 'ʁ.m', 'p.t', 'm.x'],
  vowel: table('a:42 i:27 u:21 ɨ:10'),
};

function mainWord(rng, o = {}) {
  const n = o.syllables || (rng.chance(0.64) ? 2 : 3), syl = [];
  for (let i = 0; i < n; i++) {
    let c, v, tries = 0;
    do {
      c = rng.chance(i ? 0.05 : 0.09) ? '' : draw(rng, i ? MAIN.inner : MAIN.first);
      v = o.vowels ? rng.pick(o.vowels) : draw(rng, i === n - 1 ? MAIN.last : MAIN.vowel);
    } while (tries++ < 40 && ((c === 'w' && (v === 'u' || v === 'o')) || (c === 'j' && v === 'i') || (c.endsWith('ʷ') && v === 'u') || (i && c === syl[i - 1].c) || (i && c === '' && (v === syl[i - 1].v || i === n - 1 && n === 2 && !syl[0].c))
      || (i && (c === 'l' || c === 'r') && (syl[i - 1].c === 'l' || syl[i - 1].c === 'r'))));
    syl.push({ c, v, coda: '' });
  }
  // Stress mostly falls on the second-last syllable, as in Italian, but not always
  let s = n === 3 && rng.chance(0.3) ? 0 : n - 2;
  if (rng.chance(0.24) && !(syl[s + 1].c === '')) syl[s].v += LONG;
  for (let i = 0; i < n - 1; i++) {
    if (syl[i].v.endsWith(LONG) || !syl[i + 1].c || !rng.chance(i === s ? 0.4 : 0.12)) continue;
    const next = SEG[syl[i + 1].c];
    if (!next || next.glide || next.seg === 'h') { if (next && next.glide) syl[i].coda = rng.pick(['l', 'n', 'r']); continue; }
    if (next.seg === 'ŋ') continue;
    if (next.sonorant) { if (next.nasal) syl[i].coda = rng.pick(['r', 'l', 's']); continue; }
    syl[i].coda = rng.weighted([PLACE_NASAL[next.place], 's', 'r', 'l'], x => ({ s: next.fricative || next.voiced ? 0 : 2.5, r: syl.some(y => y.c === 'r') ? 0 : 2, l: syl.some(y => y.c === 'l') ? 0 : 2 }[x] ?? 9));
  }
  if (rng.chance(0.09)) syl[n - 1].coda = rng.pick(['n', 's', 'r']);
  return syl.map((x, i) => [x.c, (i === s ? "'" : '') + x.v, x.coda].filter(Boolean).join('.')).join('.');
}

function highlandWord(rng, o = {}) {
  const v = () => (o.vowels ? rng.pick(o.vowels) : draw(rng, HIGHLAND.vowel));
  const first = () => draw(rng, HIGHLAND.first), last = () => draw(rng, HIGHLAND.last);
  const shape = rng.weighted(['cvc', 'cvcc', 'ccvc', 'cvcvc', 'cvccv', 'cvcv', 'ccvcv'], x => ({ cvc: 24, cvcc: 28, ccvc: 17, cvcvc: 15, cvccv: 6, cvcv: 5, ccvcv: 5 }[x]));
  const open = shape.startsWith('cc') ? rng.pick(HIGHLAND.open2) : first();
  const s = "'" + v();
  switch (shape) {
    case 'cvcc': return [open, s, rng.pick(HIGHLAND.close2)].join('.');
    case 'cvcvc': return [open, s, last(), v(), last()].join('.');
    case 'cvccv': return [open, s, rng.pick(HIGHLAND.close2), v()].join('.');
    case 'cvcv': case 'ccvcv': return [open, s, last(), v()].join('.');
    default: return [open, s, last()].join('.');
  }
}

const NURSERY = {
  main: ["m.'aː.m.a", "m.'a.m.a", "'a.m.a", "n.'a.n.a", "n.'aː.n.a"],
  highland: ["ʔ.'a.n.a", "n.'a.n", "ʔ.'a.m", "n.'a.n.a"],
};

/** A whole starting lexicon, one word per concept, no two alike. style: 'main' or 'highland'. */
export function makeProto(rng, style = 'main') {
  const make = style === 'highland' ? highlandWord : mainWord;
  const out = {}, taken = [];
  const keep = (id, w) => { out[id] = w; taken.push(w); };
  keep('mother', rng.pick(NURSERY[style === 'highland' ? 'highland' : 'main']));
  for (const { id } of CONCEPTS) {
    if (out[id]) continue;
    // Small things tend to have small, bright vowels all over the world
    const opts = id === 'small' ? { vowels: ['i', 'i', 'i', 'u'] } : id === 'big' ? { vowels: ['a', 'a', 'o', 'u'].slice(0, style === 'highland' ? 2 : 4) } : {};
    let w, gap = 0.3;
    for (let k = 0; ; k++) {
      w = make(rng, opts);
      if (k % 60 === 59) gap *= 0.8;                                   // never loop for ever
      if (isSayable(w) && !isRude(w) && !clumsy(w) && taken.every(x => distance(w, x) > gap)) break;
    }
    keep(id, w);
  }
  return Object.fromEntries(CONCEPTS.map(({ id }) => [id, out[id]]));
}
/** true if the housekeeping has nothing left to do: every cluster and vowel sequence can be said as it stands. */
export const isSayable = word => isLegal(word) && tidy(word.split('.')).join('.') === word;

/** Same consonant three times, or the same syllable twice: fine in nurseries, odd everywhere else. */
function clumsy(word) {
  const c = read(word), cons = c.f.filter(isC).map(f => f.seg);
  if (cons.some((x, i) => cons.indexOf(x) !== i && cons.length < 4)) return true;
  return new Set(cons).size < cons.length - 1;
}

/** Splits a word into syllables with their parts, for coin(). */
function slots(word) {
  const c = read(word), syl = syllables(c);
  return syl.map((s, k) => {
    const end = k + 1 < syl.length ? syl[k + 1].start : c.n;
    let v = s.vowel + 1;
    while (v < end && isV(c.f[v])) v++;
    return { onset: c.t.slice(s.start, s.vowel).join('.'), nucleus: c.t.slice(s.vowel, v).join('.').replace("'", ''), coda: c.t.slice(v, end).join('.'), stress: s.stress };
  });
}

/** A brand-new word that sounds as if it belonged with these. */
export function coin(rng, words) {
  const known = words.filter(isLegal);
  if (!known.length) return mainWord(rng);
  const pool = {};                                                     // position in the word -> parts heard there
  const add = (k, x) => (pool[k] || (pool[k] = [])).push(x);
  const shapes = known.map(slots);
  const where = (s, k) => (k === 0 ? 'first' : k === s.length - 1 ? 'last' : 'mid') + (s[k].stress ? '+' : '-');
  for (const s of shapes) s.forEach((x, k) => {
    add((k ? 'inner' : 'first') + ' onset', x.onset);
    add(where(s, k) + ' nucleus', x.nucleus);
    add((k === s.length - 1 ? 'last' : 'inner') + ' coda', x.coda);
  });
  const longEnough = shapes.filter(s => s.reduce((n, x) => n + (x.onset ? 1 : 0) + 1 + (x.coda ? 1 : 0), 0) >= 3);
  const taken = new Set(known);
  let best = null, bestGap = -1;
  for (let k = 0; k < 80; k++) {
    const s = rng.pick(longEnough.length ? longEnough : shapes);
    const w = s.map((x, i) => {
      const nucleus = rng.pick(pool[where(s, i) + ' nucleus']);
      return [rng.pick(pool[(i ? 'inner' : 'first') + ' onset']), (x.stress ? "'" : '') + nucleus, rng.pick(pool[(i === s.length - 1 ? 'last' : 'inner') + ' coda'])].filter(Boolean).join('.');
    }).join('.');
    if (taken.has(w) || !isSayable(w) || read(w).n < 3 || isRude(w) || clumsy(w)) continue;
    let gap = 1;
    for (const x of known) gap = Math.min(gap, distance(w, x));
    if (gap > bestGap) { best = w; bestGap = gap; }
    if (gap > 0.25) break;
  }
  return best || applyFallback(rng, taken);
}
function applyFallback(rng, taken) { let w; do w = mainWord(rng); while (taken.has(w)); return w; }

/** Two words joined into one: the first keeps the stress, the second loses its stress and tone. */
export function compound(a, b) {
  const A = read(a), B = read(b);
  if (!A || !B) return A ? a : b;
  let x = A.t.slice(), y = B.f.map((f, i) => (isV(f) ? vowel(f, { stress: false, tone: '' }) : B.t[i]));
  const count = t => syllables(analyseLoose(t)).length;
  // The weak last vowel of the first part gives way before a vowel, or when the whole would be too long
  const lastWeak = () => { const f = F(x[x.length - 1]); return x.length > 2 && isV(f) && !f.stress; };
  if (lastWeak() && isV(F(y[0]))) x.pop();
  const tooLong = () => count(x) + count(y) > 4;
  if (tooLong() && count(x) > 2) {                                     // tawimar + … -> tawim-
    while (isC(F(x[x.length - 1])) && x.length > 3) x.pop();
    if (lastWeak() && tailRun(x.slice(0, -1)).length === 1) x.pop();
  } else if (tooLong() && lastWeak() && tailRun(x.slice(0, -1)).length + headRun(y).length < 3) x.pop();
  // Still too long: the second part loses its last sounds, never what carried its stress
  const keepTo = B.f.findIndex(f => f.stress) + 1;
  while (tooLong() && y.length > Math.max(3, keepTo + 1)) y.pop();
  while (y.length > keepTo && y.length > 2 && isC(F(y[y.length - 1])) && !canClose(tailRun(y))) y.pop();
  // A cluster at the seam loses its middle, as in English "han(d)bag"
  if (isC(F(y[0]))) while (tailRun(x).length > 1 && x.length > 2) x.pop();
  if (isV(F(x[x.length - 1])) && isV(F(y[0]))) {                       // still vowel against vowel: a glide keeps them apart
    const f = F(x[x.length - 1]);
    y.unshift(f.front ? 'j' : f.back === 2 ? 'w' : 'h');
  }
  const w = tidy([...x, ...y]).join('.');
  return read(w) ? w : a;
}
const analyseLoose = t => { const f = t.map(F); return { t, f, n: t.length }; };
const tailRun = t => { const r = []; for (let i = t.length - 1; i >= 0 && isC(F(t[i])); i--) r.unshift(F(t[i])); return r; };
const headRun = t => { const r = []; for (let i = 0; i < t.length && isC(F(t[i])); i++) r.push(F(t[i])); return r; };
