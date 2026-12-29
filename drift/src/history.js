// Three thousand years of villages, sound changes, new words and languages parting ways.
// Nothing here is cosmetic: every form on the map is the previous form with one real change applied,
// and every word remembers the node it came from, so trace() can walk all the way back to the root.
import { rng, clamp } from './util.js';
import { CONCEPTS } from './concepts.js';
import * as phon from './phon.js';
const { RULES, RULE, applyRule, isPlausible, isRude, distance, roman, parse, build, compound, coin, makeProto } = phon;

// ---------------------------------------------------------------- tuning
const T = {
  soundRate: .032,      // chance per village and tick that a new sound change starts there
  soundSpread: .7,      // chance per tick that it passes to an easy neighbour who speaks alike
  refuse: .16,           // some villages never take part in a given change
  ruleRest: 800,         // years before the same change may hit the same village again
  wordRate: .0125,       // chance per village and tick that some word is replaced there
  wordSpread: .20,
  split: .225,           // average word distance at which two groups stop being one language
  clash: .4,             // how often speakers repair two basic words that have fallen together
};

const N = CONCEPTS.length;
const NAME = N;                                   // slot of the pseudo-concept '@name'
const IDS = [...CONCEPTS.map(c => c.id), '@name'];
const SLOT = Object.fromEntries(IDS.map((id, i) => [id, i]));
const slots = ids => ids.map(id => SLOT[id]);
// The words a linguist would compare first: rarely replaced, rarely borrowed.
const BASIC = CONCEPTS.map((c, i) => i).filter(i => CONCEPTS[i].stability >= .7 && CONCEPTS[i].borrow <= .1);
const COURT = slots(['king', 'iron', 'horse', 'road', 'salt', 'bread', 'pot']);

const VOWEL = /^[iyɨueøəoɛɔæa]/;
const isVowel = s => VOWEL.test(s);
const segCount = w => { let n = 1; for (let i = 0; i < w.length; i++) if (w[i] === '.') n++; return n; };
export function syllables(word) {
  let n = 0, was = false;
  for (const t of parse(word)) { const v = isVowel(t.s); if (v && !was) n++; was = v; }
  return n;
}
// Place names are worn short from the first day: keep three syllables, and never end in a pile of consonants.
export function clipName(word) {
  if (syllables(word) <= 3) return word;
  const t = parse(word);
  let n = 0, was = false, cut = t.length;
  for (let i = 0; i < t.length; i++) {
    const v = isVowel(t[i].s);
    if (v && !was && ++n === 4) { cut = i; break; }
    was = v;
  }
  while (cut > 1 && !isVowel(t[cut - 1].s)) cut--;       // drop the fourth syllable's onset too
  const out = t.slice(0, cut);
  return out.some(x => x.stress) ? build(out) : word;
}

const cap = s => s.replace(/\p{L}/u, c => c.toUpperCase());      // the first LETTER: ’aqmit becomes ’Aqmit
const bare = w => w.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');

