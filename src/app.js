// Drift: the page around the map. Holds the state, runs the clock, and tells the parts what to show.
import { CONCEPTS, CONCEPT, GROUPS } from './concepts.js';
import { THEMES } from './theme.js';
import { clamp, rng } from './util.js';
import { makeWorld } from './world.js';
import { simulate } from './history.js';
import { createMapView, originRanks } from './mapview.js';
import { createSpeaker } from './voice.js';
import { createHistomap } from './histomap.js';
import { createPanels, h, icon } from './panels.js';
import { spell } from './puzzle.js';
import { RULE } from './phon.js';

const DEFAULT_SEED = 385;
const START_YEAR = 1800;
const PLAY_SECONDS = 45;        // the whole 3,000 years
const PANEL_EVERY = 200;        // ms between panel updates while time is running

const $ = id => document.getElementById(id);
const nextFrame = () => new Promise(done => requestAnimationFrame(() => setTimeout(done, 0)));

const state = {
  seed: DEFAULT_SEED, year: START_YEAR, concept: 'water', village: null, tab: 'word',
  colour: 'language', script: 'roman', events: 'all', at: null,
  puzzle: { index: 0, choice: null, right: 0, total: 0 },
};

let world = null, history = null, map = null, histomap = null, panels = null, theme = THEMES.light;
let playing = false, loading = 0;
const speaker = createSpeaker();

// ---------- speaking ----------
function say(village, words, onWord, extra = {}) {
  stop();
  const voice = history.villages[village]?.voice ?? {};
  return Promise.resolve(speaker.speak(words, { ...voice, ...extra, onWord })).catch(() => {});
}
const hush = () => speaker.stop();

// ---------- state in, page out ----------
let lastPanels = 0, panelTimer = 0;
function set(patch) {
  if ('at' in patch === false && ('year' in patch || 'village' in patch)) state.at = null;
  Object.assign(state, patch);
  render();
}

function render() {
  if (!history) return;
  const year = Math.round(state.year);
  if (document.activeElement !== $('year')) $('year').value = String(year);
  const gloss = CONCEPT[state.concept].gloss;
  if ($('concept').textContent !== gloss) $('concept').textContent = gloss;
  map.set({ year, concept: state.concept, script: state.script, colour: state.colour, selected: state.village });
  histomap.set({ year, village: state.village });
  panels.showTab(); showHere(year); showCaption(year);
  const busy = playing || histomap.dragging;
  if (!busy) { clearTimeout(panelTimer); panelTimer = 0; lastPanels = performance.now(); panels.update(false, false); return; }
  if (panelTimer) return;
  const wait = Math.max(0, PANEL_EVERY - (performance.now() - lastPanels));
  panelTimer = setTimeout(() => {
    panelTimer = 0; lastPanels = performance.now();
    panels.update(false, playing || histomap.dragging);
  }, wait);
}

// ---------- the chosen village, right under the map (narrow screens) ----------
let hereKey = '';
function showHere(year) {
  const f = panels.facts, home = f.home(state.village, year), node = home != null && history.wordAt(home, state.concept, year), box = $('here');
  const lang = node && f.langOf(home, year), place = node && f.placeName(home, year), word = node && spell(node.word, state.script);
  const key = [home, word, place, lang?.id, theme.name].join('/');
  if (key === hereKey) return;
  hereKey = key;
  if (!node) { box.replaceChildren(h('p', { class: 'here-main' }, 'Nobody lives here yet.')); return; }
  for (const [k, v] of Object.entries(panels.tint(lang))) box.style.setProperty(k, v);
  if (!box.querySelector('.hear')) box.replaceChildren(
    h('button', { class: 'here-main', type: 'button', on: { click: () => { stop(); set({ tab: 'word' }); panels.toPanel(); } } },
      h('span', null, h('span', { class: 'here-word', lang: 'zxx' }), h('span', { class: 'here-sub' })), h('span', { class: 'here-more' }, 'Its story')),
    h('button', { class: 'hear', type: 'button', 'aria-label': 'Hear this word', on: { click: () => speakHere() } }, icon('hear')));
  const w = box.querySelector('.here-word');
  w.textContent = word; w.classList.toggle('long', word.length > 11);
  box.querySelector('.here-sub').replaceChildren(h('b', null, place), `, speaking ${lang.name}`);
}
function speakHere(id = state.village) {
  const home = panels.facts.home(id, state.year), node = home != null && history.wordAt(home, state.concept, state.year);
  if (node) say(home, [node.word]);
}

