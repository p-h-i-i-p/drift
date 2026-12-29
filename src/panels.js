// The four views beside the map: this word, this language, the chronicle, the puzzle.
// Reads the history, never changes it. All text from data goes in through textContent.
import { CONCEPT } from './concepts.js';
import { languageColour, originColour } from './theme.js';
import { originRanks } from './mapview.js';
import { RULE, align, ipa, roman } from './phon.js';
import { explain, letters, makePuzzle, spell } from './puzzle.js';

// ---------- small DOM helper ----------
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'on') for (const [type, fn] of Object.entries(v)) el.addEventListener(type, fn);
    else if (k === 'style') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(3).filter(k => k != null && k !== false));
  return el;
}
const SVG = 'http://www.w3.org/2000/svg';
export function icon(name) {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('width', 22); s.setAttribute('height', 22);
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', { hear: 'M3 9.5v5h4l5.5 4.5V5L7 9.5zM15.5 8.6a4.8 4.8 0 0 1 0 6.8M18.2 5.8a8.8 8.8 0 0 1 0 12.4' }[name]);
  p.setAttribute('fill', 'none'); p.setAttribute('stroke', 'currentColor'); p.setAttribute('stroke-width', '1.8'); p.setAttribute('stroke-linejoin', 'round'); p.setAttribute('stroke-linecap', 'round');
  s.append(p);
  return s;
}

// ---------- facts, worked out from the history ----------
export const capital = s => s.replace(/^./u, c => c.toLocaleUpperCase('en'));
const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const count = n => NUMBERS[n] ?? String(n);
const plural = (n, one, many = one + 's') => `${count(n)} ${n === 1 ? one : many}`;

export function createFacts(history) {
  const langs = new Map(history.languages.map(l => [l.id, l]));
  const step = y => Math.floor(y / history.step) * history.step;
  const memo = new Map();
  // Remember results per step of the simulation; forget them when the reader has moved far in time.
  const once = (key, fn) => { if (!memo.has(key)) { if (memo.size > 600) memo.clear(); memo.set(key, fn()); } return memo.get(key); };
  const f = {
    step, history,
    village: id => history.villages[id],
    language: id => langs.get(id),
    // Before a village is founded its people live in the village they later leave: follow them back.
    home(id, year) { let v = history.villages[id]; while (v && v.founded > year && v.parent != null) v = history.villages[v.parent]; return v && v.founded <= year ? v.id : null; },
    langOf(id, year) { return langs.get(history.langAt(id, year)); },
    placeName(id, year) { const v = history.villages[id]; const n = history.nameAt(id, Math.max(year, v.founded)); return n ? capital(roman(n.word)) : 'This village'; },
    // languages spoken in a year, each with its villages
    spoken(year) {
      return once('spoken' + step(year), () => {
        const out = new Map();
        for (const v of history.villages) {
          if (v.founded > year) continue;
          const id = history.langAt(v.id, year);
          if (id == null) continue;
          if (!out.has(id)) out.set(id, []);
          out.get(id).push(v.id);
        }
        return out;
      });
    },
    // the village of another language that lies nearest to this one
    nearestSpeaker(langId, from, year) {
      const a = history.villages[from];
      return f.spoken(year).get(langId).reduce((best, id) => {
        const b = history.villages[id], d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
        return !best || d < best.d ? { id, d } : best;
      }, null).id;
    },
    // all other languages of the year, closest relatives first
    relatives(from, year) {
      return once(`rel${from}/${step(year)}`, () => {
        const own = history.langAt(from, year), out = [];
        for (const lang of f.spoken(year).keys()) {
          if (lang === own) continue;
          const village = f.nearestSpeaker(lang, from, year);
          out.push({ language: langs.get(lang), village, share: history.relatedness(from, village, year) });
        }
        return out.sort((a, b) => b.share - a.share);
      });
    },
    ancestors(lang) { const out = [lang]; while (out[0].parent != null) out.unshift(langs.get(out[0].parent)); return out; },
    // every sound law that shaped the speech of this village, with one word it changed
    laws(from, year) {
      return once(`laws${from}/${step(year)}`, () => {
        const seen = new Map();
        for (const concept of Object.keys(CONCEPT)) {
          for (const s of history.trace(from, concept, year)) {
            if (s.kind !== 'sound' || !s.ruleId) continue;
            const key = s.changeId ?? `${s.ruleId}/${s.year}`, had = seen.get(key);
            // Short everyday words make the clearest examples.
            if (!had || s.word.length < had.word.length) seen.set(key, { key, ruleId: s.ruleId, year: s.year, prev: s.prev, word: s.word, concept });
          }
        }
        return [...seen.values()].sort((a, b) => a.year - b.year);
      });
    },
  };
  return f;
}