export function simulate(world, opts = {}) {
  const { seed = world.seed, years = 3000, step = 25 } = opts;
  const R = rng(seed).fork('history');
  const rSettle = R.fork('settle'), rSound = R.fork('sound'), rWord = R.fork('word'), rVoice = R.fork('voice'),
    rName = R.fork('name'), rCourt = R.fork('court'), rTalk = R.fork('talk');
  const TICKS = Math.round(years / step);

  // ---------------------------------------------------------------- words
  // Same string = same small integer, so distances between words can be cached cheaply.
  const wordNo = new Map();
  const numberOf = w => { let n = wordNo.get(w); if (n === undefined) wordNo.set(w, n = wordNo.size); return n; };
  let nodeCount = 0, rootCount = 0;
  const node = (word, root, kind, village, year, slot, from, more) =>
    Object.assign({ id: nodeCount++, word, root, kind, no: numberOf(word), village, year, slot, from }, more);

  const distCache = new Map();
  const wordDistance = (a, b) => {                     // two nodes for the same meaning
    if (a.no === b.no) return 0;
    if (a.root !== b.root) return .7;                  // unrelated words: no need to measure
    const key = a.no < b.no ? a.no * 1e6 + b.no : b.no * 1e6 + a.no;
    let d = distCache.get(key);
    if (d === undefined) distCache.set(key, d = distance(a.word, b.word));
    return d;
  };
  const ruleCache = new Map(RULES.map(r => [r.id, new Map()]));
  const changed = (ruleId, word) => {
    const m = ruleCache.get(ruleId);
    let w = m.get(word);
    if (w === undefined) m.set(word, w = applyRule(ruleId, word));
    return w;
  };

  // ---------------------------------------------------------------- places
  const sites = world.sites, S = sites.length;
  const near = sites.map(() => []);
  for (const l of world.links) { near[l.a].push({ to: l.b, cost: l.cost, via: l.via }); near[l.b].push({ to: l.a, cost: l.cost, via: l.via }); }
  const geo = travelCosts(near);
  const highlandSet = new Set(world.highland);
  const at = new Int16Array(S).fill(-1);               // village standing on each site
  const villages = [], V = [];                         // public records, and working state
  const occupied = (v, y) => near[v.site].filter(l => at[l.to] >= 0);

  function found(site, year, parent, family, words) {
    const s = sites[site], id = V.length;
    const tract = 1 + .2 * rVoice.next();
    villages.push({ id, site, x: s.x, y: s.y, founded: year, parent: parent ? parent.id : null, family,
      voice: { pitch: Math.round(clamp(95 + (tract - 1) * 5 * 125 + rVoice.range(-10, 10), 95, 230)), tract: +tract.toFixed(3), rate: +rVoice.range(.95, 1.05).toFixed(3) } });
    const v = { id, site, family, founded: year, group: parent ? parent.group : 0, words: words.slice(), hist: null, lang: parent ? parent.lang : null,
      langs: new Array(TICKS + 1).fill(null), rules: parent ? parent.rules.slice() : [], lastChange: parent ? parent.lastChange : -100,
      replaced: parent ? parent.replaced.slice() : new Array(N + 1).fill(-1000), soundYear: year, ver: 0, landed: year, lockYear: -1, locked: new Set() };
    v.hist = v.words.map(n => ({ y: [year], n: [n] }));
    v.hist.push({ y: [], n: [] });
    V.push(v); at[site] = id;
    return v;
  }
  function put(v, slot, n, year) {
    v.words[slot] = n;
    const h = v.hist[slot];
    if (h.y.length && h.y[h.y.length - 1] === year) h.n[h.n.length - 1] = n; else { h.y.push(year); h.n.push(n); }
    v.ver++;
  }

  // How differently two villages speak, 0..1, over the basic words. Recomputed only when one of them has changed.
  const pairStamp = new Float64Array(128 * 128).fill(-1), pairValue = new Float32Array(128 * 128);
  function speech(a, b) {
    if (a.id > b.id) { const t = a; a = b; b = t; }
    const k = a.id * 128 + b.id, stamp = a.ver * 1e5 + b.ver;
    if (pairStamp[k] === stamp) return pairValue[k];
    let sum = 0;
    for (const i of BASIC) sum += wordDistance(a.words[i], b.words[i]);
    pairStamp[k] = stamp;
    return pairValue[k] = sum / BASIC.length;
  }

  // ---------------------------------------------------------------- village names
  const NAME_HEADS = { coast: ['sea', 'water', 'stone', 'house', 'earth'], river: ['river', 'water', 'stone', 'house', 'tree'],
    highland: ['mountain', 'stone', 'house', 'sky'], forest: ['tree', 'house', 'earth', 'mountain'], plain: ['earth', 'house', 'road', 'tree'] };
  const NAME_FIRST = { coast: ['fish', 'white', 'salt', 'big', 'long', 'new', 'cold', 'bird'], river: ['fish', 'long', 'white', 'black', 'big', 'bear', 'new', 'stone', 'two'],
    highland: ['snow', 'bear', 'wolf', 'cold', 'white', 'black', 'red', 'sky', 'big'], forest: ['bear', 'wolf', 'honey', 'bee', 'bird', 'black', 'big', 'new'], plain: ['horse', 'red', 'new', 'long', 'white', 'big', 'dog', 'snake', 'three'] };
  const ANY_HEAD = [...new Set(Object.values(NAME_HEADS).flat())], ANY_FIRST = [...new Set(Object.values(NAME_FIRST).flat())];
  const usedNames = new Set(), usedParts = new Map();
  const romanCache = new Map();
  const inLetters = w => { let r = romanCache.get(w); if (r === undefined) romanCache.set(w, r = roman(w)); return r; };
  const nameNow = v => inLetters(v.words[NAME].word);
  function nameVillage(v, year) {
    const s = sites[v.site], taken = new Set(V.filter(u => u !== v && u.words[NAME]).map(nameNow));
    const f = NAME_HEADS[s.feature] ? s.feature : 'plain';
    const island = near[v.site].length > 0 && near[v.site].every(l => l.via === 'sea');
    let best = null;
    // First what suits the place; if every such name is taken, anything at all.
    for (const [heads, firsts] of [[island ? ['island', ...NAME_HEADS[f]] : NAME_HEADS[f], NAME_FIRST[f]], [ANY_HEAD, ANY_FIRST]]) {
      let bestScore = -1e9;
      for (const h of heads) for (const m of firsts) {
        if (h === m) continue;
        const a = v.words[SLOT[m]], b = v.words[SLOT[h]], full = compound(a.word, b.word), word = clipName(full), r = inLetters(word);
        if (taken.has(r) || a.word === b.word) continue;
        const key = m + '-' + h;
        const score = rName.next() * 3 - (syllables(full) - 3) * .5 - (usedNames.has(key) ? 2.5 : 0) - (usedNames.has(r) ? 3 : 0) - .7 * (usedParts.get(m) || 0) - .3 * (usedParts.get(h) || 0) + (h === 'island' ? .8 : 0) - Math.max(0, r.length - 9) * .4 - (isRude(word) || AVOID.has(bare(r)) ? 50 : 0);
        if (score > bestScore) { bestScore = score; best = { key, m, h, r, full, word, parts: [{ concept: m, word: a.word }, { concept: h, word: b.word }] }; }
      }
      if (best) break;
    }
    for (const p of [best.m, best.h]) usedParts.set(p, (usedParts.get(p) || 0) + 1);
    usedNames.add(best.key); usedNames.add(best.r);
    const more = { gloss: best.key, literal: best.key, parts: best.parts };
    if (best.full !== best.word) { more.full = best.full; more.note = 'Place names are said so often that they were cut short from the start.'; }
    put(v, NAME, node(best.word, 'name' + v.id, 'compound', v.id, year, NAME, null, more), year);
  }

  // ---------------------------------------------------------------- year 0
  const proto = { main: makeProto(R.fork('main'), 'main'), highland: makeProto(R.fork('highland'), 'highland') };
  const langs = [];                                    // every language that ever existed
  const newLang = (family, parent, year) => { const l = { id: (family === 'main' ? 'm' : 'h') + langs.length, name: '', parent, born: year, died: null, family, kids: [], order: .5, depth: parent ? parent.depth + 1 : 0, centre: null, dx: 0, dy: 0 }; langs.push(l); if (parent) parent.kids.push(l); return l; };
  const firstWords = (family, vid) => CONCEPTS.map((c, i) => node(proto[family][c.id], (family === 'main' ? 'm.' : 'h.') + c.id, 'root', vid, 0, i, null));
  const log = [];                                      // raw events, turned into prose at the very end

  const home = found(world.homeland, 0, null, 'main', firstWords('main', 0));
  home.lang = newLang('main', null, 0);
  nameVillage(home, 0);
  const hWords = firstWords('highland', 1), hLang = newLang('highland', null, 0);
  for (const s of world.highland) { const v = found(s, 0, null, 'highland', hWords); v.lang = hLang; }
  for (const v of V) if (v.family === 'highland') nameVillage(v, 0);
  log.push({ kind: 'arrive', year: 0, v: home }, { kind: 'arrive', year: 0, v: V[1], high: true });

  // ---------------------------------------------------------------- settling
  const mainSites = S - world.highland.length;
  const fillYear = rSettle.range(1350, 1650);
  const wanted = y => { const x = clamp(y / fillYear, 0, 1); return 1 + (mainSites - 1) * (1 - Math.pow(1 - x, 1.2)); };
  let mainCount = 1, groups = 0;
  const voyageYears = [rSettle.range(260, 430), rSettle.range(520, 760)];
  if (rSettle.chance(.55)) voyageYears.push(rSettle.range(800, 1050));

  function settle(year) {
    while (mainCount < Math.floor(wanted(year)) && mainCount < mainSites) {
      const options = [];
      for (const v of V) {
        if (v.family !== 'main' || (v.founded > year - 50 && v.id !== home.id)) continue;
        for (const l of near[v.site]) if (at[l.to] < 0) options.push({ v, l });
      }
      if (!options.length) break;
      const pick = rSettle.weighted(options, o => Math.exp(-1.25 * o.l.cost) * (sites[o.l.to].feature === 'river' || sites[o.l.to].river ? 1.4 : 1) * (o.v.group ? 1.5 : 1));
      const v = found(pick.l.to, year, pick.v, 'main', pick.v.words);
      nameVillage(v, year); mainCount++;
      log.push({ kind: 'settle', year, from: pick.v, v, cost: pick.l.cost, via: pick.l.via });
    }
  }
  function voyage(year) {
    const mine = V.filter(v => v.family === 'main');
    let best = null, bestScore = 0;
    for (let s = 0; s < S; s++) {
      if (at[s] >= 0 || highlandSet.has(s)) continue;
      const free = near[s].filter(l => at[l.to] < 0).length;
      let far = 1e9;
      for (const v of mine) far = Math.min(far, Math.hypot(sites[s].x - sites[v.site].x, sites[s].y - sites[v.site].y) + 40 * geo[v.site][s]);
      const score = far * (.5 + .1 * Math.min(5, free)) * (sites[s].coastal ? 1.3 : 1) * rSettle.range(.8, 1.2);
      if (far > 230 && score > bestScore) { bestScore = score; best = s; }
    }
    if (best === null) return false;
    // The leavers set out from somewhere near, but by sea if they can.
    const from = rSettle.weighted(mine, v => (sites[v.site].coastal && sites[best].coastal ? 3 : 1) / (100 + Math.hypot(sites[best].x - sites[v.site].x, sites[best].y - sites[v.site].y)) ** 2);
    const bySea = sites[from.site].coastal && sites[best].coastal;
    const v = found(best, year, from, 'main', from.words);
    v.group = ++groups; v.landed = year; nameVillage(v, year); mainCount++;
    log.push({ kind: 'voyage', year, from, v, bySea, km: Math.hypot(sites[best].x - sites[from.site].x, sites[best].y - sites[from.site].y) });
    return true;
  }

  // Willingness to copy the neighbours: falls with the road between them and with how foreign they sound.
  const landing = [0];
  function contact(a, b, cost, year) {
    let c = cost;
    if (a.group !== b.group) c += year < 1700 ? 1.3 : .6;
    return Math.exp(-.75 * (c - 1));
  }

  // ---------------------------------------------------------------- sound changes
  const changes = [], waves = [];                      // all, and those still moving
  const useCount = new Map();
  const meanLength = v => { let n = 0; for (const i of BASIC) n += segCount(v.words[i].word); return n / BASIC.length; };

  // Would this rule mostly undo what an earlier one did in the last thousand years or so?
  function undoes(v, ruleId, year) {
    let back = 0, all = 0;
    for (let i = 0; i < N; i++) {
      const n = v.words[i], w = changed(ruleId, n.word);
      if (w === n.word) continue;
      all++;
      for (let p = n; p.from && p.year > year - 1300; p = p.from) if (p.from.word === w) { back++; break; }
    }
    return back > Math.max(1, all * .12);
  }
  const share = (v, ruleId) => { let n = 0; for (let i = 0; i < N; i++) if (changed(ruleId, v.words[i].word) !== v.words[i].word) n++; return n / N; };
  const basicShare = (v, ruleId) => { let n = 0; for (const i of BASIC) if (changed(ruleId, v.words[i].word) !== v.words[i].word) n++; return n / BASIC.length; };
  function canTake(v, ruleId, year, from) {
    for (const r of v.rules) if (r.ruleId === ruleId && year - r.year < T.ruleRest) return false;
    const s = share(v, ruleId);
    if (s < .03) return false;
    if (undoes(v, ruleId, year)) return false;
    // A change that would make an English reader wince, in any word or in the village's own name, passes the village by.
    if (v.words.some(n => { const w = changed(ruleId, n.word); return w !== n.word && isRude(w); })) return false;
    if (from && speech(from, v) < .04) return true;            // the neighbour, who speaks just the same, has shown that it works
    return isPlausible(ruleId, v.words.slice(0, N).map(n => n.word));
  }
  function applyChange(v, ch, year) {
    const before = v.words.slice();
    for (let i = 0; i <= N; i++) {
      const n = v.words[i], w = changed(ch.ruleId, n.word);
      if (w !== n.word) put(v, i, node(w, n.root, 'sound', v.id, year, i, n, { ruleId: ch.ruleId, changeId: ch.id, gloss: n.gloss }), year);
    }
    v.rules.push({ ruleId: ch.ruleId, year, changeId: ch.id });
    v.lastChange = year; v.soundYear = year;
    ch.has.add(v.id); ch.spread.push([year, v.id]);
    findClashes(v, before, year, ch);
  }
  function newSound(year) {
    const few = clamp(9 / V.length, 1, 2.2);
    for (const v of V) {
      if (v.founded >= year || v.soundYear === year) continue;
      const pressure = clamp((year - v.lastChange) / 260, 0, 2);
      if (!rSound.chance(T.soundRate * pressure * few)) continue;
      const len = meanLength(v);
      const weights = RULES.map(r => {
        let w = r.weight / (1 + .35 * (useCount.get(r.id) || 0));
        if (r.family === 'loss') w *= clamp((len - 2.6) / 1.4, .05, 1.6);             // short words resist further wear
        if (r.family === 'add') w *= clamp(1.7 - (len - 2.5) * .5, .3, 2);
        for (const u of v.rules) {
          const ago = year - u.year;
          if (u.ruleId === r.id && ago < T.ruleRest) return 0;
          if (ago > 60 && ago < 1000 && (FEEDS[u.ruleId]?.includes(r.id) || RULE[u.ruleId].feeds?.includes(r.id))) w *= 4;    // one step of a chain invites the next
        }
        return w;
      });
      let total = weights.reduce((a, b) => a + b, 0);
      for (let go = 0; go < 40 && total > 1e-6; go++) {
        let t = rSound.next() * total, k = 0;
        while (k < weights.length - 1 && (t -= weights[k]) >= 0) k++;
        const rule = RULES[k], s = weights[k] ? basicShare(v, rule.id) : 0;
        total -= weights[k]; weights[k] = 0;
        // Far-reaching changes are the ones people notice, so they are the ones the atlas is made of.
        if (!s || !rSound.chance(clamp((s / .47) ** 2, .008, 1)) || !canTake(v, rule.id, year)) continue;
        const ch = { id: changes.length, ruleId: rule.id, origin: v.id, year, spread: [], has: new Set(), no: new Set(), until: year + rSound.range(175, 400) };
        changes.push(ch); waves.push(ch);
        useCount.set(rule.id, (useCount.get(rule.id) || 0) + 1);
        applyChange(v, ch, year);
        break;
      }
    }
  }
  function spreadSound(year) {
    for (let k = waves.length - 1; k >= 0; k--) {
      const ch = waves[k];
      if (year > ch.until) { waves.splice(k, 1); continue; }
      const carriers = ch.spread.length;                       // only those who had it before this tick
      for (let c = 0; c < carriers; c++) {
        if (ch.spread[c][0] === year) continue;
        const a = V[ch.spread[c][1]];
        for (const l of near[a.site]) {
          const b = at[l.to] >= 0 ? V[at[l.to]] : null;
          if (!b || ch.has.has(b.id) || ch.no.has(b.id) || b.founded >= year || b.soundYear === year) continue;
          if (b.rules.some(r => r.changeId === ch.id)) { ch.has.add(b.id); continue; }   // inherited at founding
          let p = T.soundSpread * contact(a, b, l.cost, year);
          if (a.family !== b.family) p *= .006;
          else { const d = speech(a, b); p *= Math.exp(-((d / .25) ** 2)) * (a.lang === b.lang ? 1 : .45); }
          if (!rSound.chance(p)) continue;
          if (rSound.chance(T.refuse) || !canTake(b, ch.ruleId, year, a)) { ch.no.add(b.id); continue; }
          applyChange(b, ch, year);
        }
      }
    }
  }

  // ---------------------------------------------------------------- new words
  const wordWaves = [], allWords = [], repairs = [];
  const baseHazard = CONCEPTS.map(c => (1 - c.stability) ** 1.35 * (c.compounds.length || c.shifts.length ? 1 : .55));
  const hazardSum = baseHazard.reduce((a, b) => a + b, 0);
  const nearlySame = (v, word, except) => { for (let i = 0; i < N; i++) if (i !== except && v.words[i].word === word) return true; return false; };
  // A word that something was built from or borrowed from this year stays put until the next, so that the sources in a trace are exact.
  const lock = (v, slot, year) => { if (v.lockYear !== year) { v.lockYear = year; v.locked.clear(); } v.locked.add(slot); };
  const isLocked = (v, slot, year) => v.lockYear === year && v.locked.has(slot);
  const rootsInUse = slot => { const s = new Set(); for (const v of V) if (v.family === 'main') s.add(v.words[slot].root); return s.size; };

  // Replace one word in one village and let the novelty travel. Returns the wave, or null if nothing sensible offered itself.
  function innovate(v, slot, year, { why = 'time', loans = true, only = null } = {}) {
    const c = CONCEPTS[slot], cur = v.words[slot], options = [];
    if (isLocked(v, slot, year)) return null;
    for (const x of c.compounds) options.push({ kind: 'compound', x, w: x.note ? 4 : 3 });
    for (const x of c.shifts) options.push({ kind: 'shift', x, w: x.note ? 2.6 : 1.8 });
    options.push({ kind: 'coin', w: options.length ? 1 : 2 });
    if (loans) for (const l of near[v.site]) {
      const u = at[l.to] >= 0 ? V[at[l.to]] : null;
      if (u && u.lang !== v.lang && u.words[slot].root !== cur.root) options.push({ kind: 'loan', u, w: 7 * c.borrow * contact(u, v, l.cost, year) * (u.family === v.family ? 1 : .5) });
    }
    const pool = only ? options.filter(o => only.includes(o.kind)) : options;
    for (let go = 0; go < 4 && pool.length; go++) {
      const o = rWord.weighted(pool, q => q.w);
      if (!o) return null;
      pool.splice(pool.indexOf(o), 1);
      const more = { replaced: cur.word };
      let n = null;
      if (o.kind === 'compound') {
        const a = v.words[SLOT[o.x.parts[0]]], b = v.words[SLOT[o.x.parts[1]]];
        if (a.root === cur.root || b.root === cur.root || a.root === b.root || cur.gloss === o.x.literal || segCount(a.word) + segCount(b.word) > 10) continue;
        const word = compound(a.word, b.word);
        if (syllables(word) > 4 || nearlySame(v, word, slot) || word === cur.word || isRude(word)) continue;
        Object.assign(more, { parts: [{ concept: o.x.parts[0], word: a.word }, { concept: o.x.parts[1], word: b.word }], literal: o.x.literal, gloss: o.x.literal, note: o.x.note });
        for (const p of o.x.parts) lock(v, SLOT[p], year);
        n = node(word, 'r' + rootCount++, 'compound', v.id, year, slot, null, more);
      } else if (o.kind === 'shift') {
        const src = v.words[SLOT[o.x.from]];
        if (src.root === cur.root || src.word === cur.word) continue;
        Object.assign(more, { fromConcept: o.x.from, note: o.x.note, gloss: src.gloss });
        lock(v, SLOT[o.x.from], year);
        n = node(src.word, src.root, 'shift', v.id, year, slot, src, more);
      } else if (o.kind === 'coin') {
        const word = coin(rWord, v.words.slice(0, N).map(q => q.word));
        if (nearlySame(v, word, slot) || word === cur.word) continue;
        n = node(word, 'r' + rootCount++, 'coin', v.id, year, slot, null, more);
      } else {
        const src = o.u.words[slot];
        if (nearlySame(v, src.word, slot)) continue;
        Object.assign(more, { fromVillage: o.u.id, gloss: src.gloss });
        lock(o.u, slot, year);
        n = node(src.word, src.root, 'loan', v.id, year, slot, src, more);
      }
      return startWave(v, slot, n, year, why);
    }
    return null;
  }
  function startWave(v, slot, n, year, why, extra = {}) {
    const w = { slot, root: n.root, kind: n.kind, node: n, origin: v, year, why, old: v.words[slot], until: year + rWord.range(150, 375), has: [[year, v.id, false]], no: new Set(), power: 1, ...extra };
    put(v, slot, n, year);
    v.replaced[slot] = year;
    wordWaves.push(w); allWords.push(w);
    return w;
  }
  function newWords(year) {
    for (const v of V) {
      if (v.founded >= year || !rWord.chance(T.wordRate * (v.family === 'main' ? 1 : .8) * 3)) continue;
      let t = rWord.next() * hazardSum, slot = 0;
      while (slot < N - 1 && (t -= baseHazard[slot]) > 0) slot++;
      // Worn-down words and words that sound like another one are the first to be replaced.
      const len = segCount(v.words[slot].word);
      let push = len <= 2 ? 2.4 : len === 3 ? 1.3 : len >= 7 ? 1.2 : 1;
      if (year - v.replaced[slot] < 700) push *= .1;
      if (v.family === 'main') { const k = rootsInUse(slot); push *= k >= 5 ? .05 : k === 4 ? .35 : k === 3 ? .7 : 1; }
      if (nearlySame(v, v.words[slot].word, slot)) push *= 1.8;
      if (rWord.chance(push / 3)) innovate(v, slot, year);
    }
  }
  function spreadWords(year) {
    for (let k = wordWaves.length - 1; k >= 0; k--) {
      const w = wordWaves[k];
      if (year > w.until) { wordWaves.splice(k, 1); continue; }
      const carriers = w.has.length;
      for (let c = 0; c < carriers; c++) {
        if (w.has[c][0] === year) continue;
        const a = V[w.has[c][1]], src = a.words[w.slot];
        if (src.root !== w.root) continue;                     // gave the word up again
        for (const l of near[a.site]) {
          const b = at[l.to] >= 0 ? V[at[l.to]] : null;
          if (!b || b.founded >= year || w.no.has(b.id) || b.words[w.slot].root === w.root || isLocked(b, w.slot, year)) continue;
          if (w.court && geo[w.origin.site][b.site] > w.court.reach) continue;
          let p = T.wordSpread * w.power * contact(a, b, w.court ? 1 + (l.cost - 1) * .5 : l.cost, year);
          const foreign = a.lang !== b.lang;
          if (a.family !== b.family) p *= w.court ? .3 : .12 * CONCEPTS[w.slot].borrow;
          else { const d = speech(a, b); p *= w.court ? .9 : Math.exp(-((d / .3) ** 2)) * (foreign ? .25 + .6 * CONCEPTS[w.slot].borrow : 1); }
          if (!rWord.chance(p)) continue;
          if ((!w.court && rWord.chance(.15)) || year - b.replaced[w.slot] < 300 || nearlySame(b, src.word, w.slot) && w.kind !== 'shift') { w.no.add(b.id); continue; }
          if (w.court && rWord.chance(.12)) { w.no.add(b.id); continue; }
          takeWord(w, a, b, year, foreign);
        }
      }
    }
  }
  // Within one language the same novelty simply arrives (`same`: the word itself did not change); across languages it is a loan.
  function takeWord(w, a, b, year, foreign) {
    lock(a, w.slot, year);
    const src = a.words[w.slot], o = w.node, more = { replaced: b.words[w.slot].word, gloss: src.gloss };
    if (foreign) more.fromVillage = a.id;
    else Object.assign(more, { same: true, parts: o.parts, literal: o.literal, note: o.note, fromConcept: o.fromConcept, fromVillage: o.fromVillage });
    put(b, w.slot, node(src.word, src.root, foreign ? 'loan' : w.kind, b.id, year, w.slot, src, more), year);
    b.replaced[w.slot] = year;
    w.has.push([year, b.id, foreign]);
  }

  // Two basic words made identical by a sound change: sometimes people cannot live with it.
  function findClashes(v, before, year, ch) {
    const seen = new Map();
    for (let i = 0; i < N; i++) {
      const w = v.words[i].word, j = seen.get(w);
      if (j === undefined) { seen.set(w, i); continue; }
      if (before[i].word === before[j].word || v.words[i].root === v.words[j].root) continue;
      if (!rWord.chance(T.clash)) continue;
      const lose = CONCEPTS[i].stability < CONCEPTS[j].stability ? i : j, keep = lose === i ? j : i;
      repairs.push({ v, lose, keep, year: year + step * (1 + rWord.int(4)), since: year, ch });
    }
  }
  function repair(year) {
    for (let k = repairs.length - 1; k >= 0; k--) {
      const r = repairs[k];
      if (r.year > year) continue;
      repairs.splice(k, 1);
      const { v, lose, keep } = r;
      if (v.words[lose].word !== v.words[keep].word || v.replaced[lose] === year || v.replaced[keep] === year || v.soundYear === year || rootsInUse(lose) >= 5) continue;
      const was = v.words[lose];
      const w = innovate(v, lose, year, { why: 'clash', loans: false });
      if (w) log.push({ kind: 'clash', year, v, keep, lose, was, wave: w });
    }
  }

  // ---------------------------------------------------------------- highland and lowland neighbours
  const dealings = [];
  for (const toHigh of [true, false]) for (let k = 0, n = 5 + rWord.int(3); k < n; k++) dealings.push({ year: rWord.range(450, 2800), toHigh });
  function trade(year) {
    for (let k = dealings.length - 1; k >= 0; k--) {
      const deal = dealings[k];
      if (deal.year > year) continue;
      const pairs = [];
      for (const h of V) if (h.family === 'highland') for (const l of near[h.site]) {
        const m = at[l.to] >= 0 ? V[at[l.to]] : null;
        if (m && m.family === 'main' && m.founded < year) pairs.push({ h, m, w: Math.exp(-.6 * l.cost) });
      }
      if (!pairs.length) { deal.year += 100; continue; }
      dealings.splice(k, 1);
      const { h, m } = rWord.weighted(pairs, p => p.w), from = deal.toHigh ? m : h, to = deal.toHigh ? h : m;
      // Words travel with the things they name: highlanders have the stones, bears and snow, lowlanders the sea, salt and bread.
      const own = deal.toHigh ? HIGH_WANTS : LOW_WANTS;
      const slot = rWord.weighted(CONCEPTS.map((c, i) => i), i => (own[IDS[i]] || .1) * (CONCEPTS[i].borrow + .06) * (to.words[i].root.startsWith(deal.toHigh ? 'm' : 'h') ? 0 : 1) * (year - to.replaced[i] < 400 ? 0 : 1));
      if (slot === undefined) continue;
      const src = from.words[slot];
      if (!src.root.startsWith(deal.toHigh ? 'm' : 'h') || nearlySame(to, src.word, slot) || isLocked(to, slot, year)) { deal.year += 50; dealings.push(deal); continue; }
      lock(from, slot, year);
      startWave(to, slot, node(src.word, src.root, 'loan', to.id, year, slot, src, { replaced: to.words[slot].word, fromVillage: from.id, gloss: src.gloss }), year, 'trade', { power: 1.1 });
    }
  }

  // ---------------------------------------------------------------- courts
  const courts = [{ year: 25 * Math.round(rCourt.range(1000, 1500) / 25) }];
  if (rCourt.chance(.75)) courts.push({ year: 25 * Math.round(rCourt.range(1850, 2350) / 25) });
  function openCourt(k, year) {
    const seats = V.filter(v => v.family === 'main' && v.founded < year - 200 && !(k.last && geo[v.site][k.last.site] < 5));
    const seat = rCourt.weighted(seats, v => near[v.site].reduce((s, l) => s + (at[l.to] >= 0 ? Math.exp(-l.cost) : 0), 0) ** 3);
    if (!seat) return;
    k.v = seat; k.waves = []; k.reach = rCourt.range(5, 8); k.years = 25 * Math.round(rCourt.range(250, 400) / 25);
    const things = rCourt.shuffle(COURT).slice(0, 4 + rCourt.int(2));
    if (!things.includes(SLOT.king)) things[0] = SLOT.king;
    for (const slot of things) {
      const extra = { court: k, power: 1.9, until: year + k.years };
      // A new power renames things: most of its words are fresh, a few are simply its own old ones.
      let w = rCourt.chance(.8) && year - seat.replaced[slot] > 300 ? innovate(seat, slot, year, { why: 'court' }) : null;
      if (w) Object.assign(w, extra);
      else { w = { slot, root: seat.words[slot].root, kind: seat.words[slot].kind, node: seat.words[slot], origin: seat, year, why: 'court', old: null, has: [[year, seat.id, false]], no: new Set(), ...extra }; wordWaves.push(w); }
      k.waves.push(w);
    }
    log.push({ kind: 'court', year, v: seat, court: k });
  }

  // ---------------------------------------------------------------- languages
  const members = l => V.filter(v => v.lang === l);
  const byLand = v => near[v.site].filter(l => l.cost < 3 && l.via !== 'sea' && at[l.to] >= 0 && V[at[l.to]].family === v.family && V[at[l.to]].group === v.group).length;
  // The dozen or so languages the atlas can show: the bar for "a language of its own" moves a little with how many there are.
  const expected = y => 1 + 11 * clamp((y - 550) / 2150, 0, 1);
  function divide(l, year) {
    const m = members(l);
    if (m.length < 2 || (l.parent && year - l.born < 250)) return;
    const alive = langs.filter(x => x.family === l.family && !x.died).length;
    const bar = T.split * (l.family === 'main' ? clamp(1 + .045 * (alive - expected(year)), .8, 1.4) : 1.05 + .35 * (alive - 1));
    // Average-linkage clustering, stopped at the bar. Distance over the ground counts a little, so groups hang together on the map.
    let groups = m.map(v => [v]);
    const D = m.map(a => m.map(b => a === b ? 0 : speech(a, b) + .006 * Math.min(8, geo[a.site][b.site])));
    const size = m.map(() => 1), live = m.map((_, i) => i);
    let top = 0;
    while (live.length > 1) {
      let bi = 0, bj = 1, bd = 9;
      for (let x = 0; x < live.length; x++) for (let y = x + 1; y < live.length; y++) { const d = D[live[x]][live[y]]; if (d < bd) { bd = d; bi = x; bj = y; } }
      if (bd > bar) { top = bd; break; }
      const i = live[bi], j = live[bj];
      for (const k of live) if (k !== i && k !== j) D[i][k] = D[k][i] = (D[i][k] * size[i] + D[j][k] * size[j]) / (size[i] + size[j]);
      groups[i] = groups[i].concat(groups[j]); size[i] += size[j]; live.splice(bj, 1);
    }
    if (!top) return;
    groups = live.map(i => groups[i]).sort((a, b) => b.length - a.length);
    const stands = g => g.length >= 3 || (g.length === 2 && g.every(v => byLand(v) <= 2) && year - Math.max(...g.map(v => v.founded)) > 200) || (g.length === 1 && byLand(g[0]) === 0 && year - g[0].founded > 300);
    let solid = groups.filter(stands);
    if (solid.length < 2) return;
    for (const g of groups) if (!solid.includes(g)) for (const v of g) nearestGroup(v, solid).push(v);
    solid = tidy(solid);
    if (solid.length < 2) return;
    solid.sort((a, b) => b.length - a.length);
    const total = m.length, main = solid[0];
    // If only a small group leaves, the rest go on under the old name. The ancestral language itself must end some day.
    const keeps = main.length / total >= (l.parent || year < 700 ? .62 : .8) && !(l === langs[0] && year > 1300);
    const born = [];
    for (const g of keeps ? solid.slice(1) : solid) { const n = newLang(l.family, l, year); for (const v of g) v.lang = n; born.push({ lang: n, g }); }
    if (!keeps) l.died = year;
    for (const b of born) place(b.lang, b.g);
    if (keeps) place(l, main);
    nameLanguages(born, keeps ? l : null, year);
    log.push({ kind: 'split', year, lang: l, keeps, born, main });
  }
  const linkCost = (v, u) => { const l = near[v.site].find(q => q.to === u.site); return l ? l.cost : 9; };
  function nearestGroup(v, gs) {
    let best = gs[0], bs = 1e9;
    for (const g of gs) { let s = 0, touch = 9; for (const u of g) { s += speech(u, v); touch = Math.min(touch, linkCost(v, u)); } s = s / g.length + .04 * touch; if (s < bs) { bs = s; best = g; } }
    return best;
  }
  // Move stragglers cut off from the body of their group to the group they live among.
  function tidy(gs) {
    for (let round = 0; round < 2; round++) for (const g of gs) {
      const parts = pieces(g);
      for (const p of parts.slice(1)) {
        if (p.length > 2 || p.some(v => v.group !== g[0].group && byLand(v) === 0)) continue;
        const others = gs.filter(o => o !== g && o.length && o.some(u => p.some(v => linkCost(v, u) < 9)));
        if (!others.length) continue;
        const to = nearestGroup(p[0], others);
        for (const v of p) { g.splice(g.indexOf(v), 1); to.push(v); }
      }
    }
    return gs.filter(g => g.length);
  }
  function pieces(g) {
    const left = new Set(g), out = [];
    while (left.size) {
      const start = left.values().next().value, p = [start]; left.delete(start);
      for (let i = 0; i < p.length; i++) for (const l of near[p[i].site]) { const u = at[l.to] >= 0 ? V[at[l.to]] : null; if (u && left.has(u)) { left.delete(u); p.push(u); } }
      out.push(p);
    }
    return out.sort((a, b) => b.length - a.length);
  }
  function place(l, g) {
    l.centre = g.reduce((best, v) => { const s = g.reduce((t, u) => t + geo[v.site][u.site], 0); return !best || s < best.s ? { v, s } : best; }, null).v;
    l.x = g.reduce((t, v) => t + sites[v.site].x, 0) / g.length; l.y = g.reduce((t, v) => t + sites[v.site].y, 0) / g.length;
    l.coastal = g.filter(v => sites[v.site].coastal).length / g.length; l.elev = g.reduce((t, v) => t + sites[v.site].elev, 0) / g.length;
    l.island = g.every(v => near[v.site].every(q => q.via === 'sea'));
  }

  // --- what they are called
  const plainName = w => cap(roman(w).normalize('NFD').replace(/[\u0300\u0301\u0303\u0304\u0306]/g, '').normalize('NFC').replace(/[^a-züöäëï]/gi, ''));
  const taken = [];                                    // {lang, base, name}
  const fits = b => {                                  // easy to read, and not by accident a real people, an English word or worse
    const low = b.toLowerCase();
    return b.length >= 4 && b.length <= 10 && /[aeiouyüöä]/.test(low) && !/[^aeiouyüöäë]{4,}/.test(low) && !/^[^aeiouyüöäë]{3,}/.test(low) && !/(.)\1\1/.test(low) && !AVOID.has(bare(low)) && !isRude(low.split('').join('.'));
  };
  // Very short words, and words that hit something real, get a plain ending. If nothing helps, another word must do.
  const nameFrom = (l, id) => {
    const b = plainName(l.centre.words[SLOT[id]].word), base = [...(b.length < 4 ? [] : [b]), ...dress(b)].find(fits);
    return base ? { base, id, own: bare(b) } : null;
  };
  const alike = (a, b) => { const d = edits(a, b), long = Math.max(a.length, b.length); return d <= 1 || d === 2 && long >= 5 || a.slice(0, 3) === b.slice(0, 3); };
  // A language is called by its own word for "people", or "tongue", or "earth". Sisters whose words still sound the same
  // are told apart by where they live; if a name has been shared out too often already, some other word of theirs must do.
  function nameLanguages(born, keeper, year) {
    for (const { lang } of born) {
      const list = OWN_NAMES.map(id => nameFrom(lang, id)).filter(Boolean), free = c => !taken.some(t => alike(t.own, c.own));
      let pick = list.find(c => OWN_NAMES.indexOf(c.id) < 3 && free(c)), place = false;
      if (!pick) { pick = list.find(c => OWN_NAMES.indexOf(c.id) < 3 && taken.filter(t => alike(t.own, c.own)).length < 3 && taken.filter(t => t.lang.family === lang.family && t.name.includes(' ')).length < 5); place = !!pick; }
      if (!pick) pick = list.find(free);
      if (!pick) { const w = plainName(lang.centre.words[SLOT.people].word); pick = list[0] || { base: dress(w.slice(0, 6)).find(fits) || w.slice(0, 6) + 'ese', own: bare(w), id: 'people' }; place = true; }
      if (place) {
        const rival = taken.filter(t => alike(t.own, pick.own)).map(t => t.lang);
        lang.name = whereabouts(lang, rival[rival.length - 1], w => !taken.some(t => t.name.startsWith(w + ' ') && alike(t.own, pick.own))) + ' ' + pick.base;
      } else lang.name = pick.base;
      lang.namedFor = pick.id;
      taken.push({ lang, own: pick.own, name: lang.name });
    }
  }
  function whereabouts(l, rival, free) {
    const words = [];
    if (l.island) words.push('Island');
    if (l.elev > (rival?.elev ?? .3) + .15) words.push('Upper');
    if (l.coastal > .6 && l.coastal > (rival?.coastal ?? 0) + .25) words.push('Coast');
    const dx = l.x - (rival?.x ?? 500), dy = l.y - (rival?.y ?? 500);
    const ew = dx > 0 ? 'East' : 'West', ns = dy > 0 ? 'South' : 'North';
    words.push(...(Math.abs(dx) > Math.abs(dy) ? [ew, ns] : [ns, ew]), 'Lower', 'Far', 'Middle', 'New', 'Outer', 'Inner');
    return words.find(free) || 'Little';
  }

  // ---------------------------------------------------------------- the three thousand years
  place(langs[0], [home]); { const b = nameFrom(langs[0], 'people') || nameFrom(langs[0], 'tongue') || nameFrom(langs[0], 'earth') || { base: 'Mother', own: 'mother', id: 'people' }; langs[0].name = 'Old ' + b.base; langs[0].namedFor = b.id; taken.push({ lang: langs[0], own: b.own, name: langs[0].name }); }
  place(hLang, V.filter(v => v.family === 'highland')); nameLanguages([{ lang: hLang }], null, 0);
  const strata = [];
  for (let t = 0; t <= TICKS; t++) {
    const year = t * step;
    if (t > 0) {
      while (voyageYears.length && year >= voyageYears[0]) { if (voyage(year)) voyageYears.shift(); else voyageYears[0] += 1e4; }
      settle(year);
      if (t % 2 === 0 && year >= 700 && year <= years - 100) for (const l of langs.slice()) if (!l.died) divide(l, year);
      spreadSound(year); newSound(year);                 // sounds first, words after: the order the lookups rely on
      repair(year); spreadWords(year); newWords(year); trade(year);
      for (const k of courts) if (k.year === year) { k.last = courts.find(q => q.v)?.v; openCourt(k, year); }
    }
    const counts = {};
    for (const v of V) { v.langs[t] = v.lang.id; counts[v.lang.id] = (counts[v.lang.id] || 0) + 1; }
    strata.push({ year, counts });
  }
  arrange(langs);

  // ---------------------------------------------------------------- looking things up
  const tickOf = year => { const t = Math.floor(year / step); return t < 0 ? 0 : t > TICKS ? TICKS : t; };
  function find(v, slot, year) {
    const h = v.hist[slot], y = h.y;
    let lo = 0, hi = y.length - 1;
    if (hi < 0 || year < y[0]) return null;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (y[mid] <= year) lo = mid; else hi = mid - 1; }
    return h.n[lo];
  }
  const wordAt = (id, concept, year) => { const v = V[id], s = SLOT[concept]; return v === undefined || s === undefined ? null : find(v, s, year); };
  const nameAt = (id, year) => V[id] ? find(V[id], NAME, year) : null;
  const langAt = (id, year) => V[id] ? V[id].langs[tickOf(year)] : null;

  function trace(id, concept, year) {
    const steps = [];
    let reached = null;
    for (let n = wordAt(id, concept, year); n; n = n.from) {
      if (n.same) { reached = { village: n.village, year: n.year }; continue; }      // the word came along unchanged; its story is told where it happened
      const s = { year: n.year, village: n.village, word: n.word, prev: n.from ? n.from.word : null, kind: n.kind, concept: IDS[n.slot] };
      if (n.kind === 'sound') { s.ruleId = n.ruleId; s.changeId = n.changeId; }
      if (n.kind === 'loan') s.fromVillage = n.fromVillage;
      if (n.kind === 'shift') s.fromConcept = n.fromConcept;
      if (n.kind === 'compound') { s.parts = n.parts; s.literal = n.literal; if (n.full) s.full = n.full; }
      if (n.note && n.kind !== 'sound') s.note = n.note;
      if (n.replaced && n.kind !== 'sound') s.replaced = n.replaced;
      if (reached) { s.reached = reached; reached = null; }
      steps.push(s);
    }
    return steps.reverse();
  }

  const kin = new Map();
  function relatedness(a, b, year) {
    if (a === b) return 1;
    const t = tickOf(year), key = (a < b ? a * 128 + b : b * 128 + a) * 1000 + t;
    let r = kin.get(key);
    if (r !== undefined) return r;
    let alikeCount = 0, all = 0;
    for (const i of KIN) {
      const x = find(V[a], i, t * step), y = find(V[b], i, t * step);
      if (!x || !y) { kin.set(key, 0); return 0; }
      all++;
      if (x.root === y.root && wordDistance(x, y) < .46) alikeCount++;
    }
    kin.set(key, r = alikeCount / all);
    return r;
  }

  const api = { seed, years, step, proto, villages,
    changes: changes.map(({ id, ruleId, origin, year, spread }) => ({ id, ruleId, origin, year, spread })),
    events: null, languages: null, strata, wordAt, langAt, nameAt, trace, relatedness };
  api.languages = langs.map(l => ({ id: l.id, name: l.name, parent: l.parent ? l.parent.id : null, born: l.born, died: l.died, family: l.family, order: l.order, depth: l.depth, namedFor: l.namedFor }));
  api.events = chronicle({ api, log, allWords, changes, langs, V, sites, near, rng: rTalk, step, years, mainSites });
  return api;
}