// ---------- while time runs, the line under the heading tells what is happening ----------
const INTRO = $('intro').textContent, CAPTION_YEARS = 110;       // a caption keeps its place for about a second and a half
let captions = [], captionKey = null;
function makeCaptions() {
  const f = panels.facts, name = (id, y) => f.placeName(id, y), lang = id => f.language(id)?.name, size = c => history.changes[c]?.spread.length ?? 0, out = [];
  for (const e of history.events) {
    const v = e.villages[0], gloss = e.concept && CONCEPT[e.concept].gloss;
    const [text, weight] = e.kind === 'arrive' ? [`One village, ${name(v, e.year)}, and one language.`, 9]
      : e.kind === 'split' ? [e.languages?.length === 2 && e.languages.every(l => l !== e.language) ? `${lang(e.languages[0])} and ${lang(e.languages[1])} part ways.` : `${lang(e.language)} becomes a language of its own.`, 6]
      : e.kind === 'court' ? [`A court rises in ${name(v, e.year)}, and its words travel.`, 8]
      : e.kind === 'voyage' ? [`Boats leave ${name(e.villages[1] ?? v, e.year)} and land far away.`, 7]
      : e.kind === 'sound' && e.changeId != null ? [`${RULE[history.changes.find(c => c.id === e.changeId)?.ruleId]?.name ?? 'A sound changes'}. It starts in ${name(v, e.year)}.`, 3 + size(e.changeId) / 20]
      : e.kind === 'compound' || e.kind === 'coin' ? [`${name(v, e.year)} makes a new word for “${gloss}”.`, 2]
      : e.kind === 'clash' ? [`Two words now sound the same in ${name(v, e.year)}. One has to go.`, 2.5] : ['', 0];
    if (text) out.push({ year: e.year, text, weight });
  }
  // Where events crowd together, the weightier one gets the line.
  captions = [];
  for (const c of out.sort((a, b) => a.year - b.year)) {
    const last = captions[captions.length - 1];
    if (last && c.year - last.year < CAPTION_YEARS) { if (c.weight > last.weight) captions[captions.length - 1] = c; } else captions.push(c);
  }
}
function showCaption(year) {
  let c = null;
  if (playing) for (const x of captions) { if (x.year > year) break; c = x; }
  if (c === captionKey) return;
  captionKey = c;
  $('intro').replaceChildren(...(c ? [h('b', null, String(c.year)), c.text] : [INTRO]));
}

// ---------- the clock ----------
let clock = 0;
function play() {
  if (!history || playing) return;
  hush();
  playing = true;
  if (state.year >= history.years) state.year = 0;
  let last = performance.now();
  const tick = now => {
    if (!playing) return;
    const dt = Math.min(100, now - last); last = now;
    state.year = Math.min(history.years, state.year + dt / 1000 * history.years / PLAY_SECONDS);
    state.at = null;
    if (state.year >= history.years) stop(); else { render(); clock = requestAnimationFrame(tick); }
  };
  clock = requestAnimationFrame(tick);
  showPlay();
}
function stop() {
  if (!playing) return;
  playing = false; cancelAnimationFrame(clock);
  state.year = Math.round(state.year);
  showPlay(); render();
}
function showPlay() {
  $('play').setAttribute('aria-pressed', String(playing));
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play 3,000 years');
}

