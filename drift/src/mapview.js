// The map itself: a survey plate of speech, with every village's word lettered on the land.
//
// Four stacked canvases, back to front: base (sea, bare land), tint (language colours and borders),
// relief (rivers, hills, coast) and ink (words, dots, selection). A layer is only redrawn when something on
// it changed, so playing through time normally touches the last one or two, and an idle map costs nothing.
import { clamp, lerp } from './util.js';
import { languageColour, originColour } from './theme.js';
import { CONCEPT } from './concepts.js';
import { roman, ipa } from './phon.js';
import { paintBase, paintRelief, paintRivers } from './world.js';

const SERIF = '"Gentium Plus", "Charis SIL", "Noto Serif", Georgia, serif';
const MAX_ZOOM = 5;
const LAND_MARGIN = 20;                    // world units of sea kept around the land at zoom 1
const TINT_MS = 300, FADE_MS = 240, PULSE_MS = 620, VIEW_MS = 280, SETTLE_MS = 130;
const NEAR_YEARS = 80;                     // a longer jump than this is scrubbing: no easing

// ---------------------------------------------------------------------------------------------------------
// Pure parts (no DOM), exported for tests
// ---------------------------------------------------------------------------------------------------------

// Where a word can sit around its dot. v: above, below or beside; h: how much of the word lies left of the dot.
export const ANCHORS = [
  { id: 'above', v: -1, h: .5, cost: 0 },
  { id: 'below', v: 1, h: .5, cost: .1 },
  { id: 'right', v: 0, h: 0, cost: .12 },
  { id: 'aboveR', v: -1, h: .28, cost: .16 },
  { id: 'aboveL', v: -1, h: .72, cost: .2 },
  { id: 'left', v: 0, h: 1, cost: .24 },
  { id: 'belowR', v: 1, h: .28, cost: .26 },
  { id: 'belowL', v: 1, h: .72, cost: .3 },
  { id: 'ne', v: -1, h: 0, cost: .32 },
  { id: 'se', v: 1, h: 0, cost: .36 },
  { id: 'nw', v: -1, h: 1, cost: .4 },
  { id: 'sw', v: 1, h: 1, cost: .44 },
  { id: 'high', v: -1, h: .5, away: .5, cost: .5 },       // a step further off: clears a coast that would slice the letters
  { id: 'low', v: 1, h: .5, away: .4, cost: .56 },
];

// Baseline start of the word relative to its dot, and the ink box. Vertical offsets use the type size, not the
// word's own ascenders, so that a word does not hop when "kanta" becomes "kanty".
export function labelBox(item, anchor) {
  const { w, asc, desc, size, r } = item;
  const x = anchor.v === 0 ? (anchor.h ? item.x - r - size * .22 - w : item.x + r + size * .22) : item.x - w * anchor.h;
  const y = anchor.v < 0 ? item.y - r - size * (.27 + (anchor.away || 0)) : anchor.v > 0 ? item.y + r + size * (.8 + (anchor.away || 0)) : item.y + size * .23;
  return { x, y, x0: x, y0: y - asc, x1: x + w, y1: y + desc };
}

export const overlaps = (a, b, padX = 0, padY = padX) =>
  a.x0 - padX < b.x1 && a.x1 + padX > b.x0 && a.y0 - padY < b.y1 && a.y1 + padY > b.y0;

const hitsDot = (box, d, pad) => {
  const dx = Math.max(box.x0 - d.x, 0, d.x - box.x1), dy = Math.max(box.y0 - d.y, 0, d.y - box.y1);
  const reach = d.r + pad;
  return dx * dx + dy * dy < reach * reach;
};

// Greedy, stable label placement.
// items: [{id, x, y, r, w, asc, desc, size, tier, prev, text, group, force}] in CSS px; tier 0 first; prev = anchor id
//   the word had last time (undefined if it was not shown).
// opts:  {width, height, edge, padX, padY, dots:[{id,x,y,r}], blocked:[box], ground(box, item) -> {cost, ...extra}, near, thin}
//   padX, padY: clear air kept between two words. thin: leave out words that only repeat a close neighbour's.
// Returns Map(id -> {anchor, x, y, x0, y0, x1, y1, ground}). A word that finds no room is simply not in the map.
export function placeLabels(items, opts) {
  const { width, height, edge = 3, padX = 3, padY = 2, dots = [], blocked = [], ground, near = 0, thin = false } = opts;
  const placed = [], out = new Map();
  // What was on the map keeps its place in the queue: that is what stops flicker while time plays.
  const queue = items.slice().sort((a, b) => a.tier - b.tier || (b.prev ? 1 : 0) - (a.prev ? 1 : 0) || a.id - b.id);

  const candidate = (item, anchor, extra) => {
    const box = labelBox(item, anchor);
    if (box.x0 < edge || box.y0 < edge || box.x1 > width - edge || box.y1 > height - edge) return null;
    for (const p of placed) if (overlaps(box, p, padX + extra, padY + extra)) return null;
    for (const b of blocked) if (overlaps(box, b, 2)) return null;
    for (const d of dots) if (d.id !== item.id && hitsDot(box, d, 2 + extra * .5)) return null;
    box.anchor = anchor.id;
    box.ground = ground ? ground(box, item) : null;
    box.total = anchor.cost + (box.ground ? box.ground.cost : 0);
    return box;
  };
  const put = (item, box) => { box.id = item.id; box.text = item.text; box.group = item.group; placed.push(box); out.set(item.id, box); };

  const settle = item => {
    let best = null, kept = null;
    for (const anchor of ANCHORS) {
      // A newcomer needs a little more air than a word that is already there, so borderline cases do not blink.
      const box = candidate(item, anchor, item.prev ? 0 : 1);
      if (!box) continue;
      if (anchor.id === item.prev) kept = box;
      if (!best || box.total < best.total) best = box;
    }
    if (kept && kept.total < best.total + .9) best = kept;
    if (!best && item.force) best = squeeze(item, opts);
    if (best) put(item, best);
  };

  const repeats = [];
  for (const item of queue) {
    // The same word again right next door can wait: words nobody has read yet get the room first.
    if (near && item.tier > 1 && (thin || !item.prev) &&
        placed.some(p => p.text === item.text && p.group === item.group && Math.hypot(p.x0 + p.x1 - 2 * item.x, p.y0 + p.y1 - 2 * item.y) < 2 * near)) repeats.push(item);
    else settle(item);
  }
  if (!thin) repeats.forEach(settle);
  return out;
}

// The selected word is always shown: take the position that needs the smallest nudge to stay on the plate.
function squeeze(item, { width, height, edge = 3, dots = [], blocked = [], ground }) {
  let best = null;
  for (const anchor of ANCHORS) {
    const box = labelBox(item, anchor);
    const dx = clamp(0, edge - box.x0, Math.max(edge - box.x0, width - edge - box.x1));
    const dy = clamp(0, edge - box.y0, Math.max(edge - box.y0, height - edge - box.y1));
    const total = anchor.cost + Math.hypot(dx, dy) * .05 + (blocked.some(b => overlaps(box, b)) ? 2 : 0) + dots.filter(d => d.id !== item.id && hitsDot(box, d, 1)).length * .8;
    if (best && best.total <= total) continue;
    best = { ...box, x: box.x + dx, y: box.y + dy, x0: box.x0 + dx, x1: box.x1 + dx, y0: box.y0 + dy, y1: box.y1 + dy, anchor: anchor.id, total };
  }
  best.ground = ground ? ground(best, item) : null;
  return best;
}