// Words for judging whether two villages still understand each other.
const KIN = CONCEPTS.map((c, i) => i).filter(i => CONCEPTS[i].stability >= .6);
const HIGH_WANTS = { sea: 3, fish: 2, salt: 2, bread: 2, horse: 2, road: 2, pot: 2, house: 1, island: 1, king: .6, river: .8, sing: .6, honey: .6 };
const LOW_WANTS = { mountain: 4, stone: 4, snow: 5, bear: 4, wolf: 4, iron: 1.2, cold: 2, honey: 2, milk: 2, cloud: 1.5, sky: .8, salt: .6, sing: 1 };
// Changes that commonly follow one another, because the first leaves behind what the second acts on.
const FEEDS = {
  'voice-stops': ['soften-stops'], 'soften-stops': ['lose-soft'], 'lose-soft': ['merge-vowels', 'glide-between', 'smooth'],
  's-to-h': ['h-loss'], 'x-to-h': ['h-loss'], 'rh-to-h': ['h-loss'], 'h-loss': ['merge-vowels', 'glide-between', 'smooth'],
  'grimm-open': ['grimm-harden', 'x-to-h'], 'grimm-harden': ['voice-hiss'],
  'blur': ['schwa-loss', 'final-vowel'], 'umlaut': ['unround', 'final-vowel', 'blur'], 'final-vowel': ['final-devoice', 'final-cluster', 'final-loss', 'nasal-vowels'],
  'schwa-loss': ['clash-to-double', 'final-cluster', 'nasal-place'], 'syncope': ['clash-to-double', 'nasal-place'], 'clash-to-double': ['degeminate'], 'nt-to-tt': ['degeminate'],
  'a-to-o': ['vowel-shift'], 'vowel-shift': ['smooth', 'length-loss'], 'break-high': ['smooth'], 'l-to-u': ['smooth'], 'u-to-y': ['unround'],
  'k-to-ch': ['ch-to-sh'], 't-to-ch': ['ch-to-sh'], 'k-to-ts': ['ts-to-s'], 't-to-ts': ['ts-to-s'], 'break-mid': ['k-to-ch', 't-to-ch'], 'vowel-to-glide': ['t-to-ch', 'k-to-ch'],
  'nasal-place': ['nd-to-n', 'nasal-vowels'], 'q-to-catch': ['glottal-loss'], 'stress-first': ['syncope', 'final-vowel', 'blur'],
};
const OWN_NAMES = ['people', 'tongue', 'earth', 'man', 'river', 'sea', 'mountain', 'island', 'mother'];
// Real languages and peoples, and a few English words, that an invented name should not hit by accident.
const AVOID = new Set(('latin irish manx tonga maori welsh dutch thai hindi urdu tamil zulu xhosa hausa igbo yoruba basque mari komi ainu inuit sami saami roma romani kurd tatar uzbek pashto farsi malay khmer shan karen akan wolof fula '
  + 'somali oromo tigre masai swahili lingala kongo shona sotho swati navajo hopi zuni cree lakota maya aztec quechua aymara guarani tupi carib finn finnic arab arabic slav slavic serb czech polish danish norse goth gothic saxon frank gaul celt '
  + 'celtic pict scot gael breton punic runic conic tonic sonic cynic italic coptic tunic panic manic ionic satanic tatanic titanic ethnic semitic turkic kannada telugu mande mandan manchu mongol tibet burma korean japan china hebrew persian yemen yeman sikh sikhe sikha '
  + 'iran iraq oman mali niger ghana kenya sudan libya syria india nepal malta samoa hawaii fiji tahiti hitlin aryan toxic comic magic basic music mantra karma satan demon retin satin main rain pain gain hook eric moon rambo alan myer lomp hugh karl omar eden adam ivan juan susan milan japan ethan logan megan ryan sean dean bean mean lean lunar solar cedar vulgar sugar beggar burger '
  + 'fatic fatan fatar basan basin cousin dragon demon lemon melon wagon ocean human roman german mexican cuban cuba peru chile chad mali laos york paris rome bacon satire empire desire vampire').split(' '));