// ---------- worlds ----------
const seedFromHash = () => { const m = /^#world-(\d{1,6})$/.exec(location.hash); return m ? Number(m[1]) : null; };
function writeHash(seed) {
  const hash = `#world-${seed}`;
  try { if (location.hash !== hash) window.history.pushState(null, '', hash); } catch { try { location.hash = hash; } catch { /* some frames forbid both */ } }
}

// A village whose word has a story: several changes, perhaps a loan or a new word, not at the edge of the map.
function interestingVillage(seed, concept, year) {
  const r = rng(`${seed}/first`);
  let best = null, score = -Infinity;
  for (const v of history.villages) {
    if (v.founded > year || v.family === 'highland') continue;
    const steps = history.trace(v.id, concept, year); if (!steps.length) continue;
    const sounds = steps.filter(s => s.kind === 'sound').length, kinds = new Set(steps.map(s => s.kind)).size;
    const edge = Math.max(Math.abs(v.x - 500), Math.abs(v.y - 500));
    const s = -Math.abs(sounds - 6) + kinds * 1.5 + (history.nameAt(v.id, year)?.gloss ? .5 : 0) - Math.max(0, edge - 260) / 60 + r.next() * .8;
    if (s > score) { best = v.id; score = s; }
  }
  return best ?? history.villages[0].id;
}

async function openWorld(seed, village = null) {
  const mine = ++loading;
  stop(); hush();
  $('atlas').classList.add('busy');
  if (map || !$('map-note').querySelector('p') || $('map-note').querySelector('button')) $('map-note').replaceChildren(h('p', null, 'Raising a continent and settling it'));
  $('map-note').hidden = false; $('map-note').classList.remove('first');
  $('world-no').textContent = `World ${seed}`;
  await nextFrame(); await nextFrame();
  if (mine !== loading) return;
  try {
    const nextWorld = makeWorld(seed);
    await nextFrame();
    if (mine !== loading) return;
    const nextHistory = simulate(nextWorld, { seed });
    world = nextWorld; history = nextHistory;
    state.seed = seed; state.at = null;
    state.year = clamp(Number(state.year) || 0, 0, history.years);
    if (!CONCEPT[state.concept]) state.concept = 'water';
    state.village = village != null && history.villages[village] ? village : interestingVillage(seed, state.concept, Math.max(state.year, 600));
    map?.destroy(); $('map-view').replaceChildren(); $('map-view').hidden = false;
    map = createMapView($('map-view'), { world, history, theme, state: { year: state.year, concept: state.concept, script: state.script, colour: state.colour, selected: state.village } });
    map.on('select', id => {
      if (id == null) return;
      set({ village: id });
      speakHere(id);
    });
    histomap.setHistory(history); panels.setHistory(history); hereKey = ''; makeCaptions();
    $('map-note').hidden = true; $('atlas').classList.remove('busy');
    window.driftReady = true;
    render();
  } catch (error) {
    if (mine === loading) window.driftFail(error);
  }
}

function newWorld() {
  let seed = state.seed;
  while (seed === state.seed) seed = 1 + Math.floor(Math.random() * 9999);
  state.year = START_YEAR; state.puzzle = { index: 0, choice: null, right: 0, total: 0 };
  writeHash(seed);
  return openWorld(seed);
}
window.driftRetry = newWorld;
// For the curious and for debugging: type driftPeek() in the browser console.
window.driftPeek = () => ({ state, history, map: map?.debug?.(), theme: theme.name, makePuzzle: make => make(history, state.puzzle.index) });

// ---------- light and dark ----------
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const wish = document.documentElement.dataset.theme;
  const next = THEMES[wish === 'dark' || wish === 'light' ? wish : darkQuery.matches ? 'dark' : 'light'];
  if (next === theme || !panels) return;
  theme = next;
  map?.setTheme(theme); histomap?.setTheme(theme); panels?.setTheme(theme);
  render();
}

