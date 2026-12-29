// "Rebuild the lost word": four living descendants of one ancestral word, four candidates for the ancestor.
// Everything shown, right or wrong, is worked out from the real traces of the current world.
import { CONCEPTS, CONCEPT } from './concepts.js';
import { rng } from './util.js';
import * as phon from './phon.js';

const { RULE, RULES, align, applyRule, build, distance, ipa, parse, roman } = phon;
// Chance sometimes spells a word nobody wants on a quiz.
const unfortunate = word => !!phon.isRude?.(word) || /^(hamas|isis|osama|israel)$/.test(roman(word).normalize('NFD').replace(/[^a-z]/g, ''));

export const PUZZLE_YEAR = 3000;
const NUMBER = ['none', 'one', 'two', 'three', 'four'];

// ---------- spelling, letter by letter ----------
export const spell = (word, script) => (script === 'ipa' ? ipa(word) : roman(word));

// How one sound is written in front of another (or at the end of a word): spell it inside a harmless little
// word and take the rest away again. This leaves the spelling rules where they belong, in phon.js.
const pieces = new Map();
function piece(seg, next) {
  const key = seg + ' ' + (next ?? '');
  if (!pieces.has(key)) {
    const tail = next ? roman(`'a.${next}`).slice(1) : '';
    const all = roman(next ? `'a.${seg}.${next}` : `'a.${seg}`).slice(1);
    pieces.set(key, all.endsWith(tail) ? all.slice(0, all.length - tail.length) : null);
  }
  return pieces.get(key);
}
// The spelling of a word cut into one piece per sound, so that single sounds can be marked.
// Returns null if the spelling cannot be cut cleanly (the caller then shows the word unmarked).
export function letters(word, script) {
  const segs = parse(word).map(t => t.s), whole = spell(word, script);
  if (script === 'ipa') {
    const mark = whole.indexOf('ˈ'), plain = whole.replace('ˈ', '');
    let at = 0; const out = [];
    for (const seg of segs) {
      const s = seg.normalize('NFC');
      if (!plain.startsWith(s, at)) return null;
      out.push((mark >= 0 && at === mark ? 'ˈ' : '') + s); at += s.length;
    }
    return at === plain.length ? out : null;
  }
  const out = segs.map((s, i) => piece(s, segs[i + 1]));
  return out.join('') === whole ? out : null;
}
// One sound as a reader sees it in running text.
export const letter = (seg, script) => (script === 'ipa' ? seg.normalize('NFC') : piece(seg));

// ---------- following single sounds through a trace ----------
// For every sound of the first word: what it is in the last word (null = gone) and which steps changed it.
export function fates(steps) {
  let now = parse(steps[0].word).map((t, i) => ({ seg: t.s, final: t.s, at: i, log: [] }));
  for (let k = 1; k < steps.length; k++) {
    if (steps[k].word === steps[k - 1].word) continue;
    const to = new Map(); let ia = 0, ib = 0;
    for (const [a, b] of align(steps[k - 1].word, steps[k].word)) {
      if (a != null) to.set(ia++, b == null ? null : { at: ib, seg: b });
      if (b != null) ib++;
    }
    for (const f of now) {
      if (f.at == null) continue;
      const next = to.get(f.at) ?? null;
      if (!next) { f.log.push({ from: f.final, to: null, step: steps[k] }); f.final = null; f.at = null; continue; }
      if (next.seg !== f.final) f.log.push({ from: f.final, to: next.seg, step: steps[k] });
      f.final = next.seg; f.at = next.at;
    }
  }
  return now;
}

// ---------- choosing ----------
const cache = new WeakMap();

// All cognate sets that survive, by regular change alone, in at least four languages at the end.
function material(history) {
  if (cache.has(history)) return cache.get(history);
  const speakers = new Map();
  for (const v of history.villages) {
    const lang = history.langAt(v.id, PUZZLE_YEAR);
    if (lang == null || v.family === 'highland') continue;
    if (!speakers.has(lang)) speakers.set(lang, []);
    speakers.get(lang).push(v.id);
  }
  const sets = [];
  for (const { id: concept } of rng(`${history.seed ?? ''}/${history.proto.main.water}/puzzles`).shuffle(CONCEPTS)) {
    const truth = history.proto.main[concept];
    if (!truth) continue;
    const kin = [];
    for (const [language, villages] of speakers) {
      for (const village of villages) {
        const steps = history.trace(village, concept, PUZZLE_YEAR);
        if (!steps.length || steps[0].word !== truth || steps[0].kind !== 'root') continue;
        if (steps.some((s, i) => i && s.kind !== 'sound' && s.kind !== 'loan')) continue;
        const word = steps[steps.length - 1].word;
        if (word === truth || unfortunate(word)) continue;
        kin.push({ village, language, word, roman: roman(word), steps });
      }
    }
    if (new Set(kin.map(k => k.language)).size >= 4 && pairUp(kin).length >= 3) sets.push({ concept, truth, kin });
  }
  cache.set(history, sets);
  return sets;
}