// A word with its changed sounds marked and its lost sounds struck through.
function markedWord(prev, word, script) {
  const now = letters(word, script), old = prev && letters(prev, script);
  if (!prev || !now || !old) return [spell(word, script)];
  const out = []; let ia = 0, ib = 0, run = null;
  const push = (tag, text) => {
    if (!text) return;
    if (run && run.tag === tag) run.text += text; else out.push(run = { tag, text });
  };
  for (const [a, b, changed] of align(prev, word)) {
    const was = a == null ? null : old[ia++], is = b == null ? null : now[ib++];
    if (is == null) push('s', was); else push(changed ? 'mark' : '', is);
  }
  return out.map(p => (p.tag ? h(p.tag, null, p.text) : p.text));
}

const GROUPS = [
  { id: 'all', label: 'Everything', kinds: null },
  { id: 'sound', label: 'Sounds', kinds: ['sound', 'clash'] },
  { id: 'word', label: 'Words', kinds: ['coin', 'compound', 'shift', 'loan'] },
  { id: 'people', label: 'Peoples', kinds: ['arrive', 'settle', 'voyage', 'split', 'court'] },
];
const VIEWS = ['word', 'language', 'chronicle', 'puzzle'];

// ---------- the panel ----------
export function createPanels({ panel, tabs, scroller, state, set, say, hush }) {
  let facts = null, theme = null, signature = '', older = 0, token = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const wide = matchMedia('(min-width: 1000px)');
  const apple = typeof navigator !== 'undefined' && (/iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));      // their silent switch mutes the page
  const script = () => state.script;
  const tint = lang => {
    const black = lang?.family === 'highland';
    return { '--tint': languageColour(lang, theme), '--tint-ink': black ? theme.isolateWord : theme.word };
  };
  // The colour a word has on the map right now: its language, or its origin if the map is coloured that way.
  const wordTint = (lang, root, ranks) => (ranks ? { '--tint': originColour(ranks.get(root) ?? 0, theme), '--tint-ink': theme.word } : tint(lang));
  const swatch = (lang, style = tint(lang)) => h('span', { class: 'swatch', style, 'aria-hidden': 'true' });

  // Bring a row into view inside whatever scrolls, moving no more than needed.
  function reveal(el, block = 'nearest') { el.scrollIntoView({ block, behavior: reduced.matches ? 'auto' : 'smooth' }); }
  function toPanelTop() {
    if (wide.matches) scroller.scrollTo({ top: 0 });
    else if (tabs.getBoundingClientRect().top < 0) tabs.scrollIntoView({ block: 'start', behavior: reduced.matches ? 'auto' : 'smooth' });
  }
  const pickVillage = id => { set({ village: id }); toPanelTop(); };

  // ----- this word -----
  function wordView() {
    const { history } = facts, { village, concept, year } = state;
    const home = facts.home(village, year);
    if (home == null) return empty('Nobody lives here yet. Move the red line to the right, or tap another village.');
    const lang = facts.langOf(home, year), steps = history.trace(home, concept, year), node = history.wordAt(home, concept, year);
    if (!node || !steps.length) return empty('There is no word to show for this moment.');
    const cousins = facts.relatives(home, year).map(r => ({ ...r, node: history.wordAt(r.village, concept, year) })).filter(r => r.node);
    // the near ones first, but always leave room for words of another origin
    const same = cousins.filter(c => c.node.root === node.root), other = cousins.filter(c => c.node.root !== node.root);
    const shown = [...same.slice(0, 8 - Math.min(3, other.length)), ...other.slice(0, 8 - Math.min(same.length, 5))].slice(0, 8);
    const place = facts.placeName(home, year), gloss = CONCEPT[concept].gloss;
    const ranks = state.colour === 'origin' ? originRanks(history, concept, year) : null, own = wordTint(lang, node.root, ranks);

    const sig = JSON.stringify(['word', village, home, concept, script(), theme.name, lang.id, place, node.word, steps.length, steps[steps.length - 1].year, shown.map(c => [c.village, c.node.word, c.language.id]), ranks && [...ranks]]);
    return { sig, build: () => [hero(), late(), journey(), kin()] };

    function hero() {
      const name = history.nameAt(home, year);
      return h('section', { class: 'hero', style: own },
        h('p', { class: 'hero-place' }, h('strong', null, place), ` speaks ${lang.name}`, name?.gloss ? h('span', { class: 'hero-name' }, `. The village’s name once meant “${name.gloss}”.`) : '.'),
        h('div', { class: 'hero-main' },
          h('p', { class: 'hero-word', lang: 'zxx' }, h('span', null, spell(node.word, script()))),
          h('button', { class: 'hear', type: 'button', 'aria-label': `Hear the word for ${gloss} in ${place}`, on: { click: () => say(home, [node.word]) } }, icon('hear'))),
        h('p', { class: 'hero-meta' }, h('span', { class: 'hero-ipa', lang: 'zxx' }, script() === 'ipa' ? roman(node.word) : `[${ipa(node.word)}]`), h('span', null, `means ${gloss}`)));
    }
    function late() {
      if (home === village) return null;
      const v = facts.village(village);
      return h('p', { class: 'note-line' }, `${facts.placeName(village, v.founded)} was not founded until ${v.founded}. Its people still lived in ${place}, so this is the word they used there.`);
    }

    function journey() {
      const rows = []; let at = steps[0].village, since = steps[0].year;
      // The word changed hands without a loan: did settlers carry it from one village to the next?
      const moved = (to, before) => {
        const path = [];
        for (let v = facts.village(to); v && v.id !== at; v = facts.village(v.parent)) { if (v.parent == null || v.founded < since || v.founded > before) return; path.unshift(v); }
        if (!path.length) return;
        const from = facts.placeName(at, path[0].founded), names = path.map(v => facts.placeName(v.id, v.founded));
        const end = path[path.length - 1];
        rows.push(h('li', { class: 'move' }, path.length === 1 ? `In ${end.founded} people left ${from} and founded ${names[0]}. The word went with them.`
          : path.length === 2 ? `Settlers carried the word from ${from} to ${names[0]} in ${path[0].founded}, and on to ${names[1]} in ${end.founded}.`
            : `Between ${path[0].founded} and ${end.founded} settlers carried the word from ${from} to ${names[names.length - 1]}, founding ${count(path.length)} villages along the way.`));
      };
      steps.forEach((s, i) => {
        if (i && s.village !== at && s.kind !== 'loan') moved(s.village, s.year);
        rows.push(stepRow(s, i));
        at = s.reached ? s.reached.village : s.village; since = s.reached ? s.reached.year : s.year;
      });
      if (at !== home) moved(home, year);
      const list = h('ol', { class: 'journey', style: own }, rows);
      const sounds = steps.filter(s => s.kind === 'sound').length;
      const all = h('button', { class: 'btn', type: 'button', on: { click: () => playAll(list, all) } }, 'Hear the whole journey');
      return h('section', null,
        h('div', { class: 'sec' },
          h('h3', null, 'How the word got here'),
          h('p', { class: 'sec-lead' }, steps.length === 1 ? (steps[0].kind === 'root' ? 'It has not changed since the first settlers.' : `It was new in ${steps[0].year} and has not changed since.`) + (year < 2900 ? ' Move the red line to the right to see what comes next.' : '')
            : sounds ? `${capital(plural(sounds, 'sound change'))} since ${steps[0].kind === 'root' ? 'the first settlers' : steps[0].year}. New or changed letters are coloured in, lost ones struck out.` : 'Tap any form to hear it.'),
          steps.length > 1 && h('p', { style: { 'margin-top': '14px' } }, all),
          apple && h('p', { class: 'fine', style: { 'margin-top': '10px' } }, 'No sound? Check that the phone is not set to silent.')),
        list);
    }

    function stepRow(s, i) {
      const row = h('li', { class: 'step', 'data-step': i });
      const body = h('div', null,
        h('button', { class: 'step-form', type: 'button', lang: 'zxx', 'aria-label': `Hear ${spell(s.word, script())}, year ${s.year}`, on: { click: () => { say(home, [s.word]); } } },
          s.kind === 'sound' ? markedWord(s.prev, s.word, script()) : spell(s.word, script())),
        ...story(s));
      row.append(h('span', { class: 'step-year' }, String(s.year)), body);
      return row;
    }

    function story(s) {
      const real = (text, extra) => text && h('details', { 'data-key': `${s.year}/${s.word}` }, h('summary', null, 'Where this really happened'), h('p', null, text), extra);
      const where = facts.placeName(s.village, s.year), title = t => h('p', { class: 'step-rule' }, t), plain = t => h('p', { class: 'step-plain' }, t);
      const old = s.replaced ? `its own word, ${spell(s.replaced, script())},` : 'its own word';
      // In a word that changed its meaning, the early steps belong to the old meaning.
      const then = s.concept && s.concept !== concept && s.kind !== 'sound' ? ` At that time it meant ${CONCEPT[s.concept]?.gloss}.` : '';
      const on = s.reached && s.reached.village !== s.village ? ` It reached ${facts.placeName(s.reached.village, s.reached.year)} in ${s.reached.year}.` : '';
      if (s.kind === 'sound') {
        const r = RULE[s.ruleId];
        // Some changes can be heard but do not show in the plain spelling. Say so, or the row looks like a mistake.
        const hidden = script() !== 'ipa' && roman(s.prev) === roman(s.word) && h('p', { class: 'step-plain spelling' }, 'The plain spelling hides this one. In phonetic letters ', h('b', { lang: 'zxx' }, ipa(s.prev)), ' became ', h('b', { lang: 'zxx' }, ipa(s.word)), '.');
        return [title(r.name), plain(r.plain), hidden, real(r.parallel, r.notation && h('p', { class: 'fine' }, `Linguists write the rule as ${r.notation}`))];
      }
      if (s.kind === 'root') return [title('The oldest form'), plain((facts.village(s.village)?.family === 'highland'
        ? 'The highland people used this word before anyone landed on the coast.' : 'The word the first settlers brought ashore.') + then + on)];
      if (s.kind === 'loan') {
        const from = s.fromVillage != null ? facts.placeName(s.fromVillage, s.year) : null, l = s.fromVillage != null ? facts.langOf(s.fromVillage, s.year) : null;
        return [title(from ? `Borrowed from ${from}` : 'Borrowed from a neighbour'),
          plain(`${where} gave up ${old} and took over the one that ${l ? `${l.name} speakers` : 'its neighbours'} used.${on}`), real(s.note)];
      }
      if (s.kind === 'compound') return [title(`Built from two words${s.literal ? `: “${s.literal}”` : ''}`),
        s.parts && h('p', { class: 'parts' }, s.parts.map((p, i) => [i ? h('span', { class: 'plus' }, 'and') : null, h('span', null, h('b', { lang: 'zxx' }, spell(p.word, script())), ` ${CONCEPT[p.concept]?.gloss ?? p.concept}`)])),
        plain(`${where} gave up ${old} and joined these two instead.${then}${on}`), real(s.note)];
      if (s.kind === 'shift') return [title(s.fromConcept ? `It used to mean “${CONCEPT[s.fromConcept].gloss}”` : 'An old word took on a new meaning'),
        plain(`${where} gave up ${old} and began to use the one for ${s.fromConcept ? CONCEPT[s.fromConcept].gloss : 'something else'}.${on}`), real(s.note)];
      return [title('A brand-new word'), plain(`Somebody in ${where} made it up, and the village gave up ${old} for it.${then}${on}`), real(s.note)];
    }

    async function playAll(list, button) {
      const mine = ++token, label = 'Hear the whole journey';
      if (button.dataset.on) { hush(); return; }
      button.dataset.on = '1'; button.textContent = 'Stop';
      const rows = [...list.querySelectorAll('.step')];
      const light = i => rows.forEach((r, k) => r.classList.toggle('playing', k === i));
      await say(home, steps.map(s => s.word), i => { if (mine === token && rows[i]?.isConnected) { light(i); reveal(rows[i]); } }, { rate: .92 });
      light(-1); button.textContent = label; delete button.dataset.on;
    }

    function kin() {
      if (!shown.length) return h('section', { class: 'sec' }, h('h3', null, 'Cousins'), h('p', { class: 'sec-lead' }, 'Everybody still speaks the same language. Come back a few centuries later.'));
      return h('section', null,
        h('div', { class: 'sec' }, h('h3', null, 'Cousins'), h('p', { class: 'sec-lead' }, `The word for ${gloss} in other languages at the same time. Tap one to go there.`)),
        h('ul', { class: 'rows' }, shown.map(c => h('li', null, h('button', { class: 'row', type: 'button', on: { click: () => { pickVillage(c.village); say(c.village, [c.node.word]); } } },
          swatch(c.language, wordTint(c.language, c.node.root, ranks)),
          h('span', null, h('span', { class: 'row-word', lang: 'zxx' }, spell(c.node.word, script())), h('span', { class: 'row-sub' }, `${c.language.name}, in ${facts.placeName(c.village, year)}`)),
          c.node.root !== node.root && h('span', { class: 'row-tag' }, 'different origin'))))));
    }
  }

  // ----- this language -----
  const BASIC = ['water', 'fire', 'sun', 'stone', 'mother', 'eye', 'hand', 'fish', 'name', 'two'];
  function languageView(quick) {
    const { history } = facts, { village, year } = state;
    const home = facts.home(village, year);
    if (home == null) return empty('Nobody lives here yet. Move the red line to the right, or tap another village.');
    const lang = facts.langOf(home, year), villages = facts.spoken(year).get(lang.id) || [];
    const near = facts.relatives(home, year), word = c => history.wordAt(home, c, year)?.word;
    const sig = JSON.stringify(['language', home, lang.id, script(), theme.name, villages.length, near.map(n => [n.language.id, Math.round(n.share * 100)]), ['one', 'two', 'three', 'four', 'five', ...BASIC].map(word), quick ? 0 : facts.step(year)]);
    const isolate = lang.family === 'highland';
    return { sig, build: () => [intro(), counting(), isolate && lent(), table(), relatives(), laws()] };

    function intro() {
      const line = facts.ancestors(lang), parent = line[line.length - 2];
      return h('section', { class: 'hero', style: tint(lang) },
        h('p', { class: 'hero-word', lang: 'zxx' }, h('span', null, lang.name)),
        h('p', { style: { 'margin-top': '6px' } },
          isolate && !parent ? `The old language of the highlands. It is related to nothing else on the continent, and nobody knows where it came from. ${capital(plural(villages.length, 'village'))} ${villages.length === 1 ? 'speaks' : 'speak'} it now.`
            : parent ? `Counted as a language of its own since ${lang.born}, when it split from ${parent.name}. ${capital(plural(villages.length, 'village'))} ${villages.length === 1 ? 'speaks' : 'speak'} it now.${isolate ? ' Outside the highlands it is related to nothing on the continent.' : ''}`
              : `The language of the first settlers, still whole. ${capital(plural(villages.length, 'village'))} ${villages.length === 1 ? 'speaks' : 'speak'} it now.`),
        line.length > 1 && h('ol', { class: 'chain', 'aria-label': 'Line of descent' }, line.map(l => h('li', { class: l === lang ? 'now' : null }, h('span', null, `${l.name}, ${l.born}`)))));
    }

    function counting() {
      const ids = ['one', 'two', 'three', 'four', 'five'], words = ids.map(word);
      const list = h('ol', { class: 'count' }, ids.map((c, i) => h('li', null, h('small', null, c), h('b', { lang: 'zxx' }, spell(words[i], script())))));
      return h('section', { class: 'sec' }, h('h3', null, 'Counting'), list,
        h('p', { style: { 'margin-top': '8px' } }, h('button', { class: 'btn', type: 'button', on: { click: async () => {
          const mine = ++token, items = [...list.children];
          await say(home, words, i => { if (mine === token) items.forEach((el, k) => el.classList.toggle('playing', k === i)); });
          items.forEach(el => el.classList.remove('playing'));
        } } }, 'Count to five')));
    }

    // Words that the settlers' languages took from the highlands.
    function lent() {
      const loans = new Map();
      for (const e of history.events) {
        if (e.kind !== 'loan' || e.year > year || !e.concept) continue;
        const fams = e.villages.map(v => facts.village(v)?.family);
        if (!fams.includes('highland') || !fams.includes('main')) continue;
        const taker = e.villages.find(v => facts.village(v).family === 'main'), giver = e.villages.find(v => facts.village(v).family === 'highland');
        const node = history.wordAt(taker, e.concept, e.year), source = history.wordAt(giver, e.concept, e.year);
        // only if the word travelled out of the highlands, not into them
        if (!node || !source || history.trace(taker, e.concept, e.year).every(s => facts.village(s.village).family !== 'highland')) continue;
        if (!loans.has(e.concept)) loans.set(e.concept, { concept: e.concept, year: e.year, taker, word: node.word });
      }
      const rows = [...loans.values()];
      return h('section', null, h('div', { class: 'sec' }, h('h3', null, 'What the neighbours borrowed'),
        h('p', { class: 'sec-lead' }, rows.length ? `${capital(plural(rows.length, 'word'))} left the highlands and settled in other languages.` : 'Nothing so far. Its neighbours have kept to their own words.')),
      rows.length > 0 && h('ul', { class: 'rows' }, rows.slice(0, 12).map(l => h('li', null, h('button', { class: 'row', type: 'button', on: { click: () => { set({ year: l.year, village: l.taker, concept: l.concept, tab: 'word' }); toPanelTop(); } } },
        swatch(facts.langOf(l.taker, l.year)), h('span', null, h('span', { class: 'row-word', lang: 'zxx' }, spell(l.word, script())), h('span', { class: 'row-sub' }, `${CONCEPT[l.concept].gloss}, taken over by ${facts.placeName(l.taker, l.year)}`)), h('span', { class: 'row-tag' }, String(l.year)))))));
    }

    function table() {
      const first = facts.ancestors(lang)[0], proto = isolate ? history.proto.highland : history.proto.main;
      const cols = near.filter(n => (n.language.family === 'highland') === isolate).slice(0, 3);
      const showProto = year >= history.step;
      const cell = (v, c, root) => { const n = history.wordAt(v, c, year); return h('td', { class: n && n.root !== root ? 'in other' : 'in', lang: 'zxx' }, n ? spell(n.word, script()) : ''); };
      return h('section', null,
        h('div', { class: 'sec' }, h('h3', null, 'Side by side'),
          h('p', { class: 'sec-lead' }, cols.length ? 'Basic words in the first language, in this one and in its closest relatives. Slanted words have a different origin.' : 'Basic words then and now.')),
        h('div', { class: 'table-wrap', tabindex: '0', role: 'group', 'aria-label': 'Table of basic words' }, h('table', null,
          h('thead', null, h('tr', null, h('th', { scope: 'col' }, h('span', { class: 'vh' }, 'Meaning')),
            showProto && h('th', { scope: 'col' }, first.name, h('small', null, 'year 0')),
            h('th', { scope: 'col', class: 'own', style: tint(lang) }, lang.name, h('small', null, `year ${facts.step(year)}`)),
            cols.map(c => h('th', { scope: 'col', class: 'own', style: tint(c.language) }, c.language.name, h('small', null, `${Math.round(c.share * 100)}% alike`))))),
          h('tbody', null, BASIC.map(c => { const own = history.wordAt(home, c, year); return h('tr', null, h('th', { scope: 'row' }, CONCEPT[c].gloss),
            showProto && h('td', { lang: 'zxx' }, spell(proto[c], script())), h('td', { lang: 'zxx', class: 'in' }, own ? spell(own.word, script()) : ''), cols.map(k => cell(k.village, c, own?.root))); })))));
    }

    function relatives() {
      const list = near.slice(0, 6);
      if (!list.length) return null;
      return h('section', null, h('div', { class: 'sec' }, h('h3', null, isolate ? 'How far apart' : 'Nearest relatives'),
        h('p', { class: 'sec-lead' }, 'Share of basic words that still sound alike and have the same origin.')),
      h('ul', { class: 'bars' }, list.map(n => { const p = Math.round(n.share * 100); return h('li', null, h('button', { class: 'bar', type: 'button', style: tint(n.language), on: { click: () => pickVillage(n.village) } },
        h('span', null, n.language.name), h('span', null, `${p}%`), h('span', { class: 'bar-track' }, h('i', { style: { width: `${p}%` } })))); })));
    }

    function laws() {
      if (quick) return h('section', { class: 'sec' }, h('h3', null, 'Sound laws'), h('p', { class: 'sec-lead' }, 'Stop the clock to list them.'));
      const all = facts.laws(home, year), born = lang.parent == null ? 0 : lang.born;
      const own = all.filter(l => l.year >= born), before = all.filter(l => l.year < born), parent = facts.language(lang.parent);
      const item = l => h('li', { class: 'law' }, h('span', { class: 'step-year' }, String(l.year)), h('div', null, h('p', { class: 'step-rule' }, RULE[l.ruleId].name),
        h('p', { class: 'law-ex', lang: 'zxx' }, spell(l.prev, script()), h('i', null, ' became '), spell(l.word, script()), h('i', null, ` (${CONCEPT[l.concept].gloss})`))));
      return h('section', null, h('div', { class: 'sec' }, h('h3', null, 'Sound laws'),
        h('p', { class: 'sec-lead' }, own.length ? `Changes in this village’s speech since ${born}, each with one word it touched.` : all.length ? `None of its own yet since ${born}.` : 'None yet. The language sounds as it did at the start.')),
      h('ol', { class: 'rows' }, own.map(item)),
      before.length > 0 && h('details', { 'data-key': 'before', class: 'sec', style: { 'padding-top': '6px' } }, h('summary', null, `Inherited from ${parent ? parent.name : 'its ancestors'} and before (${before.length})`), h('ol', { style: { margin: '0 calc(-1 * var(--pad))' } }, before.map(item))));
    }
  }

  // ----- chronicle -----
  function chronicleView(quick) {
    const { history } = facts, group = GROUPS.find(g => g.id === state.events) || GROUPS[0];
    const upto = history.events.filter(e => e.year <= state.year && (!group.kinds || group.kinds.includes(e.kind))).sort((a, b) => b.year - a.year);
    const n = quick ? 10 : (wide.matches ? 30 : 12) + older * 30, list = upto.slice(0, n);
    const sig = JSON.stringify(['chronicle', group.id, upto.length, n, quick, state.at?.year === state.year ? state.at?.text : 0]);
    return { sig, build: () => [
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Which events' }, GROUPS.map(g => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(g === group), on: { click: () => { older = 0; set({ events: g.id }); } } }, g.label))),
      list.length ? h('ol', null, list.map(e => h('li', null, h('button', { class: `event${state.at === e && e.year === state.year ? ' here' : ''}`, type: 'button', on: { click: () => goTo(e) } }, h('time', null, String(e.year)), h('span', null, prose(e))))))
        : h('p', { class: 'note-line' }, 'Nothing of this kind has happened yet. Move the red line to the right.'),
      !quick && upto.length > n && h('p', { class: 'sec', style: { 'padding-top': '12px' } }, h('button', { class: 'link', type: 'button', on: { click: () => { older++; update(true); } } }, 'Show earlier events')),
    ] };
  }
  // Set every quoted word of the invented languages in the face made for them.
  function prose(e) {
    const forms = [...new Set((e.quotes || []).map(q => q.form))].filter(Boolean).sort((a, b) => b.length - a.length);
    const text = e.text.replace(/"([^"]*)"/g, '“$1”');
    if (!forms.length) return [text];
    const re = new RegExp(`(?<![\\p{L}\\p{M}])(${forms.map(f => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{M}])`, 'gu');
    return text.split(re).map((t, i) => (i % 2 ? h('b', { lang: 'zxx' }, t) : t));
  }
  function goTo(e) {
    const patch = { year: e.year, at: e };
    const v = e.villages?.find(id => facts.village(id)); if (v != null) patch.village = v;
    if (e.concept && CONCEPT[e.concept]) patch.concept = e.concept;
    older = 0; set(patch);
    // On a phone the map is off screen by now, and the map is where the event shows.
    if (wide.matches) scroller.scrollTo({ top: 0 }); else window.scrollTo({ top: 0, behavior: reduced.matches ? 'auto' : 'smooth' });
  }

  // ----- puzzle -----
  function puzzleView() {
    const { history } = facts, p = state.puzzle;
    const sig = JSON.stringify(['puzzle', history.proto.main.water, p.index, p.choice, script(), theme.name]);
    return { sig, build() {
      const q = makePuzzle(history, p.index);
      if (!q) return [h('p', { class: 'note-line' }, 'This world has too few surviving relatives for a puzzle. Try a new world.')];
      const done = p.choice != null, nameOf = id => facts.language(id).name, year = history.years;
      const choose = i => {
        if (state.puzzle.choice != null) return;
        const right = i === q.right;
        set({ puzzle: { ...p, choice: i, right: p.right + (right ? 1 : 0), total: p.total + 1 } });
        say(q.kin[0].village, [q.options[i].word]);
        const v = panel.querySelector('.verdict'); if (v) { v.querySelector('h3').focus({ preventScroll: true }); reveal(v); }
      };
      return [
        h('div', { class: 'sec' }, h('h3', null, 'Rebuild the lost word'),
          h('p', { class: 'sec-lead' }, `These four words for ${q.gloss}, spoken in the year ${year}, all grew out of one. Which was it?`),
          p.total > 0 && h('p', { class: 'score', role: 'status' }, `${p.right} right out of ${p.total}`)),
        h('ul', { class: 'kin rows' }, q.kin.map(k => h('li', null, h('button', { class: 'row', type: 'button', 'aria-label': `Hear ${spell(k.word, script())}, ${nameOf(k.language)}`, on: { click: () => say(k.village, [k.word]) } },
          swatch(facts.language(k.language)), h('span', null, h('span', { class: 'row-word', lang: 'zxx' }, spell(k.word, script())), h('span', { class: 'row-sub' }, nameOf(k.language))), icon('hear'))))),
        h('div', { class: 'sec', style: { 'border-top': '1px solid var(--line)' } }, h('h3', null, 'The word in the year 0')),
        h('div', { class: 'options' }, q.options.map((o, i) => h('div', { class: `option${done && i === q.right ? ' right' : ''}${done && i === p.choice && i !== q.right ? ' wrong' : ''}${done ? ' done' : ''}` },
          h('button', { class: 'option-pick', type: 'button', disabled: done, lang: 'zxx', on: { click: () => choose(i) } }, spell(o.word, script())),
          h('button', { class: 'option-hear', type: 'button', 'aria-label': `Hear ${spell(o.word, script())}`, on: { click: () => say(q.kin[0].village, [o.word]) } }, icon('hear'))))),
        done && verdict(q, nameOf),
      ];
    } };
    function verdict(q, nameOf) {
      const e = explain(q, p.choice, { nameOf, script: script() });
      const cut = letters(q.truth, script());
      return h('section', { class: 'verdict' }, h('h3', { tabindex: '-1' }, e.title),
        h('p', { class: 'truth', lang: 'zxx' }, cut && e.focus != null ? cut.map((l, i) => (i === e.focus ? h('mark', null, l) : l)) : spell(q.truth, script())),
        e.lines.map(l => h('p', null, l.split(/[‹›]/).map((t, i) => (i % 2 ? h('b', { lang: 'zxx' }, t) : t)))),
        h('button', { class: 'btn', type: 'button', on: { click: () => { set({ puzzle: { ...p, index: p.index + 1, choice: null } }); toPanelTop(); } } }, 'Next puzzle'));
    }
  }

  const empty = text => ({ sig: 'empty' + text, build: () => [h('p', { class: 'note-line' }, text)] });

  // ----- drawing -----
  function fit() {
    for (const p of panel.querySelectorAll('.hero-word')) {
      const s = p.firstElementChild; p.style.fontSize = '';
      const room = p.clientWidth, need = s.offsetWidth;
      if (need > room && room > 0) p.style.fontSize = `${Math.max(30, Math.floor(parseFloat(getComputedStyle(p).fontSize) * room / need))}px`;
    }
  }
  function update(force = false, quick = false) {
    if (!facts || !theme) return;
    const view = { word: wordView, language: languageView, chronicle: chronicleView, puzzle: puzzleView }[state.tab](quick);
    if (!force && view.sig === signature) return;
    signature = view.sig;
    const open = new Set([...panel.querySelectorAll('details[open]')].map(d => d.dataset.key));
    const kids = view.build().flat(3).filter(Boolean);
    panel.replaceChildren(...kids);
    panel.querySelectorAll('details').forEach(d => { if (open.has(d.dataset.key)) d.open = true; });
    fit();
  }

  // ----- tabs -----
  const buttons = VIEWS.map(v => tabs.querySelector(`#tab-${v}`));
  function showTab(focus) {
    buttons.forEach((b, i) => { const on = VIEWS[i] === state.tab; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); });
    panel.setAttribute('aria-labelledby', `tab-${state.tab}`);
  }
  buttons.forEach((b, i) => {
    b.addEventListener('click', () => { set({ tab: VIEWS[i] }); if (wide.matches) scroller.scrollTo({ top: 0 }); });
    b.addEventListener('keydown', e => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: VIEWS.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault(); set({ tab: VIEWS[(to + VIEWS.length) % VIEWS.length] }); showTab(true);
    });
  });
  new ResizeObserver(fit).observe(panel);
  document.fonts?.ready.then(fit);

  return {
    update, showTab,
    setHistory(history) { facts = createFacts(history); signature = ''; older = 0; },
    setTheme(t) { theme = t; },
    get facts() { return facts; },
    tint: lang => tint(lang), toPanel: () => tabs.scrollIntoView({ block: 'start', behavior: reduced.matches ? 'auto' : 'smooth' }),
  };
}