function edits(a, b) {
  let p = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const q = [i];
    for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    p = q;
  }
  return p[b.length];
}
// A name with a plain ending, so that it sits well in an English sentence: all the choices, the favourite one first.
function dress(b) {
  let h = 0; for (const c of b) h = h * 31 + c.codePointAt(0);
  const ends = /[aeiouyüöäë]$/i.test(b) ? ['n', 'n', 'ric', 'r'] : ['ic', 'an', 'ese', 'ar'];
  return ends.map((_, i) => b + ends[(h + i) % 4]);
}
// Cheapest journey between every two sites.
function travelCosts(near) {
  return near.map((_, start) => {
    const d = new Float32Array(near.length).fill(99), done = new Uint8Array(near.length); d[start] = 0;
    for (;;) {
      let u = -1;
      for (let i = 0; i < d.length; i++) if (!done[i] && (u < 0 || d[i] < d[u])) u = i;
      if (u < 0 || d[u] >= 99) break;
      done[u] = 1;
      for (const l of near[u]) if (d[u] + l.cost < d[l.to]) d[l.to] = d[u] + l.cost;
    }
    return d;
  });
}
// Lay the family tree out in a line: daughters around their mother, neighbours on the map next to each other.
function arrange(langs) {
  for (const family of ['main', 'highland']) {
    const tree = langs.filter(l => l.family === family), root = tree[0], leaves = [];
    (function walk(l, side) {
      const kids = l.kids.slice().sort((a, b) => (a.x + a.y * .6) - (b.x + b.y * .6));
      if (l.died) { kids.forEach(k => walk(k)); return; }
      const before = kids.filter(k => k.x + k.y * .6 < l.x + l.y * .6), after = kids.filter(k => !before.includes(k));
      before.forEach(k => walk(k)); leaves.push(l); after.forEach(k => walk(k));
    })(root);
    leaves.forEach((l, i) => { l.order = leaves.length > 1 ? i / (leaves.length - 1) : .5; });
    for (const l of tree.slice().reverse()) if (l.died) l.order = l.kids.reduce((s, k) => s + k.order, 0) / l.kids.length;
  }
}