// Give as many different-looking forms as possible a language of their own (bipartite matching).
function pairUp(kin) {
  const byForm = new Map(), owner = new Map();
  for (const k of kin) { if (!byForm.has(k.roman)) byForm.set(k.roman, []); byForm.get(k.roman).push(k); }
  const seat = (form, seen) => byForm.get(form).some(k => {
    if (seen.has(k.language)) return false;
    seen.add(k.language);
    const had = owner.get(k.language);
    if (had && !seat(had.roman, seen)) return false;
    owner.set(k.language, k); return true;
  });
  for (const form of byForm.keys()) seat(form, new Set());
  return [...owner.values()];
}
// Four languages with words as different from each other as the draw allows.
function chooseKin(r, kin) {
  const pool = pairUp(r.shuffle(kin)), out = [pool.shift()];
  while (out.length < 4 && pool.length) {
    const near = k => Math.min(...out.map(o => distance(o.word, k.word)));
    const best = pool.reduce((a, b) => (near(b) > near(a) ? b : a));
    out.push(best); pool.splice(pool.indexOf(best), 1);
  }
  if (out.length < 4) out.push(r.pick(kin.filter(k => !out.some(o => o.language === k.language))));
  return out;
}

// Near neighbours of a sound: what a careless guess would mix it up with.
const NEAR = { p: 'b f', b: 'p v', t: 'd ts', d: 't ð', k: 'g x', g: 'k ɣ', m: 'n', n: 'm ɲ', ŋ: 'n', s: 'ʃ z', ʃ: 's', z: 's', l: 'r', r: 'l', w: 'v', j: 'dʒ', h: 'x', x: 'k h', f: 'p', v: 'b',
  i: 'e', e: 'i a', a: 'o e', o: 'u a', u: 'o' };
const vowelParts = seg => { const m = seg.match(/^(.)(.*)$/u); return [m[1], m[2]]; };

function candidates(r, truth, kin) {
  const out = [];
  for (const k of kin) for (const s of k.steps.slice(1, -1)) if (s.kind === 'sound') out.push({ word: s.word, why: 'stage', village: k.village, language: k.language, year: s.year, ruleId: s.ruleId });
  for (const rule of RULES) { const w = applyRule(rule.id, truth); if (w !== truth) out.push({ word: w, why: 'law', ruleId: rule.id }); }
  const tokens = parse(truth);
  tokens.forEach((t, i) => {
    const [base, rest] = vowelParts(t.s);
    for (const n of (NEAR[t.s] || NEAR[base] || '').split(' ').filter(Boolean)) {
      const next = tokens.map((x, k) => (k === i ? { ...x, s: NEAR[t.s] ? n : n + rest } : x));
      out.push({ word: build(next), why: 'swap' });
    }
  });
  return r.shuffle(out);
}

// Can the four words themselves prove this candidate wrong? True if it changes or lacks a sound that at least
// one descendant still has, or adds a sound that none of them shows.
function refuted(truth, word, fate, kin) {
  let i = 0;
  for (const [a, b] of align(truth, word)) {
    if (a == null) { if (!kin.some(k => parse(k.word).some(t => t.s === b))) return true; continue; }
    const at = i++;
    if (a !== b && fate.some(f => f[at].final === a) && !fate.some(f => f[at].final === b)) return true;
  }
  return false;
}

export function puzzleCount(history) { return material(history).length; }

export function makePuzzle(history, index) {
  const sets = material(history);
  if (!sets.length) return null;
  const set = sets[index % sets.length], { concept, truth } = set;
  const r = rng(`${truth}/${concept}/${index}`);
  const kin = chooseKin(r, set.kin), fate = kin.map(k => fates(k.steps));

  const taken = new Set([roman(truth), ...kin.map(k => k.roman)]), wrong = [];
  const pool = candidates(r, truth, kin).map(c => ({ ...c, roman: roman(c.word), far: distance(truth, c.word), fair: refuted(truth, c.word, fate, kin) }));
  const usable = c => c.word !== truth && !taken.has(c.roman) && !unfortunate(c.word);
  const take = c => { taken.add(c.roman); wrong.push(c); };
  // One of each sort if possible, first among those the evidence can refute, then whatever is left.
  for (const fair of [true, false]) {
    for (const why of ['stage', 'law', 'swap', 'stage', 'swap', 'law', 'swap', 'swap']) {
      if (wrong.length === 3) break;
      const c = pool.filter(p => p.why === why && (p.fair || !fair) && usable(p) && p.far < .5).sort((a, b) => a.far - b.far)[why === 'stage' ? 0 : r.int(2)]
        ?? pool.find(p => p.why === why && (p.fair || !fair) && usable(p));
      if (c) take(c);
    }
  }
  while (wrong.length < 3) {                    // never reached so far; keeps the promise of four options anyway
    const w = parse(truth); const i = r.int(w.length); w.splice(i, 0, { s: r.pick(['s', 'l', 'm', 'n']), stress: false });
    const word = build(w); if (!taken.has(roman(word))) take({ word, roman: roman(word), why: 'swap' });
  }
  const options = r.shuffle([{ word: truth, roman: roman(truth), why: 'truth' }, ...wrong]);
  return { index, concept, gloss: CONCEPT[concept].gloss, truth, kin, fate, options, right: options.findIndex(o => o.why === 'truth') };
}