export function inRings(rings, x, y) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

// Which village does a tap mean? points: [{id, x, y, site}] on screen; boxes: Map(id -> label box);
// siteAt() -> index of the territory under the tap, or -1. A dot under the finger wins, then the word itself,
// then the territory, then anything within thumb reach (22 px, a 44 px target).
export function pickVillage(x, y, points, boxes, siteAt, reach = 22) {
  let near = null, nearD = Infinity;
  for (const p of points) {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < nearD) { near = p; nearD = d; }
  }
  if (near && nearD <= 9) return near.id;
  for (const [id, b] of boxes || []) if (x >= b.x0 - 3 && x <= b.x1 + 3 && y >= b.y0 - 3 && y <= b.y1 + 3) return id;
  const site = siteAt();
  let own = null, ownD = Infinity;
  if (site >= 0) for (const p of points) if (p.site === site) {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < ownD) { own = p; ownD = d; }
  }
  if (own) return own.id;
  return near && nearD <= reach ? near.id : null;
}

// Arrow keys: the closest village in that direction, where straying sideways counts double.
export function nearestInDirection(points, from, dx, dy) {
  let best = null, bestD = Infinity;
  for (const p of points) {
    if (p.id === from.id) continue;
    const vx = p.x - from.x, vy = p.y - from.y;
    const along = vx * dx + vy * dy, across = Math.abs(vx * dy - vy * dx);
    if (along <= 0 || across > along * 1.6) continue;
    const d = along + across * 2;
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}

// Rank of every word origin in use: 0 = most widespread; ties go to the village founded first.
// The page's legend can call this to be sure it shows the same colours as the map.
export function originRanks(history, concept, year) {
  const nodes = history.villages.map(v => year < v.founded ? null : readWord(history, v.id, concept, year));
  return rankRoots(nodes);
}
function rankRoots(nodes) {
  const counts = new Map();
  for (const n of nodes) if (n) counts.set(n.root, (counts.get(n.root) || 0) + 1);
  return new Map([...counts].sort((a, b) => b[1] - a[1]).map(([root], i) => [root, i]));
}
const readWord = (history, id, concept, year) =>
  concept === '@name' ? history.nameAt(id, year) : history.wordAt(id, concept, year);

// Visible centre for a zoom level: never pan past the land and its margin of sea.
export function clampView(view, frame, width, height, fit) {
  const z = clamp(view.z, 1, MAX_ZOOM), s = fit * z;
  const axis = (c, lo, hi, half) => 2 * half >= hi - lo ? (lo + hi) / 2 : clamp(c, lo + half, hi - half);
  return { z, x: axis(view.x, frame.x0, frame.x1, width / 2 / s), y: axis(view.y, frame.y0, frame.y1, height / 2 / s) };
}

// ---------------------------------------------------------------------------------------------------------
// Small colour helpers
// ---------------------------------------------------------------------------------------------------------
const colourCache = new Map();
function rgb(css) {
  let c = colourCache.get(css);
  if (!c) {
    if (css[0] === '#') c = [1, 3, 5].map(i => parseInt(css.slice(i, i + 2), 16));
    else c = css.match(/[\d.]+/g).slice(0, 3).map(Number);
    colourCache.set(css, c);
  }
  return c;
}
const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const css = c => `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`;
const luminance = c => {
  const f = v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
  return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]);
};
const ease = t => 1 - (1 - t) ** 3;

const ICONS = {
  in: '<path d="M12 5.5v13M5.5 12h13"/>',
  out: '<path d="M5.5 12h13"/>',
  reset: '<path d="M9 4.5H4.5V9M15 4.5h4.5V9M9 19.5H4.5V15M15 19.5h4.5V15"/>',
};