// ---------------------------------------------------------------- the chronicle
// What people began to do, for each rule: completes "In Karuna people began to ...".
const EFFECT = {
  'voice-stops': 'say B, D and G for P, T and K between vowels', 'soften-stops': 'let B, D and G go soft between vowels', 'lose-soft': 'swallow the soft D and G between vowels',
  'voice-hiss': 'buzz S and F into Z and V between vowels', 'rhotacism': 'say R where an S had stood between vowels', 's-to-h': 'breathe an H where they used to hiss an S',
  'coda-s': 'leave out S before another consonant', 'x-to-h': 'soften the rasping KH to a plain H', 'w-to-v': 'say V for W', 'th-to-t': 'say T and D for the two sounds of TH',
  'ch-to-sh': 'say SH for CH', 'ts-to-s': 'say S for TS', 'h-loss': 'drop every H', 'glottal-loss': 'leave out the catch in the throat', 'final-devoice': 'harden B, D and G at the end of a word',
  'final-iu': 'drop a last I or U', 'final-loss': 'leave off the last consonant of a word', 'final-vowel': 'drop the last vowel of a word', 'syncope': 'swallow the weak vowel in the middle of long words',
  'pretonic-loss': 'swallow a weak vowel at the start of a word', 'schwa-loss': 'drop the faint ə wherever they could', 'final-cluster': 'leave the last sound off words that ended in two consonants',
  'degeminate': 'cut double consonants to single ones', 'r-loss': 'let R fade away after a vowel', 'blur': 'blur weak A, E and O into a faint ə', 'length-loss': 'cut long vowels short',
  'vowel-shift': 'say every long vowel with the mouth a little more closed', 'break-high': 'break long I into AI and long U into AU', 'a-to-o': 'round long A into long O',
  'smooth': 'smooth AI and AU into long E and O', 'u-to-y': 'say U at the front of the mouth, as Ü', 'unround': 'say Ü and Ö without rounding the lips', 'umlaut': 'lean a vowel forward when an I was coming',
  'raise-before-i': 'close E and O a little when an I was coming', 'open-short': 'open short I and U into E and O', 'break-mid': 'slip a glide in front of stressed E and O',
  'merge-vowels': 'run two meeting vowels together into one long one', 'l-to-u': 'say U for an L that closed a syllable', 'k-to-ch': 'say CH for K before I and E', 'k-to-ts': 'say TS for K before I and E',
  't-to-ch': 'soften T, D and S before I', 'n-to-ny': 'soften N and L before I', 'grimm-open': 'say F, TH and KH for P, T and K', 'grimm-harden': 'say P, T and K for B, D and G',
  't-to-ts': 'sharpen T into TS at the start of a word', 'kw-to-p': 'say P for KW', 'kw-to-k': 'say a plain K for KW', 'q-to-k': 'say K for the deep Q', 'q-to-catch': 'swallow the deep Q, so that only a catch in the throat was left',
  'lh-to-l': 'say a plain L for the breathy LH', 'rh-to-h': 'thin the throaty RH out to H', 'nasal-vowels': 'say a vowel through the nose instead of the N that followed it',
  'nasal-place': 'say N in the same place as the consonant after it', 'nd-to-n': 'leave out B, D and G after M and N', 'nt-to-tt': 'say long PP, TT and KK for MP, NT and NK',
  'e-before-s': 'put an E in front of words that began with S and another consonant', 'echo-vowel': 'split L and R from the next consonant with an echo of the vowel',
  'glide-between': 'slip a Y or a W between two vowels', 'vowel-to-glide': 'squeeze I and U into Y and W before another vowel', 'metathesis': 'move L and R in front of the vowel',
  'clash-to-double': 'say two clashing consonants as one long one', 'stress-first': 'put the beat on the first syllable of every word', 'tone-birth': 'sing the first vowel of a word high or low, where the first consonant used to tell words apart',
};