darkQuery.addEventListener('change', applyTheme);
new MutationObserver(applyTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

// ---------- choosing a meaning ----------
const picker = $('picker'), filter = $('picker-filter');
function fillPicker() {
  const want = filter.value.trim().toLowerCase(), home = history && panels.facts.home(state.village, state.year);
  const groups = GROUPS.map(g => {
    const hits = CONCEPTS.filter(c => c.group === g && (!want || c.gloss.includes(want) || g.toLowerCase().includes(want)));
    return hits.length && h('section', null, h('h3', null, g), h('div', { class: 'picker-grid' }, hits.map(c => {
      const node = home != null && history ? history.wordAt(home, c.id, state.year) : null;
      return h('button', { class: 'pick', type: 'button', 'aria-current': c.id === state.concept ? 'true' : null, on: { click: () => { picker.close(); set({ concept: c.id }); } } }, c.gloss, h('i', { lang: 'zxx' }, node ? spell(node.word, state.script) : ''));
    })));
  }).filter(Boolean);
  $('picker-list').replaceChildren(...(groups.length ? groups : [h('p', { class: 'picker-none' }, `No meaning matches “${filter.value.trim()}”. Every language here has the same ${CONCEPTS.length} meanings.`)]));
}
function openPicker() {
  if (!history) return;
  stop(); filter.value = ''; fillPicker();
  picker.showModal();
  if (matchMedia('(min-width: 600px)').matches) {        // a popover under the word it changes
    const r = $('concept').getBoundingClientRect();
    picker.style.left = `${clamp(r.left, 12, innerWidth - picker.offsetWidth - 12)}px`;
    picker.style.top = `${clamp(r.bottom + 10, 12, Math.max(12, innerHeight - picker.offsetHeight - 12))}px`;
  } else picker.style.left = picker.style.top = '';
  // Do not throw a keyboard over the list on a touch screen.
  (matchMedia('(pointer: fine)').matches ? filter : $('picker-close')).focus();
  $('picker-list').scrollTop = 0;
}
$('concept').addEventListener('click', openPicker);
$('picker-close').addEventListener('click', () => picker.close());
filter.addEventListener('input', fillPicker);
filter.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('picker-list').querySelector('.pick')?.click(); } });
picker.addEventListener('click', e => { if (e.target === picker) picker.close(); });

// ---------- the other controls ----------
const yearInput = $('year');
yearInput.addEventListener('focus', () => { stop(); yearInput.select(); });
yearInput.addEventListener('input', () => { const y = parseInt(yearInput.value, 10); if (history && y >= 0 && y <= history.years) set({ year: y }); });
yearInput.addEventListener('blur', () => { yearInput.value = String(Math.round(state.year)); });
yearInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') yearInput.blur();
  const by = { ArrowUp: 25, ArrowDown: -25 }[e.key];
  if (by && history) { e.preventDefault(); set({ year: clamp(Math.round(state.year) + by, 0, history.years) }); yearInput.value = String(state.year); }
});
$('play').addEventListener('click', () => (playing ? stop() : play()));
$('new-world').addEventListener('click', newWorld);
$('modes').addEventListener('change', e => { if (e.target.name) set({ [e.target.name]: e.target.value }); });
addEventListener('hashchange', () => { const seed = seedFromHash(); if (seed != null && seed !== state.seed) { state.puzzle = { index: 0, choice: null, right: 0, total: 0 }; openWorld(seed); } });
addEventListener('popstate', () => { const seed = seedFromHash() ?? DEFAULT_SEED; if (seed !== state.seed) openWorld(seed); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { stop(); hush(); } });

// ---------- start ----------
function start(kept = {}) {
  for (const k of Object.keys(state)) if (kept?.[k] !== undefined && k !== 'at') state[k] = kept[k];
  const seed = seedFromHash() ?? (Number(state.seed) || DEFAULT_SEED);
  const village = kept?.seed === seed ? state.village : null;
  histomap = createHistomap($('histo'), { onChange: year => { hush(); set({ year }); }, onDragStart: stop });
  $('histo').addEventListener('pointerup', () => render());        // one full panel update once the finger lifts
  panels = createPanels({ panel: $('panel'), tabs: $('tabs'), scroller: $('side'), state, set, say, hush });
  theme = null; applyTheme();
  for (const name of ['colour', 'script']) { const el = document.querySelector(`input[name="${name}"][value="${state[name]}"]`); if (el) el.checked = true; }
  document.fonts?.ready.then(() => histomap.repaint());
  return openWorld(seed, village);
}

// Some hosts (Claude artifacts) swap in a new version while the page is open: keep the reader's place there. Elsewhere this does nothing.
window.claude?.hot?.snapshot?.(() => ({ ...state, at: null }));
if (window.claude?.hot?.ready) window.claude.hot.ready(start); else start(window.claude?.hot?.data ?? {});