// ---------- explaining ----------
const TIMES = ['', 'once', 'twice', 'three times', 'four times', 'five times', 'six times', 'seven times'];
const by = step => (step.kind === 'loan' ? 'the word was borrowed' : `“${RULE[step.ruleId]?.name ?? 'a sound change'}”`);

// What became of sound number `at` in the four words, in plain sentences: who kept it, and what the others did to it.
// Single sounds stand between ‹ and › so that the page can set them apart from the running text.
function evidence(puzzle, at, nameOf, script) {
  const sound = puzzle.fate[0][at].seg, L = s => `‹${letter(s, script)}›`;
  const keep = puzzle.fate.filter(f => f[at].final === sound).length, out = [];
  const who = keep === 4 ? 'All four' : `${NUMBER[keep][0].toUpperCase()}${NUMBER[keep].slice(1)} of the four`;
  out.push(`${who} still ${keep > 1 ? 'have' : 'has'} the marked ${L(sound)}.`);
  const changed = puzzle.kin.map((k, i) => ({ name: nameOf(k.language), log: puzzle.fate[i][at].log, final: puzzle.fate[i][at].final }))
    .filter(x => x.log.length && x.final !== sound).sort((a, b) => a.log.length - b.log.length);
  for (const { name, log, final } of changed.slice(0, keep ? 2 : 3)) {
    const [one, two] = log, end = log[log.length - 1];
    if (final == null) out.push(`${name} lost it in ${end.step.year}: ${by(end.step)}.`);
    else if (log.length === 1) out.push(`In ${name} it turned into ${L(final)} in ${one.step.year}: ${by(one.step)}.`);
    else if (log.length === 2) out.push(`In ${name} it turned into ${L(one.to)} in ${one.step.year}, ${by(one.step)}, and into ${L(final)} in ${two.step.year}, ${by(two.step)}.`);
    else out.push(`In ${name} it changed ${TIMES[log.length] ?? 'many times'} and ended up as ${L(final)}.`);
  }
  return out;
}

// {right, title, focus, lines}: `focus` is the number of the sound in the true word that the lines are about, or null.
export function explain(puzzle, choice, { nameOf, script = 'roman' }) {
  const opt = puzzle.options[choice], right = choice === puzzle.right, L = s => `‹${letter(s, script)}›`;
  if (right) {
    // Talk about the sound with the most telling fate: kept by some, changed by others.
    const telling = puzzle.fate[0].map((_, at) => {
      const keep = puzzle.fate.filter(f => f[at].final === f[at].seg).length;
      const kinds = new Set(puzzle.fate.map(f => f[at].final)).size;
      const plain = puzzle.fate.filter(f => f[at].log.length === 1).length;      // changes that can be told in one sentence
      return { at, score: (keep && keep < 4 ? 3 : 0) + kinds + plain + (at === 0 ? .5 : 0) };
    }).sort((a, b) => b.score - a.score)[0].at;
    return { right, title: 'Right, this was the word', focus: telling, lines: evidence(puzzle, telling, nameOf, script) };
  }
  const lines = [];
  if (opt.why === 'stage') {
    const steps = puzzle.kin.find(k => k.village === opt.village).steps, after = steps.filter(x => x.kind === 'sound' && x.year <= opt.year).length;
    lines.push(`Your word did exist, but later. That is how it sounded in ${opt.year} on the way to ${nameOf(opt.language)}, ${after === 1 ? 'one sound change' : `${NUMBER[after] ?? after} sound changes`} on.`);
  }
  // Find the difference the four words speak about most clearly.
  let i = 0; const diffs = [];
  for (const [a, b] of align(puzzle.truth, opt.word)) {
    if (a == null) { diffs.push({ add: b, score: 1 }); continue; }
    const at = i++;
    if (a !== b) diffs.push({ at, a, b, score: 2 + puzzle.fate.filter(f => f[at].final === a).length });
  }
  const d = diffs.sort((x, y) => y.score - x.score)[0];
  if (d?.add) lines.push(`You chose a word with an extra ${L(d.add)}. The first word had none there.`);
  else if (d) {
    lines.push(d.b == null ? `The word you chose has lost the ${L(d.a)}.` : `The word you chose has ${L(d.b)} where the first one had ${L(d.a)}.`);
    lines.push(...evidence(puzzle, d.at, nameOf, script));
  } else lines.push('The word you chose puts the weight on a different syllable than the first one did.');
  return { right, title: 'No, the word was this one', focus: d?.at ?? null, lines };
}