const FEW = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const num = n => FEW[n] ?? String(n);
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy'];
const TEENS = ['thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const spelled = n => FEW[n] ?? TEENS[n - 13] ?? TENS[Math.floor(n / 10)] + (n % 10 ? '-' + FEW[n % 10] : '');      // for the start of a sentence
const Vil = n => cap(spelled(n)) + (n === 1 ? ' village' : ' villages');
const vil = n => n === 1 ? 'one village' : num(n) + ' villages';
const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
const GROUND = { coast: 'on the coast', river: 'by the river', highland: 'up in the hills', forest: 'at the edge of the forest', plain: 'on open ground' };

// Turn the raw log into prose. Every form quoted is looked up again through the public functions, never remembered.
function chronicle({ api, log, allWords, changes, langs, V, sites, near, rng: r, step, years, mainSites }) {
  const out = [];
  const gloss = slot => CONCEPTS[slot].gloss;
  const langOf = (v, y) => langs.find(l => l.id === api.langAt(v.id, y));
  // One event under construction. Its first village is where it happened. `quotes` lists each form in the text with the place, meaning and year it belongs to.
  function draft(kind, year, vs, more = {}) {
    const e = { year, kind, villages: [...new Set(vs.map(v => v.id))], ...more, text: '', quotes: [] };
    const quote = (v, concept, y) => { const form = roman(api.wordAt(v.id, concept, y).word); e.quotes.push({ form, village: v.id, concept, year: y }); return form; };
    return { e, W: (v, slot, y = year) => quote(v, IDS[slot], y), P: (v, y = year) => { const c = cap(quote(v, '@name', y)); e.quotes[e.quotes.length - 1].form = c; return c; },
      G: v => `"${api.nameAt(v.id, year).gloss}"` };
  }
  // Sentence patterns are dealt like cards: none returns before all have been used.
  const decks = new Map();
  const deal = (name, patterns) => { let d = decks.get(name); if (!d || !d.length) decks.set(name, d = r.shuffle(patterns.map((_, i) => i))); return patterns[d.pop()]; };
  const finish = (d, text) => {
    const seen = new Set();
    d.e.text = text;                                   // a pattern need not use every form that was looked up for it
    d.e.quotes = d.e.quotes.filter(q => { const k = q.form + q.concept + q.village + q.year; return text.includes(q.form) && !seen.has(k) && seen.add(k); });
    out.push(d.e);
  };
  // Best first, but never crowded into one stretch of time.
  function choose(items, max, perWindow, window, score, bar = 0) {
    const chosen = [], room = new Map();
    for (const x of items.map(x => ({ x, s: score(x) })).filter(q => q.s > bar).sort((a, b) => b.s - a.s)) {
      if (chosen.length >= max) break;
      const k = Math.floor(x.x.year / window);
      if ((room.get(k) || 0) >= perWindow) continue;
      room.set(k, (room.get(k) || 0) + 1); chosen.push(x.x);
    }
    return chosen;
  }

  // --- arrivals
  for (const x of log.filter(x => x.kind === 'arrive')) {
    const d = draft('arrive', 0, x.high ? V.filter(v => v.family === 'highland' && v.founded === 0) : [x.v], { language: x.v.langs[0] });
    const name = langs.find(l => l.id === x.v.langs[0]).name;
    if (!x.high) finish(d, `One village stood ${GROUND[sites[x.v.site].feature]}: ${d.P(x.v)}, ${d.G(x.v)}. Everyone who spoke ${name} could hear everyone else. Their word for "people" was ${d.W(x.v, SLOT.people)}.`);
    else finish(d, `The mountains were not empty. ${Vil(d.e.villages.length)} already stood there, and nobody remembered a time before them. They spoke ${name}, a language with no known relatives: "water" was ${d.W(x.v, SLOT.water)}, where the lowlanders said ${d.W(V[0], SLOT.water)}.`);
  }

  // --- settling: daughters of one village within a century are told together
  const settled = log.filter(x => x.kind === 'settle'), bunches = [];
  for (const x of settled) {
    const b = bunches.find(b => b.from === x.from && x.year - b.first <= 75);
    if (b) { b.all.push(x); b.year = x.year; } else bunches.push({ from: x.from, first: x.year, year: x.year, all: [x] });
  }
  const last = settled[settled.length - 1], lastBunch = bunches.find(b => b.all.includes(last));
  for (const b of choose(bunches, 19, 2, 150, b => b === lastBunch ? 99 : b.first < 200 ? 50 : b.all.length * 2 + (b.all[0].cost > 2.4 ? 2 : 0) + r.next())) {
    const d = draft('settle', b.year, [...b.all.map(x => x.v).reverse(), b.from]), x = b.all[0], s = sites[x.v.site], A = d.P(b.from);
    const named = x => `${d.P(x.v)}, ${d.G(x.v)}`;
    if (b === lastBunch && b.all.length === 1) finish(d, `People from ${A} founded ${named(x)}. ${V.filter(v => v.founded <= b.year && v.family === 'main').length >= mainSites ? 'It was the last free place in the lowlands: every valley now had its village.' : 'It was the last village to be founded.'}`);
    else if (b.all.length > 1) finish(d, deal('settleMany', [
      () => `${A} had grown crowded. Within a lifetime its people had built ${list(b.all.map(x => d.P(x.v)))}.`,
      () => `${Vil(b.all.length)} grew out of ${A}: ${list(b.all.map(x => `${d.P(x.v)} (${d.G(x.v)})`))}.`,
      () => `Young families left ${A} for new ground and founded ${list(b.all.map(x => d.P(x.v)))}.`,
    ])());
    else if (x.via === 'sea') finish(d, deal('settleSea', [
      () => `Fishing families from ${A} rowed over to a new shore and stayed. They called the place ${named(x)}.`,
      () => `${named(x)}, was founded by boat from ${A}.`,
    ])());
    else if (x.cost > 2.4) finish(d, deal('settleHard', [
      () => `The way was long and steep, but a few households from ${A} crossed it and founded ${named(x)}.`,
      () => `Beyond the high ground, people from ${A} founded ${named(x)}.`,
    ])());
    else finish(d, deal('settleOne', [
      () => `Families from ${A} cleared land ${GROUND[s.feature]} and called the place ${named(x)}.`,
      () => `${named(x)}, was founded ${GROUND[s.feature]} by people from ${A}.`,
      () => `A new village stood ${GROUND[s.feature]}: ${named(x)}. Its founders had walked there from ${A}.`,
      () => `${A} sent out a daughter village, ${named(x)}. Both still spoke ${langOf(x.v, b.year).name}.`,
    ])());
  }

  // --- voyages
  for (const x of log.filter(x => x.kind === 'voyage')) {
    const d = draft('voyage', x.year, [x.v, x.from]), heirs = V.filter(v => v.group === x.v.group).length, TICKS_OF = years / step;
    const hv = V.filter(v => v.group === x.v.group), tongues = new Set(hv.map(v => v.langs[TICKS_OF])), own = V.every(v => v.group === x.v.group || !tongues.has(v.langs[TICKS_OF]));
    const later = !own ? (heirs > 1 ? ` In time ${vil(heirs)} would trace their beginnings to it.` : '') : heirs === 1 ? ' In time it would speak a language of its own.'
      : ` In time the ${num(heirs)} villages that grew from it would speak ${tongues.size === 1 ? 'a language' : num(tongues.size) + ' languages'} of their own.`;
    finish(d, (x.bySea ? deal('sea', [
      () => `A few boats left ${d.P(x.from)} and did not come back. Their crews had landed far along the coast and built ${d.P(x.v)}, ${d.G(x.v)}.`,
      () => `After a bad winter part of ${d.P(x.from)} took to the sea. They came ashore a long way off, at a place they called ${d.P(x.v)}, ${d.G(x.v)}.`,
      () => `Boats from ${d.P(x.from)} were carried past every shore they knew. The people on board founded ${d.P(x.v)}, ${d.G(x.v)}.`,
    ]) : deal('land', [
      () => `A band of families left ${d.P(x.from)}, walked for a whole season and settled far from anyone they knew. They named the place ${d.P(x.v)}, ${d.G(x.v)}.`,
      () => `Some of the people of ${d.P(x.from)} went over the mountains and stayed there. Their new village was ${d.P(x.v)}, ${d.G(x.v)}.`,
    ]))() + later);
  }

  // --- sound changes that travelled
  const told = new Map();
  const big = choose(changes.filter(c => c.spread.length >= 5), 24, 2, 125, c => c.spread.length + r.next() * 3);
  for (const c of big.sort((a, b) => a.year - b.year)) {
    const v = V[c.origin], y = c.year, before = y - step;
    // The clearest example: a short, basic word that visibly changed here and still had that form at the end of the year.
    let best = null, bs = -1e9;
    for (let i = 0; i < N; i++) {
      const a = api.wordAt(v.id, IDS[i], before), b = api.wordAt(v.id, IDS[i], y);
      if (!a || b.kind !== 'sound' || b.changeId !== c.id || b.from !== a) continue;
      const ra = roman(a.word), rb = roman(b.word);
      if (ra === rb) continue;
      const s = CONCEPTS[i].stability * 2 - Math.abs(ra.length - 5) * .3 + (told.has(i) ? -2 * told.get(i) : 0) + (/^[a-z]+$/.test(ra + rb) ? .8 : 0) + edits(ra, rb) * .2;
      if (s > bs) { bs = s; best = i; }
    }
    if (best === null) continue;
    told.set(best, (told.get(best) || 0) + 1);
    const d = draft('sound', y, c.spread.map(s => V[s[1]]), { changeId: c.id, concept: IDS[best], language: v.langs[y / step] });
    const X = d.P(v), a = d.W(v, best, before), b = d.W(v, best), g = `"${gloss(best)}"`, m = c.spread.length, span = c.spread[m - 1][0] - y;
    const eff = EFFECT[c.ruleId], reach = deal('reach', [
      () => `In ${span} years it reached ${vil(m)}.`,
      () => `By ${y + span} it was heard in ${vil(m)}.`,
      () => `The habit passed from village to village until ${num(m)} of them shared it.`,
      () => `${Vil(m)} took it up within ${span} years.`,
    ])();
    if (!eff) finish(d, `A new way of speaking began in ${X}. ${RULE[c.ruleId].plain} So ${a}, ${g}, became ${b}. ${reach}`);
    else finish(d, deal('sound', [
      () => `In ${X} people began to ${eff}: ${a}, ${g}, became ${b}. ${reach}`,
      () => `The young people of ${X} began to ${eff}. Their grandparents had said ${a} for ${g}; they said ${b}. ${reach}`,
      () => `It was in ${X} that people first began to ${eff}. What had been ${a}, ${g}, was now ${b}. ${reach}`,
      () => `Around ${X} speakers started to ${eff}, so that ${a}, ${g}, turned into ${b}. ${reach}`,
    ])());
  }

  // --- languages parting
  const apart = (a, b, y) => {                         // a shared word that shows the difference best
    let best = null, bs = -1;
    for (const i of KIN) {
      const p = api.wordAt(a.id, IDS[i], y), q = api.wordAt(b.id, IDS[i], y), rp = roman(p.word), rq = roman(q.word);
      if (p.root !== q.root || rp === rq) continue;
      const s = distance(p.word, q.word) * (told.has(i) ? .8 : 1);
      if (s < .6 && s > bs) { bs = s; best = i; }
    }
    return best;
  };
  for (const x of log.filter(x => x.kind === 'split')) {
    const y = x.year, parts = x.keeps ? [{ lang: x.lang, g: x.main }, ...x.born] : x.born, A = parts[0], B = parts[1];
    const va = capital(A), vb = capital(B), i = apart(va, vb, y);
    const d = draft('split', y, [x.keeps ? vb : va, ...x.born.flatMap(p => p.g)], { language: x.keeps ? B.lang.id : x.lang.id, languages: parts.map(p => p.lang.id) });
    if (i !== null) { d.e.concept = IDS[i]; told.set(i, (told.get(i) || 0) + 1); }
    const show = i === null ? '' : deal('show', [
      () => ` For "${gloss(i)}" people in ${d.P(va)} said ${d.W(va, i)}, people in ${d.P(vb)} said ${d.W(vb, i)}.`,
      () => ` The same old word for "${gloss(i)}" was ${d.W(va, i)} in ${d.P(va)} and ${d.W(vb, i)} in ${d.P(vb)}.`,
      () => ` "${cap(gloss(i))}" was now ${d.W(va, i)} in ${d.P(va)} but ${d.W(vb, i)} in ${d.P(vb)}.`,
    ])();
    if (x.keeps) {
      const gone = x.born.map(p => p.lang.name), k = B.g.length;
      finish(d, (x.born.length > 1 ? `${list(gone)} broke away from ${x.lang.name}.` : k === 1 ? deal('leave1', [
        () => `Alone for so long, ${d.P(vb)} no longer spoke ${x.lang.name}. Its speech had become a language of its own, ${gone[0]}.`,
        () => `A trader from the rest of the ${x.lang.name} country could no longer follow a conversation in ${d.P(vb)}. ${gone[0]} was now a separate language.`,
      ])() : deal('leave', [
        () => `${Vil(k)} around ${d.P(vb)} had drifted too far from the rest of ${x.lang.name}. What they spoke was now a language of its own, ${gone[0]}.`,
        () => `One end of the ${x.lang.name} country went its own way: in ${d.P(vb)} and ${k === 2 ? 'the village next to it' : num(k - 1) + ' villages near it'} people now spoke ${gone[0]}.`,
        () => `${gone[0]} parted from ${x.lang.name}. It was spoken in ${vil(k)}, ${d.P(vb)} among them.`,
      ])()) + show);
    } else {
      const names = parts.map(p => p.lang.name);
      finish(d, deal('part', [
        () => `Nobody had noticed the day it happened, but ${x.lang.name} was no longer one language. ${cap(num(parts.length))} had come out of it: ${list(names)}.`,
        () => `The two ends of the ${x.lang.name} country could no longer follow each other. From now on there were ${num(parts.length)} languages, ${list(names)}.`,
        () => `${x.lang.name} came apart into ${list(names)}.`,
      ])() + show);
    }
  }
  function capital(p) { const y = V[0] && p.lang.born; return p.g.find(v => v === p.lang.centre) || p.g[0]; }

  // --- words
  const reachOf = w => w.has.length, foreign = w => w.has.filter(h => h[2]).length;
  const intact = w => { const n = api.wordAt(w.origin.id, IDS[w.slot], w.year); return n === w.node && w.old && api.wordAt(w.origin.id, IDS[w.slot], w.year - step) === w.old; };
  const ordinary = allWords.filter(w => w.why === 'time' || w.why === 'trade').filter(intact), seen = new Map();
  const fresh = w => { const k = w.slot + w.kind; seen.set(k, (seen.get(k) || 0) + 1); return seen.get(k) === 1; };
  const wordScore = w => Math.min(12, reachOf(w)) + (w.node.note ? 5 : 0) + foreign(w) + r.next() * 3;
  const spreadLine = (d, w) => {
    const m = reachOf(w), f = foreign(w);
    if (m === 1) return '';
    return ' ' + deal('spread', [
      () => `${Vil(m - 1)} nearby took it over.`,
      () => `It spread to ${vil(m - 1)} more.`,
      () => `Within ${w.has[m - 1][0] - w.year || step} years ${vil(m)} said it.`,
    ])() + (f > 1 && w.kind !== 'loan' ? ' ' + deal('abroad', [() => `${cap(spelled(f))} of them spoke another language and borrowed it.`, () => `It crossed a language border on the way.`, () => `${f === 1 ? 'One was' : cap(spelled(f)) + ' were'} foreign in speech.`])() : '');
  };
  const pickWords = (kind, max) => choose(ordinary.filter(w => w.kind === kind), max * 2, 2, 150, wordScore, 3).filter(fresh).slice(0, max);
  const mention = (kind, w, vs) => draft(kind, w.year, vs, { concept: IDS[w.slot], language: w.origin.langs[w.year / step], ...(w.node.note ? { note: w.node.note } : {}) });
  for (const w of pickWords('compound', 14)) {
    const d = mention('compound', w, w.has.map(h => V[h[1]])), X = d.P(w.origin), g = `"${gloss(w.slot)}"`, lit = `"${w.node.literal}"`, now = d.W(w.origin, w.slot), old = d.W(w.origin, w.slot, w.year - step);
    finish(d, deal('compound', [
      () => `In ${X} the old word for ${g}, ${old}, gave way to ${now}, literally ${lit}.`,
      () => `People in ${X} stopped saying ${old} for ${g} and said ${now}, ${lit}.`,
      () => `A new word for ${g} was made in ${X} out of two old ones: ${now}, ${lit}.`,
      () => `${X} had a new name for ${g}: ${now}, ${lit}. Before that it had been ${old}.`,
    ])() + spreadLine(d, w));
  }
  for (const w of pickWords('shift', 9)) {
    const d = mention('shift', w, w.has.map(h => V[h[1]])), from = SLOT[w.node.fromConcept], X = d.P(w.origin), now = d.W(w.origin, w.slot), old = d.W(w.origin, w.slot, w.year - step), src = d.W(w.origin, from), a = `"${gloss(from)}"`, g = `"${gloss(w.slot)}"`;
    finish(d, deal('shift', [
      () => `In ${X} the word for ${a}, ${src}, came to mean ${g} as well. The old word ${old} was forgotten there.`,
      () => `People in ${X} began to use ${src}, ${a}, for ${g} too, and ${old} fell silent.`,
      () => `One word took over the work of two in ${X}: ${src} had meant only ${a}, now it also meant ${g}.`,
    ])() + spreadLine(d, w));
  }
  for (const w of pickWords('coin', 6)) {
    const d = mention('coin', w, w.has.map(h => V[h[1]])), X = d.P(w.origin), now = d.W(w.origin, w.slot), old = d.W(w.origin, w.slot, w.year - step), g = `"${gloss(w.slot)}"`;
    finish(d, deal('coin', [
      () => `Nobody knows who first said ${now} for ${g}, but it was in ${X}, and ${old} fell out of use.`,
      () => `A word out of nowhere: in ${X} children said ${now} for ${g}, and when they grew up nobody said ${old} any more.`,
      () => `${X} gave up ${old}, its old word for ${g}. The new one was ${now}, and no one could say where it came from.`,
    ])() + spreadLine(d, w));
  }
  // Borrowing: loans that began one, and native words that crossed a language border on their way.
  for (const w of choose(ordinary.filter(w => w.kind === 'loan'), 26, 2, 150, w => wordScore(w) + (w.why === 'trade' ? 4 : 0) + CONCEPTS[w.slot].borrow * 3).filter(fresh).slice(0, 12)) {
    const z = V[w.node.fromVillage], d = mention('loan', w, [w.origin, z, ...w.has.map(h => V[h[1]])]), g = `"${gloss(w.slot)}"`;
    if (api.wordAt(z.id, IDS[w.slot], w.year).word !== w.node.word) continue;
    const X = d.P(w.origin), Z = d.P(z), now = d.W(w.origin, w.slot), old = d.W(w.origin, w.slot, w.year - step), L = langOf(z, w.year).name;
    const high = z.family !== w.origin.family;
    finish(d, (high ? deal('loanHigh', [
      () => z.family === 'highland' ? `Mountain people from ${Z} came down to trade in ${X}. They left behind their word for ${g}, ${now}.` : `Traders from the lowland village of ${Z} climbed up to ${X}. Their word for ${g}, ${now}, stayed there.`,
      () => `${X} borrowed ${now}, ${g}, from ${Z}, although the two spoke languages that had nothing in common. The old word had been ${old}.`,
      () => `The ${L} word for ${g}, ${now}, crossed from ${Z} to ${X}, from one family of languages into the other.`,
    ]) : deal('loan', [
      () => `${X} took over the word its neighbours in ${Z} used for ${g}: ${now}. Its own ${old} disappeared.`,
      () => `From ${Z}, where people spoke ${L}, the word ${now}, ${g}, came to ${X}.`,
      () => `People in ${X} heard ${now} for ${g} so often from the ${L} speakers of ${Z} that they dropped their own ${old}.`,
    ]))() + spreadLine(d, w));
  }

  // --- homophones repaired
  const clashes = log.filter(x => x.kind === 'clash').filter(x => {
    const p = x.year - step, a = api.wordAt(x.v.id, IDS[x.lose], p), b = api.wordAt(x.v.id, IDS[x.keep], p);
    return a && b && a.word === b.word && intact(x.wave);
  });
  for (const x of choose(clashes, 9, 1, 100, x => 5 + reachOf(x.wave) + r.next() * 3 + (x.wave.kind === 'coin' ? -3 : 0))) {
    const w = x.wave, p = x.year - step, d = draft('clash', x.year, w.has.map(h => V[h[1]]), { concept: IDS[x.lose], ...(w.node.note ? { note: w.node.note } : {}) });
    const X = d.P(x.v), same = d.W(x.v, x.lose, p); d.W(x.v, x.keep, p);
    const now = d.W(x.v, x.lose), a = `"${gloss(x.keep)}"`, g = `"${gloss(x.lose)}"`;
    const how = w.kind === 'compound' ? `${now}, "${w.node.literal}", for ${g}` : w.kind === 'shift' ? `${now}, their word for "${CONCEPTS[SLOT[w.node.fromConcept]].gloss}", for ${g} as well` : `${now}, a new word, for ${g}`;
    finish(d, deal('clash', [
      () => `In ${X}, ${a} and ${g} had both become ${same}. Speakers began to say ${how}.`,
      () => `Sound changes had left ${X} with one word, ${same}, for both ${a} and ${g}. To be understood, people started to say ${how}.`,
      () => `Did ${same} mean ${a} or ${g}? In ${X} it had come to mean both. The trouble ended when people said ${how}.`,
    ])() + spreadLine(d, w));
  }

  // --- courts
  for (const x of log.filter(x => x.kind === 'court')) {
    const k = x.court, y = x.year, d = draft('court', y, [x.v, ...k.waves.flatMap(w => w.has.map(h => V[h[1]]))], { language: x.v.langs[y / step] });
    const X = d.P(x.v), top = k.waves.filter(w => reachOf(w) > 1).sort((a, b) => reachOf(b) - reachOf(a)).slice(0, 3), far = new Set(k.waves.flatMap(w => w.has.map(h => h[1]))), other = new Set(k.waves.flatMap(w => w.has.filter(h => h[2]).map(h => h[1])));
    const words = top.map(w => `${d.W(x.v, w.slot)} (${gloss(w.slot)})`);
    if (top.length) d.e.concept = IDS[top[0].slot];
    finish(d, deal('court', [
      () => `${X} became the seat of a powerful house and stayed so for ${k.years} years.`,
      () => `For ${k.years} years the lords of ${X} took tolls on every road around them.`,
    ])() + (words.length ? ` With their messengers went their words: ${list(words)} were heard in ${vil(far.size - 1)} beyond its walls${other.size ? `, ${num(other.size)} of them foreign in speech` : ''}.` : ''));
  }

  const rank = { arrive: 0, settle: 1, voyage: 2, split: 3, court: 4 };
  return out.sort((a, b) => a.year - b.year || (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9));
}