// ---------------------------------------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------------------------------------
export function createMapView(container, { world, history, theme, state = {} }) {
  const st = { year: 0, concept: 'water', script: 'roman', colour: 'language', selected: null, focusLanguage: null, ...state };
  const listeners = { select: new Set() };
  const languages = new Map(history.languages.map(l => [l.id, l]));
  const still = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  // --- DOM -------------------------------------------------------------------------------------------------
  if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
  const root = document.createElement('div');
  root.className = 'drift-map';
  root.tabIndex = 0;
  root.setAttribute('role', 'application');
  root.setAttribute('aria-roledescription', 'map');
  root.setAttribute('aria-label', 'Map of the languages. Arrow keys move between villages, Enter repeats the chosen one, plus and minus zoom, zero shows the whole map.');
  const sheet = document.createElement('style');
  const layer = () => { const c = document.createElement('canvas'); c.setAttribute('aria-hidden', 'true'); root.append(c); return c; };
  const canvases = { base: layer(), tint: layer(), relief: layer(), ink: layer() };
  const ctx = Object.fromEntries(Object.entries(canvases).map(([k, c]) => [k, c.getContext('2d')]));
  const live = document.createElement('div');
  live.className = 'drift-map-live';
  live.setAttribute('aria-live', 'polite');
  const controls = document.createElement('div');
  controls.className = 'drift-map-zoom';
  const button = (icon, label, run) => {
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('aria-label', label); b.title = label;
    b.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[icon]}</svg>`;
    b.addEventListener('click', run);
    controls.append(b);
    return b;
  };
  const resetButton = button('reset', 'Show the whole map', () => api.resetView());
  const inButton = button('in', 'Zoom in', () => zoomBy(1.7));
  const outButton = button('out', 'Zoom out', () => zoomBy(1 / 1.7));
  root.append(sheet, controls, live);
  container.append(root);

  // --- Geometry that never changes ---------------------------------------------------------------------------
  const ringPath = rings => {
    const p = new Path2D();
    for (const ring of rings) { ring.forEach(([x, y], i) => i ? p.lineTo(x, y) : p.moveTo(x, y)); p.closePath(); }
    return p;
  };
  const cellPaths = world.cells.map(ringPath);
  const inner = world.borders.filter(b => b.b >= 0);
  const frame = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const ring of world.coast) for (const [x, y] of ring) {
    frame.x0 = Math.min(frame.x0, x); frame.x1 = Math.max(frame.x1, x);
    frame.y0 = Math.min(frame.y0, y); frame.y1 = Math.max(frame.y1, y);
  }
  frame.x0 -= LAND_MARGIN; frame.y0 -= LAND_MARGIN; frame.x1 += LAND_MARGIN; frame.y1 += LAND_MARGIN;
  const grid = groundGrid(world);

  // One record per village: what it says now, how its word is lettered, and what is still fading.
  const marks = history.villages.map(v => ({
    id: v.id, site: v.site, wx: v.x, wy: v.y, founded: v.founded, node: null, lang: null, text: '',
    label: null, ghost: null, since: -1e9, pulse: -1e9,
  }));
  const tints = world.sites.map(() => ({ from: null, to: null, now: null, start: -1e9, dark: false, key: null }));
  const reps = new Map();                    // language -> the village whose word stands for it on a crowded map

  // --- View state --------------------------------------------------------------------------------------------
  let W = 0, H = 0, dpr = 1, fit = 1;
  let view = { z: 1, x: 500, y: 500 }, glide = null, settleAt = 0;
  let lastYear = st.year, clean = {}, raf = 0, dead = false;
  let fields = null;                         // settled territories grouped by colour
  let whole = null, crisp = null;            // painted copies of base and relief: the whole plate, and the current close-up
  let lightPath = new Path2D(), nightPath = new Path2D();   // where dark ink reads, and where light ink reads
  let darkLand = null, darkEdge = null;      // the dark territories themselves, and their outline
  const stats = { frames: 0, ms: 0, parts: {} };

  const scale = () => fit * view.z;
  const toScreen = (x, y) => [(x - view.x) * scale() + W / 2, (y - view.y) * scale() + H / 2];
  const toWorld = (x, y) => [(x - W / 2) / scale() + view.x, (y - H / 2) / scale() + view.y];
  const typeSize = () => {
    const base = clamp(12.4 + (Math.min(W, H) - 300) / 125, 13, 17);
    return Math.min(20.5, base * (1 + .13 * (view.z - 1)));
  };
  const dotSize = () => clamp(1.7 + typeSize() * .03 + (view.z - 1) * .15, 2, 3);

  function dirty(...what) {
    for (const w of what) clean[w] = false;
    if (!raf && !dead) raf = requestAnimationFrame(tick);
  }

  // --- Reading history ----------------------------------------------------------------------------------------
  const spelling = new Map();
  function spell(word) {
    const key = st.script + word;
    let s = spelling.get(key);
    if (s === undefined) spelling.set(key, s = st.script === 'ipa' ? ipa(word) : roman(word));
    return s;
  }

  function readHistory(now, eased) {
    const { year, concept } = st;
    let words = false;
    for (const m of marks) {
      const alive = year >= m.founded;
      const node = alive ? readWord(history, m.id, concept, year) : null;
      const lang = alive ? history.langAt(m.id, year) : null;
      const text = node ? spell(node.word) : '';
      if (text !== m.text || lang !== m.lang) words = true;
      m.node = node; m.lang = lang;
      if (text !== m.text) {
        if (eased && !clean.fresh && m.label && text) { m.pulse = now; stats.changes = (stats.changes || 0) + 1; }
        m.text = text;
      }
    }
    const ranks = st.colour === 'origin' ? rankRoots(marks.map(m => m.node)) : null;
    let tint = false;
    const seen = new Set();
    for (const m of marks) {
      if (!m.node) continue;
      seen.add(m.site);
      const language = languages.get(m.lang);
      const fill = ranks ? originColour(ranks.get(m.node.root), theme) : languageColour(language, theme);
      let to = rgb(fill);
      // A language in focus stays printed at full strength; the rest sinks back towards bare land.
      if (st.focusLanguage != null && m.lang !== st.focusLanguage) to = mix(to, rgb(theme.land), .8);
      tint = setTint(tints[m.site], to, now, eased, m.node.root + '/' + m.lang) || tint;
    }
    tints.forEach((t, site) => { if (!seen.has(site) && t.to) { t.to = t.now = null; t.key = null; tint = true; } });
    if (tint) { fields = null; groundInk(); dirty('tint'); }
    if (words || tint) dirty('place', 'ink');
    // Borders depend on words as well as on colours.
    if (words) dirty('tint');
  }

  function setTint(t, to, now, eased, key) {
    t.key = key;
    if (t.to && t.to.every((v, i) => Math.abs(v - to[i]) < .5)) return false;
    t.from = eased ? (t.now || rgb(theme.land)) : null;
    t.to = to; t.start = now;
    if (!eased) t.now = to;
    return true;
  }

  // Sort the territories into those that take dark ink and those that need light ink.
  let inkKey = '';
  function groundInk() {
    const bare = luminance(rgb(theme.land)) < .16;
    for (const t of tints) t.dark = t.to ? luminance(t.to) < .16 : bare;
    const key = theme.name + tints.map(t => +t.dark + (t.to ? 2 : 0)).join('');
    if (key === inkKey) return;              // clip shapes are dear to build and seldom change
    inkKey = key;
    lightPath = new Path2D(); nightPath = new Path2D(); darkLand = null; darkEdge = new Path2D();
    nightPath.rect(-4000, -4000, 9000, 9000);
    tints.forEach((t, site) => { if (!t.dark) { lightPath.addPath(cellPaths[site]); nightPath.addPath(cellPaths[site]); } else (darkLand ||= new Path2D()).addPath(cellPaths[site]); });
    // The outline of the black country: towards the sea always, towards light fields only where the page itself is dark.
    for (const b of world.borders) {
      const a = tints[b.a], c = b.b >= 0 ? tints[b.b] : null;
      if (!(a.dark && a.to) && !(c?.dark && c.to)) continue;
      if (c && a.dark && c.dark) continue;
      if (!c || theme.name === 'dark') b.pts.forEach(([x, y], i) => i ? darkEdge.lineTo(x, y) : darkEdge.moveTo(x, y));
    }
  }

  // What lies under a label: cost of lettering there, and the share of it that needs light ink.
  function groundUnder(box, item) {
    const s = 1 / scale(), [wx, wy] = toWorld(box.x0, box.y0);
    const w = (box.x1 - box.x0) * s, h = (box.y1 - box.y0) * s;
    let night = 0, sea = 0, hills = 0, foreign = 0, sliced = 0, n = 0;
    for (let i = 0; i < 6; i++) for (let j = 0, before = night; j < 3; j++) {
      const gx = clamp(Math.floor((wx + w * i / 5) / grid.step), 0, grid.n - 1), gy = clamp(Math.floor((wy + h * j / 2) / grid.step), 0, grid.n - 1);
      const site = grid.site[gy * grid.n + gx];
      n++;
      hills += grid.hill[gy * grid.n + gx];
      if (site < 0) { sea++; night++; } else {
        if (tints[site]?.dark) night++;
        // Standing on a neighbour's colour makes it unclear whose word this is; on the same colour it hardly matters.
        if (site !== item.site) foreign += tints[site]?.to && tints[item.site].to && Math.abs(tints[site].to[0] - tints[item.site].to[0]) + Math.abs(tints[site].to[1] - tints[item.site].to[1]) > 12 ? 1 : .1;
      }
      if (j === 2 && night - before > 0 && night - before < 3) sliced++;      // a coast running through letters lengthwise reads worst of all
    }
    const share = night / n, split = Math.min(share, 1 - share) * 2;
    return { night: share, cost: (split ? .35 + split * .6 + sliced / 6 * .8 : 0) + (share === 1 && sea ? .06 : 0) + hills / n * .5 + foreign / n * 1.7 };
  }

  // --- Measuring and placing words ------------------------------------------------------------------------------
  const widths = new Map();
  const font = (size, bold) => `italic ${bold ? 700 : 400} ${size.toFixed(2)}px ${SERIF}`;
  function measure(text, size, bold) {
    // Measured once at 32 px and scaled: type scales linearly and zooming would otherwise fill the cache.
    const key = (bold ? '*' : '') + text;
    let m = widths.get(key);
    if (!m) {
      ctx.ink.font = font(32, bold);
      const t = ctx.ink.measureText(text);
      const left = Math.max(0, t.actualBoundingBoxLeft || 0), right = Math.max(t.width, t.actualBoundingBoxRight || 0);
      m = { w: right / 32, left: left / 32, asc: Math.max(.5, (t.actualBoundingBoxAscent || 22) / 32), desc: Math.max(.04, (t.actualBoundingBoxDescent || 6) / 32) };
      widths.set(key, m);
    }
    return { w: m.w * size, asc: m.asc * size, desc: m.desc * size };
  }

  // The zoom buttons go to the corner, and lie in the row or column, that hides the least: villages first, then land.
  const CORNERS = [['right', 'bottom'], ['left', 'bottom'], ['right', 'top'], ['left', 'top']];
  let spot = { side: 'right', end: 'bottom', row: false };
  function buttonBox(at = spot, count = view.z > 1.001 ? 3 : 2) {
    const long = 44 * count + 16, w = at.row ? long : 60, h = at.row ? 60 : long;
    const x0 = at.side === 'right' ? W - w : 0, y0 = at.end === 'bottom' ? H - h : 0;
    return { x0, y0, x1: x0 + w, y1: y0 + h };
  }
  function layButtons() {
    const whole = { ...clampView({ z: 1, x: 0, y: 0 }, frame, W, H, fit) };        // always judged on the whole map, so they never hop about
    const dots = world.sites.map(s => [(s.x - whole.x) * fit + W / 2, (s.y - whole.y) * fit + H / 2]);
    let best = Infinity;
    for (const [i, [side, end]] of CORNERS.entries()) for (const row of [false, true]) {
      const at = { side, end, row }, b = buttonBox(at, 2);
      const villages = dots.filter(([x, y]) => x > b.x0 - 8 && x < b.x1 + 8 && y > b.y0 - 8 && y < b.y1 + 8).length;
      let land = 0;
      for (let u = 0; u < 6; u++) for (let v = 0; v < 6; v++) {
        const gx = Math.floor(((b.x0 + (b.x1 - b.x0) * (u + .5) / 6 - W / 2) / fit + whole.x) / grid.step), gy = Math.floor(((b.y0 + (b.y1 - b.y0) * (v + .5) / 6 - H / 2) / fit + whole.y) / grid.step);
        if (gx >= 0 && gy >= 0 && gx < grid.n && gy < grid.n && grid.site[gy * grid.n + gx] >= 0) land++;
      }
      const cost = villages * 100 + land + i * .5 + (row ? .2 : 0);
      if (cost < best) { best = cost; spot = at; }
    }
    controls.classList.toggle('flat', spot.row); controls.classList.toggle('left', spot.side === 'left'); controls.classList.toggle('top', spot.end === 'top');
    stats.covered = Math.floor(best / 100);
  }

  function chooseReps() {
    const members = new Map();
    for (const m of marks) if (m.node) (members.get(m.lang) || members.set(m.lang, []).get(m.lang)).push(m);
    for (const lang of reps.keys()) if (!members.has(lang)) reps.delete(lang);
    for (const [lang, list] of members) {
      const old = reps.get(lang);
      if (old != null && list.some(m => m.id === old)) continue;
      const cx = list.reduce((s, m) => s + m.wx, 0) / list.length, cy = list.reduce((s, m) => s + m.wy, 0) / list.length;
      let best = list[0];
      for (const m of list) if (Math.hypot(m.wx - cx, m.wy - cy) < Math.hypot(best.wx - cx, best.wy - cy)) best = m;
      reps.set(lang, best.id);
    }
  }

  function place(now, eased) {
    chooseReps();
    const size = typeSize(), r = dotSize();
    const items = [], dots = [];
    for (const m of marks) {
      if (!m.node) continue;
      const [x, y] = toScreen(m.wx, m.wy);
      m.x = x; m.y = y;
      if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
      const chosen = m.id === st.selected;
      dots.push({ id: m.id, x, y, r: chosen ? r + 4 : r });
      if (x < 0 || y < 0 || x > W || y > H) continue;
      const own = chosen ? size * 1.32 : size;
      items.push({
        id: m.id, site: m.site, x, y, r: chosen ? r + 4.5 : r, size: own, bold: chosen, text: m.text, group: m.lang, ...measure(m.text, own, chosen),
        tier: chosen ? 0 : st.focusLanguage != null && m.lang === st.focusLanguage ? 1 : reps.get(m.lang) === m.id ? 1 : 2,
        force: chosen, prev: m.label && !clean.fresh ? m.label.anchor : undefined,
      });
    }
    const zoomBox = buttonBox(), crowded = 62 * scale() < size * 2.6;
    const found = placeLabels(items, {
      width: W, height: H, edge: 4, dots, blocked: [zoomBox], ground: groundUnder,
      // Words need air to read as single words. Zoomed out on a small screen, a village that says the same as its
      // neighbour keeps its dot and waits for the reader to come closer.
      padX: size * .5, padY: size * .18, near: 62 * scale() * (crowded ? 1.25 : 1.7), thin: crowded,
    });
    const byId = new Map(items.map(i => [i.id, i]));
    for (const m of marks) {
      const box = found.get(m.id), old = m.label, item = byId.get(m.id);
      const next = box ? { text: item.text, anchor: box.anchor, dx: box.x - m.x, dy: box.y - m.y, size: item.size, bold: item.bold, night: box.ground.night, box } : null;
      if (old && (!next || next.text !== old.text || next.anchor !== old.anchor)) {
        if (next && next.anchor !== old.anchor) stats.moves = (stats.moves || 0) + 1;
        if (!next) stats.drops = (stats.drops || 0) + 1;
        m.ghost = eased ? { ...old, start: now } : null;
        m.since = eased ? now : -1e9;
      } else if (!old && next) m.since = eased ? now : -1e9;
      // A new spelling in the same place is simply there, with a pulse of ink. Only a word that moves fades in.
      if (old && next && next.anchor === old.anchor) m.since = -1e9;
      m.label = next;
    }
    // An old word may fade out over open ground, never underneath a word that is there now.
    for (const m of marks) if (m.ghost && marks.some(o => o.label && overlaps(m.ghost.box, o.label.box, 1))) m.ghost = null;
  }

  // --- Painting ----------------------------------------------------------------------------------------------------
  function applyWorld(c, v = view) {
    const s = fit * v.z * dpr;
    c.setTransform(s, 0, 0, s, (W / 2) * dpr - v.x * s, (H / 2) * dpr - v.y * s);
  }
  function printPlate(v) {
    const make = () => { const c = document.createElement('canvas'); c.width = canvases.base.width; c.height = canvases.base.height; return c; };
    const base = make(), relief = make();
    let c = base.getContext('2d');
    c.fillStyle = theme.sea; c.fillRect(0, 0, base.width, base.height);
    applyWorld(c, v); paintBase(c, world, theme);
    if (v.z <= 1.001) {
      // Let the depth contours melt into plain sea before the edge, so the map has no frame against a sea-coloured page.
      const gapX = Math.max(6, Math.min(36, W / 2 - ((frame.x1 - frame.x0) / 2 - LAND_MARGIN) * fit)) * dpr, gapY = Math.max(6, Math.min(36, H / 2 - ((frame.y1 - frame.y0) / 2 - LAND_MARGIN) * fit)) * dpr;
      const w = base.width, h = base.height;
      c.setTransform(1, 0, 0, 1, 0, 0);
      for (const [x0, y0, x1, y1] of [[0, 0, 0, gapY], [0, h, 0, h - gapY], [0, 0, gapX, 0], [w, 0, w - gapX, 0]]) {
        const g = c.createLinearGradient(x0, y0, x1, y1);
        [[0, 'ff'], [.25, 'd8'], [.5, '80'], [.75, '28'], [1, '00']].forEach(([t, alpha]) => g.addColorStop(t, theme.sea + alpha));
        c.fillStyle = g;
        if (x0 === x1) c.fillRect(0, Math.min(y0, y1), w, gapY); else c.fillRect(Math.min(x0, x1), 0, gapX, h);
      }
    }
    c = relief.getContext('2d');
    applyWorld(c, v); paintRelief(c, world, theme);
    return { base, relief, v: { ...v } };
  }
  function showPlate(plate, clear) {
    const k = view.z / plate.v.z, s = scale() * dpr;
    const x = (plate.v.x - view.x) * s + canvases.base.width / 2 * (1 - k), y = (plate.v.y - view.y) * s + canvases.base.height / 2 * (1 - k);
    const w = canvases.base.width * k, h = canvases.base.height * k;
    for (const name of ['base', 'relief']) {
      const c = ctx[name];
      c.setTransform(1, 0, 0, 1, 0, 0);
      if (name === 'relief') c.clearRect(...(clear ? [0, 0, W * dpr + 1, H * dpr + 1] : [x, y, w, h]));
      c.drawImage(plate[name], x, y, w, h);
    }
  }
  function drawPlate(moving) {
    if (!whole) whole = printPlate(clampView({ z: 1, x: 0, y: 0 }, frame, W, H, fit));
    const same = p => p && Math.abs(p.v.z - view.z) < 1e-4 && Math.abs(p.v.x - view.x) < 1e-3 && Math.abs(p.v.y - view.y) < 1e-3;
    if (same(whole)) return showPlate(whole, true);
    if (!moving && !same(crisp)) crisp = printPlate(view);
    // Mid-gesture: the whole plate enlarged, with the last sharp close-up on top of it.
    if (!same(crisp)) { ctx.base.setTransform(1, 0, 0, 1, 0, 0); ctx.base.fillStyle = theme.sea; ctx.base.fillRect(0, 0, canvases.base.width, canvases.base.height); showPlate(whole, true); }
    if (crisp) showPlate(crisp, same(crisp));
  }

  function drawTint(now) {
    const c = ctx.tint;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, canvases.tint.width, canvases.tint.height);
    applyWorld(c);
    c.lineJoin = 'round'; c.lineCap = 'round';
    c.lineWidth = .9 / scale();
    if (!fields) {                           // settled colours: one shape per colour, so neighbours of a colour leave no seam
      fields = new Map();
      tints.forEach((t, site) => {
        if (!t.to || t.from) return;
        const key = css(t.now = t.to);
        if (!fields.has(key)) fields.set(key, new Path2D());
        fields.get(key).addPath(cellPaths[site]);
      });
    }
    const flood = (colour, path) => { c.fillStyle = c.strokeStyle = colour; c.fill(path); c.stroke(path); };
    for (const [colour, path] of fields) flood(colour, path);
    let moving = false, landed = false;
    tints.forEach((t, site) => {
      if (!t.to || !t.from) return;
      const k = (now - t.start) / TINT_MS;
      if (k >= 1) { t.from = null; t.now = t.to; landed = true; } else { t.now = mix(t.from, t.to, ease(Math.max(0, k))); moving = true; }
      flood(css(t.now), cellPaths[site]);
    });
    if (landed) fields = null;

    // Lines: strong between languages (or between origins), faint between neighbours whose words differ.
    // On dark ground both are printed in light ink, or they would vanish.
    const strong = [], faint = [], strongNight = [], faintNight = [];
    const at = new Map();
    for (const m of marks) if (m.node) at.set(m.site, m);
    for (const b of inner) {
      const p = at.get(b.a), q = at.get(b.b);
      if (!p && !q) continue;
      const night = (!p || tints[b.a].dark) && (!q || tints[b.b].dark);
      if (!p || !q) { (night ? faintNight : faint).push(b.pts); continue; }
      const apart = st.colour === 'origin' ? p.node.root !== q.node.root : p.lang !== q.lang;
      if (apart) (night ? strongNight : strong).push(b.pts); else if (p.node.word !== q.node.word) (night ? faintNight : faint).push(b.pts);
    }
    const lines = (list, colour, width) => {
      c.beginPath();
      for (const pts of list) pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y));
      c.strokeStyle = colour; c.lineWidth = width / scale(); c.stroke();
    };
    const w = 1 + .12 * (view.z - 1);
    lines(faint, theme.dialect, .9 * w); lines(faintNight, theme.dialectNight, .9 * w);
    lines(strong, theme.border, (W > 640 ? 1.35 : 1.15) * w); lines(strongNight, theme.borderNight, (W > 640 ? 1.35 : 1.15) * w);
    return moving;
  }

  function drawInk(now) {
    const c = ctx.ink;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, canvases.ink.width, canvases.ink.height);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.textBaseline = 'alphabetic';
    if (darkLand) {                          // rivers and shore of the black country, in an ink that shows
      c.save(); applyWorld(c);
      c.lineJoin = c.lineCap = 'round'; c.strokeStyle = theme.borderNight; c.lineWidth = (W > 640 ? 1.2 : 1) / scale(); c.stroke(darkEdge);
      c.clip(darkLand); paintRivers(c, world, theme.riverNight);
      c.restore(); c.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    let moving = false;
    const jobs = [], r = dotSize();
    const faded = m => st.focusLanguage != null && m.lang !== st.focusLanguage && m.id !== st.selected;
    let chosen = null;
    for (const m of marks) {
      if (!m.node) { m.ghost = null; continue; }
      if (m.x < -60 || m.y < -40 || m.x > W + 60 || m.y > H + 40) continue;
      const dim = faded(m) ? .34 : 1;
      if (m.ghost) {
        const k = (now - m.ghost.start) / FADE_MS;
        if (k >= 1) m.ghost = null;
        else { jobs.push({ m, l: m.ghost, alpha: (1 - ease(k)) * dim, bold: 0 }); moving = true; }
      }
      if (m.label) {
        const k = clamp((now - m.since) / FADE_MS, 0, 1), p = clamp((now - m.pulse) / PULSE_MS, 0, 1);
        if (k < 1 || p < 1) moving = true;
        jobs.push({ m, l: m.label, alpha: ease(k) * dim, bold: p < 1 ? (1 - p) * (1 - p) : 0 });
      }
      if (m.id === st.selected) { chosen = m; continue; }
      c.globalAlpha = dim * (m.label ? 1 : .8);
      c.fillStyle = tints[m.site].dark ? theme.isolateWord : theme.dot;
      c.beginPath(); c.arc(m.x, m.y, m.label ? r : r * .85, 0, 7); c.fill();
    }
    if (chosen) {
      c.globalAlpha = 1;
      c.fillStyle = tints[chosen.site].dark ? theme.isolateWord : theme.dot;
      c.beginPath(); c.arc(chosen.x, chosen.y, r + .3, 0, 7); c.fill();
      c.strokeStyle = theme.fault; c.lineWidth = 2.2;
      c.beginPath(); c.arc(chosen.x, chosen.y, r + 4, 0, 7); c.stroke();
    }

    const letter = (job, ink) => {
      const { m, l } = job;
      c.font = font(l.size, l.bold); c.globalAlpha = job.alpha; c.fillStyle = ink;
      c.fillText(l.text, m.x + l.dx, m.y + l.dy);
      if (job.bold > .02) { c.strokeStyle = ink; c.lineWidth = job.bold * .8; c.lineJoin = 'round'; c.strokeText(l.text, m.x + l.dx, m.y + l.dy); }
    };
    const split = [];
    for (const job of jobs) {
      if (job.l.night === 0) letter(job, theme.word);
      else if (job.l.night === 1) letter(job, theme.isolateWord);
      else split.push(job);
    }
    // A word that runs from a light field onto the sea or the black territory changes ink exactly at the line.
    if (split.length) for (const [path, ink, rule] of [[lightPath, theme.word, 'nonzero'], [nightPath, theme.isolateWord, 'evenodd']]) {
      c.save(); applyWorld(c); c.clip(path, rule); c.setTransform(dpr, 0, 0, dpr, 0, 0);
      split.forEach(job => letter(job, ink));
      c.restore();
    }
    c.globalAlpha = 1;
    return moving;
  }

  // --- The loop: runs only while something is changing ------------------------------------------------------------------
  function tick(now) {
    raf = 0;
    if (dead || !W || !H) return;
    const t0 = performance.now();
    if (glide) {
      const k = clamp((now - glide.start) / VIEW_MS, 0, 1), e = ease(k);
      // Zoom evenly in log space, and keep the fixed point fixed.
      const z = glide.from.z * (glide.to.z / glide.from.z) ** e;
      const f = glide.to.z === glide.from.z ? e : (1 / glide.from.z - 1 / z) / (1 / glide.from.z - 1 / glide.to.z);
      setView({ z, x: lerp(glide.from.x, glide.to.x, f), y: lerp(glide.from.y, glide.to.y, f) });
      if (k >= 1) { glide = null; settleAt = 0; }
    }
    const eased = !still.matches && Math.abs(st.year - lastYear) <= NEAR_YEARS && st.year >= lastYear;
    if (clean.history === false) { clean.history = true; readHistory(now, eased && !clean.jump); lastYear = st.year; }
    const t1 = performance.now();
    const moving = now < settleAt || !!glide;
    if (clean.plate === false) {
      drawPlate(moving);
      clean.plate = !moving;                 // come back for the sharp version once the hand is still
    }
    let again = moving;
    const t2 = performance.now();
    if (clean.tint === false) { const m = drawTint(now); clean.tint = !m; again = again || m; }
    const t3 = performance.now();
    if (clean.place === false) { clean.place = true; place(now, !still.matches && !clean.jump && eased); clean.ink = false; }
    const t4 = performance.now();
    if (clean.ink === false) { const m = drawInk(now); clean.ink = !m; again = again || m; }
    clean.jump = clean.fresh = false;
    if (again && !raf) raf = requestAnimationFrame(tick);
    stats.frames++; stats.ms = performance.now() - t0; Object.assign(stats, { read: t1 - t0, plate: t2 - t1, tint: t3 - t2, place: t4 - t3, ink: performance.now() - t4 });
  }

  function setView(v) {
    const next = clampView(v, frame, W, H, fit);
    if (next.z === view.z && next.x === view.x && next.y === view.y) return false;
    view = next;
    const zoomed = view.z > 1.001;
    root.style.touchAction = zoomed ? 'none' : 'pan-y';     // at zoom 1 a swipe over the map scrolls the page
    if (resetButton.hidden === zoomed) resetButton.hidden = !zoomed;
    inButton.disabled = view.z > MAX_ZOOM - .01; outButton.disabled = !zoomed;
    dirty('plate', 'tint', 'place', 'ink');
    return true;
  }
  function moveTo(v, animate = true) {
    const to = clampView(v, frame, W, H, fit);
    if (!animate || still.matches) { glide = null; settleAt = 0; setView(to); return; }
    glide = { from: { ...view }, to, start: performance.now() };
    dirty('plate');
  }
  // Zoom so that the ground under a screen point stays under it.
  function zoomedAt(z, px, py, base = view) {
    z = clamp(z, 1, MAX_ZOOM);
    const s0 = fit * base.z, s1 = fit * z;
    return { z, x: (px - W / 2) / s0 + base.x - (px - W / 2) / s1, y: (py - H / 2) / s0 + base.y - (py - H / 2) / s1 };
  }
  function zoomBy(k) {
    const target = glide ? glide.to.z : view.z;
    const sel = marks.find(m => m.id === st.selected && m.node);
    const [px, py] = sel ? toScreen(sel.wx, sel.wy) : [W / 2, H / 2];
    const z = target * k < 1.12 ? 1 : target * k;
    moveTo(zoomedAt(z, clamp(px, 0, W), clamp(py, 0, H)));
  }

  // --- Pointer --------------------------------------------------------------------------------------------------------------
  const top = canvases.ink, pointers = new Map();
  let grip = null, lastTap = null;
  const local = e => { const b = root.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const hands = () => [...pointers.values()];

  function regrip() {
    const p = hands();
    if (p.length === 2) {
      const mid = [(p[0].x + p[1].x) / 2, (p[0].y + p[1].y) / 2];
      grip = { kind: 'pinch', gap: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) || 1, z: view.z, at: toWorld(...mid) };
    } else if (p.length === 1) grip = { kind: 'drag', x: p[0].x, y: p[0].y, from: { ...view } };
    else grip = null;
  }
  const down = e => {
    if (e.pointerType === 'mouse' && e.button) return;
    const [x, y] = local(e);
    glide = null;
    pointers.set(e.pointerId, { x, y, x0: x, y0: y, t: e.timeStamp, moved: false });
    if (pointers.size > 1) for (const p of pointers.values()) p.moved = true;    // two fingers are never a tap
    regrip();
  };
  const move = e => {
    const [x, y] = local(e), p = pointers.get(e.pointerId);
    if (!p) {
      if (e.pointerType === 'mouse') root.style.cursor = pick(x, y) != null ? 'pointer' : view.z > 1.001 ? 'grab' : 'default';
      return;
    }
    p.x = x; p.y = y;
    if (!p.moved && Math.hypot(x - p.x0, y - p.y0) > (e.pointerType === 'mouse' ? 4 : 9)) {
      p.moved = true;
      if (view.z > 1.001) { try { top.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ } }
    }
    if (!p.moved || !grip) return;
    settleAt = performance.now() + SETTLE_MS;
    if (grip.kind === 'pinch') {
      const [a, b] = hands(), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const z = clamp(grip.z * Math.hypot(a.x - b.x, a.y - b.y) / grip.gap, 1, MAX_ZOOM), s = fit * z;
      setView({ z, x: grip.at[0] - (mx - W / 2) / s, y: grip.at[1] - (my - H / 2) / s });
    } else if (view.z > 1.001) {
      root.style.cursor = 'grabbing';
      setView({ z: view.z, x: grip.from.x - (x - grip.x) / scale(), y: grip.from.y - (y - grip.y) / scale() });
    }
  };
  const up = e => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    pointers.delete(e.pointerId);
    const pinched = grip && grip.kind === 'pinch';
    regrip();
    if (pinched && view.z < 1.06) moveTo({ z: 1, x: 0, y: 0 });
    if (e.type === 'pointercancel' || p.moved || e.timeStamp - p.t > 700) return;
    root.style.cursor = '';
    const [x, y] = local(e);
    if (lastTap && e.timeStamp - lastTap.t < 320 && Math.hypot(x - lastTap.x, y - lastTap.y) < 28) {
      lastTap = null;
      moveTo(view.z > MAX_ZOOM * .8 ? { z: 1, x: 0, y: 0 } : zoomedAt(view.z * 2.1, x, y));
      return;                                // the first tap already chose the village
    }
    lastTap = { t: e.timeStamp, x, y };
    choose(pick(x, y));
  };
  const wheel = e => {
    const zoomingOut = e.deltaY > 0;
    if (zoomingOut && view.z <= 1.001 && !e.ctrlKey) return;          // nothing left to zoom out of: let the page scroll
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 120 : 1;
    const k = Math.exp(-clamp(e.deltaY * unit, -160, 160) * (e.ctrlKey ? .011 : .0021));
    glide = null; settleAt = performance.now() + SETTLE_MS;
    setView(zoomedAt(view.z * k < 1.01 ? 1 : view.z * k, ...local(e)));
  };
  // touch-action alone cannot say "one finger scrolls the page, two fingers zoom the map".
  const holdTouch = e => { if (e.cancelable && (e.touches.length > 1 || view.z > 1.001)) e.preventDefault(); };
  const holdGesture = e => e.preventDefault();
  top.addEventListener('pointerdown', down);
  top.addEventListener('pointermove', move);
  top.addEventListener('pointerup', up);
  top.addEventListener('pointercancel', up);
  top.addEventListener('wheel', wheel, { passive: false });
  top.addEventListener('touchstart', e => { if (e.touches.length > 1 && e.cancelable) e.preventDefault(); }, { passive: false });
  top.addEventListener('touchmove', holdTouch, { passive: false });
  root.addEventListener('gesturestart', holdGesture);

  function pick(px, py) {
    const points = marks.filter(m => m.node && m.x != null);
    const boxes = new Map(points.filter(m => m.label).map(m => [m.id, m.label.box]));
    return pickVillage(px, py, points, boxes, () => {
      const [x, y] = toWorld(px, py);
      return world.cells.findIndex(rings => inRings(rings, x, y));
    });
  }

  // --- Choosing a village ------------------------------------------------------------------------------------------------------
  function choose(id) {
    if (id !== st.selected) { st.selected = id; dirty('place', 'ink'); announce(); }
    for (const cb of listeners.select) cb(id);
  }
  let speakLater = 0;
  function announce() {
    clearTimeout(speakLater);
    speakLater = setTimeout(() => {
      const m = marks.find(v => v.id === st.selected);
      if (!m) { live.textContent = st.selected == null ? 'No village chosen.' : ''; return; }
      const node = readWord(history, m.id, st.concept, st.year);
      if (!node) { live.textContent = 'This village does not exist yet.'; return; }
      const name = roman(history.nameAt(m.id, st.year).word), language = languages.get(history.langAt(m.id, st.year));
      const Name = name.charAt(0).toUpperCase() + name.slice(1);
      live.textContent = `Village ${Name}. ${st.concept === '@name' ? 'Its name' : 'Word for ' + (CONCEPT[st.concept]?.gloss || st.concept)}: ${roman(node.word)}. Language: ${language ? language.name : 'unknown'}.`;
    }, 250);
  }
  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const key = e => {
    if (e.target !== root || e.altKey || e.metaKey || e.ctrlKey) return;
    const arrow = ARROWS[e.key];
    if (arrow) {
      const alive = marks.filter(m => m.node).map(m => ({ id: m.id, x: m.wx, y: m.wy }));
      const from = alive.find(p => p.id === st.selected);
      let next;
      if (from) next = nearestInDirection(alive, from, ...arrow);
      else next = alive.sort((a, b) => Math.hypot(a.x - view.x, a.y - view.y) - Math.hypot(b.x - view.x, b.y - view.y))[0];
      if (next) { choose(next.id); keepInSight(next); }
    } else if (e.key === 'Enter' || e.key === ' ') { if (st.selected != null) choose(st.selected); }
    else if (e.key === '+' || e.key === '=') zoomBy(1.7);
    else if (e.key === '-' || e.key === '_') zoomBy(1 / 1.7);
    else if (e.key === '0') api.resetView();
    else if (e.key === 'Escape' && st.selected != null) choose(null);
    else return;
    e.preventDefault();
  };
  root.addEventListener('keydown', key);
  function keepInSight(p) {
    const [x, y] = toScreen(p.x, p.y), room = Math.min(W, H) * .16;
    if (x < room || y < room || x > W - room || y > H - room) moveTo({ z: view.z, x: p.x, y: p.y });
  }

  // --- Size, theme, fonts ---------------------------------------------------------------------------------------------------------
  function resize() {
    const w = container.clientWidth, h = container.clientHeight, d = Math.min(2.5, window.devicePixelRatio || 1);
    if (!w || !h || (w === W && h === H && d === dpr)) return;
    W = w; H = h; dpr = d;
    for (const c of Object.values(canvases)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    fit = Math.min(W / (frame.x1 - frame.x0), H / (frame.y1 - frame.y0));
    whole = crisp = null; glide = null;
    view = clampView(view, frame, W, H, fit);
    layButtons();
    clean.jump = true;
    dirty('history', 'plate', 'tint', 'place', 'ink');
    if (raf) cancelAnimationFrame(raf);
    tick(performance.now());                 // now, not next frame: a resized canvas is blank until it is drawn
  }
  const observer = new ResizeObserver(resize);
  const fontsChanged = () => { widths.clear(); clean.jump = true; dirty('place', 'ink'); };

  function dress() {
    sheet.textContent = `
.drift-map{position:absolute;inset:0;overflow:hidden;background:${theme.sea};outline:none;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent;-webkit-touch-callout:none}
.drift-map:focus-visible::after{content:"";position:absolute;inset:0;border:3px solid ${theme.isolateWord};pointer-events:none}
.drift-map canvas{position:absolute;left:0;top:0;width:100%;height:100%;display:block}
.drift-map canvas:not(:nth-of-type(4)){pointer-events:none}
.drift-map-zoom{position:absolute;right:10px;bottom:10px;display:flex;flex-direction:column;border-radius:8px;overflow:hidden;background:${theme.sea};box-shadow:0 0 0 1px ${theme.seaInk}59;color:${theme.isolateWord}}
.drift-map-zoom button{width:44px;height:44px;margin:0;padding:0;border:0;border-top:1px solid ${theme.seaInk}40;background:none;color:inherit;display:grid;place-items:center;cursor:pointer;touch-action:manipulation}
.drift-map-zoom button:first-child,.drift-map-zoom button[hidden]+button{border-top:0}
.drift-map-zoom.flat{flex-direction:row}
.drift-map-zoom.left{right:auto;left:10px}
.drift-map-zoom.top{bottom:auto;top:10px}
.drift-map-zoom.flat button{border-top:0;border-left:1px solid ${theme.seaInk}40}
.drift-map-zoom.flat button:first-child,.drift-map-zoom.flat button[hidden]+button{border-left:0}
.drift-map-zoom button[hidden]{display:none}
.drift-map-zoom button:disabled{color:${theme.seaInk};opacity:.5;cursor:default}
.drift-map-zoom button:focus-visible{outline:3px solid ${theme.isolateWord};outline-offset:-3px}
@media(hover:hover){.drift-map-zoom button:not(:disabled):hover{background:${theme.seaShallow[1]}}}
.drift-map-live{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}`;
  }

  const api = {
    set(next) {
      let changed = false, placing = false;
      for (const k of ['year', 'concept', 'script', 'colour', 'focusLanguage']) {
        if (!(k in next) || next[k] === st[k]) continue;
        st[k] = next[k]; changed = true;
        if (k === 'concept' || k === 'script') clean.fresh = true;          // other words: letter the plate anew
        if (k === 'concept' && st.selected != null) announce();
      }
      if ('selected' in next && (next.selected ?? null) !== st.selected) { st.selected = next.selected ?? null; placing = true; announce(); }
      if (changed) dirty('history');
      if (placing) dirty('place', 'ink');
    },
    on(name, cb) { listeners[name]?.add(cb); return () => listeners[name]?.delete(cb); },
    setTheme(next) {
      theme = next; whole = crisp = null; clean.jump = true;
      for (const t of tints) t.to = t.now = null;
      dress(); dirty('history', 'plate', 'tint', 'place', 'ink');
    },
    zoomTo(id) {
      const m = marks.find(v => v.id === id);
      if (m) moveTo({ z: Math.max(view.z, 2.6), x: m.wx, y: m.wy });
    },
    resetView() { moveTo({ z: 1, x: 0, y: 0 }); },
    resize,
    destroy() {
      dead = true;
      cancelAnimationFrame(raf); clearTimeout(speakLater); observer.disconnect();
      document.fonts?.removeEventListener?.('loadingdone', fontsChanged);
      listeners.select.clear(); root.remove();
    },
    // For the dev page and tests only.
    debug: () => ({ ghosts: marks.filter(m => m.ghost).map(m => ({ id: m.id, text: m.ghost.text, box: m.ghost.box, start: m.ghost.start })), stats, view: { ...view }, W, H, scale: scale(), labels: marks.filter(m => m.label).map(m => ({ id: m.id, text: m.label.text, anchor: m.label.anchor, box: m.label.box, night: m.label.night })), alive: marks.filter(m => m.node).length, points: marks.filter(m => m.node).map(m => ({ id: m.id, x: m.x, y: m.y })) }),
  };

  dress();
  root.style.touchAction = 'pan-y';
  resetButton.hidden = true; outButton.disabled = true;
  resize();
  observer.observe(container);
  document.fonts?.ready?.then(() => { if (!dead) fontsChanged(); });
  document.fonts?.addEventListener?.('loadingdone', fontsChanged);
  // The map letters in italics that nothing else on the page may have asked for yet: fetch them outright.
  for (const weight of [400, 700]) document.fonts?.load?.(`italic ${weight} 16px "Gentium Plus"`, 'aāëŋθ').then(() => { if (!dead) fontsChanged(); }).catch(() => {});
  return api;
}

// A coarse raster of the world: which territory lies at a point (-1 = sea), and is there a hill glyph on it?
function groundGrid(world, step = 4) {
  const n = Math.ceil(world.size / step), site = new Int16Array(n * n).fill(-1), hill = new Uint8Array(n * n);
  world.cells.forEach((rings, id) => {
    for (let j = 0; j < n; j++) {
      const y = (j + .5) * step, cuts = [];
      for (const ring of rings) for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
        const [x1, y1] = ring[i], [x2, y2] = ring[k];
        if ((y1 > y) !== (y2 > y)) cuts.push((x2 - x1) * (y - y1) / (y2 - y1) + x1);
      }
      cuts.sort((a, b) => a - b);
      for (let i = 0; i + 1 < cuts.length; i += 2) for (let x = Math.ceil(cuts[i] / step - .5); (x + .5) * step < cuts[i + 1]; x++) if (x >= 0 && x < n) site[j * n + x] = id;
    }
  });
  // Lines a word had better not sit on: rivers count most, hill shading less.
  const mark = (x, y, reach, weight) => {
    for (let gy = Math.floor((y - reach) / step); gy <= (y + reach) / step; gy++) for (let gx = Math.floor((x - reach) / step); gx <= (x + reach) / step; gx++)
      if (gx >= 0 && gy >= 0 && gx < n && gy < n) hill[gy * n + gx] = Math.max(hill[gy * n + gx], weight);
  };
  for (const ridge of world.ridges || []) for (const [x, y, h] of ridge.pts) mark(x, y, 5 + 9 * (h || 0), 1);
  if (!world.ridges) for (const p of world.peaks) mark(p.x, p.y - 4, 5 + 9 * p.size, 1);
  for (const { pts } of world.rivers) for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], bits = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step);
    for (let k = 0; k <= bits; k++) mark(lerp(x0, x1, k / bits), lerp(y0, y1, k / bits), 1, 4);
  }
  return { n, step, site, hill };
}
