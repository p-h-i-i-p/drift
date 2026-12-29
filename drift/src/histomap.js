// The histomap: 3,000 years from left to right, one band per language, thickness = number of villages.
// It is also the time slider. The bands are painted once; only the red line moves while time runs.
import { languageColour } from './theme.js';
import { clamp } from './util.js';

const STEP_KEY = 25, STEP_PAGE = 250;
const UI = '"Familjen Grotesk", system-ui, sans-serif';

// Bell-shaped weights reaching back in time only, so a newborn language swells out of its parent
// instead of appearing before it was born. Weights sum to 1, so the total thickness is preserved.
function kernel(width) {
  const w = Array.from({ length: width + 1 }, (_, k) => 1 - Math.cos(2 * Math.PI * (k + 1) / (width + 2)));
  const total = w.reduce((a, b) => a + b, 0);
  return w.map(x => x / total);
}

// Pure layout in "village" units. Main-family bands are stacked in tree order and centred on 0;
// the highland family is stacked separately, from 0 down. bands[].top/bottom have one value per year.
export function layoutBands(history, { smooth = 5 } = {}) {
  const strata = history.strata, weights = kernel(smooth);
  const sorted = history.languages.slice().sort((a, b) => a.order - b.order);
  const series = lang => {
    const raw = strata.map(s => s.counts[lang.id] || 0);
    return raw.map((_, t) => weights.reduce((sum, w, k) => sum + w * raw[Math.max(0, t - k)], 0));
  };
  const stack = (langs, start) => {
    const at = strata.map((_, t) => start(t));
    return langs.map(({ lang, size }) => {
      const top = at.slice();
      size.forEach((v, t) => { at[t] += v; });
      return { id: lang.id, name: lang.name, language: lang, family: lang.family, size, top, bottom: at.slice() };
    });
  };
  const sized = fam => sorted.filter(l => (l.family === 'highland') === fam).map(lang => ({ lang, size: series(lang) }));
  const main = sized(false), high = sized(true);
  const total = part => strata.map((_, t) => part.reduce((s, p) => s + p.size[t], 0));
  const mainTotal = total(main), highTotal = total(high);
  return {
    years: strata.map(s => s.year), mainTotal, highTotal,
    main: stack(main, t => -mainTotal[t] / 2), highland: stack(high, () => 0),
    maxMain: Math.max(...mainTotal), maxHigh: Math.max(...highTotal, 0),
  };
}

// The longest stretch of a band that can hold a label `need` columns wide and `min` thick; the thickest wins.
export function labelSpot(thickness, need, min) {
  let best = null;
  for (let i = 0; i + need < thickness.length; i++) {
    let low = Infinity;
    for (let k = i; k <= i + need; k++) low = Math.min(low, thickness[k]);
    if (low >= min && (!best || low > best.low + .5)) best = { at: i, low };
  }
  return best;
}

export function createHistomap(el, { onChange, onDragStart }) {
  let history = null, theme = null, layout = null, year = 0, village = null, years = 3000;
  let w = 0, h = 0, geo = null, painted = '';
  const canvas = document.createElement('canvas'), names = document.createElement('canvas');
  const line = document.createElement('div'), flag = document.createElement('div');
  line.className = 'histo-line'; flag.className = 'histo-flag';
  canvas.setAttribute('aria-hidden', 'true'); names.setAttribute('aria-hidden', 'true'); flag.setAttribute('aria-hidden', 'true');
  el.append(canvas, line, names, flag);         // names lie above the red line: it passes behind them and never strikes one out
  el.tabIndex = 0;
  for (const [k, v] of Object.entries({ role: 'slider', 'aria-label': 'Time', 'aria-orientation': 'horizontal', 'aria-valuemin': 0, 'aria-valuemax': 3000 })) el.setAttribute(k, v);

  // Horizontal room: a little air on both sides so that year 0 and year 3000 can be grabbed.
  // TOP leaves clear space between the year flag (24 px) and the first band.
  const PAD = 20, TOP = 38, FOOT = 24;
  const xOf = y => PAD + (y / years) * (w - 2 * PAD);
  const yearOf = x => clamp(Math.round((x - PAD) / (w - 2 * PAD) * years), 0, years);

  function measure() {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    w = r.width; h = r.height;
    return true;
  }

  function geometry() {
    const gap = layout.maxHigh ? 5 : 0, room = h - TOP - FOOT - gap;
    const unit = room / (layout.maxMain + layout.maxHigh || 1);
    const mid = TOP + layout.maxMain * unit / 2, highTop = TOP + layout.maxMain * unit + gap;
    const place = (band, base) => ({ ...band, y0: band.top.map(v => base + v * unit), y1: band.bottom.map(v => base + v * unit) });
    geo = { unit, bottom: h - FOOT, bands: [...layout.main.map(b => place(b, mid)), ...layout.highland.map(b => place(b, highTop))], xs: layout.years.map(xOf) };
  }

  // Band outline, drawn to a point where the band begins and ends.
  function trace(ctx, band) {
    const from = 0, to = geo.xs.length - 1;
    let first = -1, last = -1;
    for (let t = from; t <= to; t++) if (band.size[t] > .01) { if (first < 0) first = t; last = t; }
    if (first < 0) return false;
    first = Math.max(from, first - 1); last = Math.min(to, last + 1);
    ctx.beginPath();
    for (let t = first; t <= last; t++) ctx.lineTo(geo.xs[t], band.y0[t]);
    for (let t = last; t >= first; t--) ctx.lineTo(geo.xs[t], band.y1[t]);
    ctx.closePath();
    return true;
  }

  function paint() {
    if (!history || !theme || !measure()) return;
    geometry();
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    for (const c of [canvas, names]) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // years
    ctx.font = `400 13px ${UI}`; ctx.fillStyle = theme.soft; ctx.strokeStyle = theme.line; ctx.lineWidth = 1; ctx.textBaseline = 'alphabetic';
    for (let y = 0; y <= years; y += 500) {
      const x = Math.round(xOf(y)) + .5;
      ctx.beginPath(); ctx.moveTo(x, TOP - 6); ctx.lineTo(x, h - FOOT + 5); ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillText(String(y), x, h - 4);
    }

    // bands
    ctx.lineJoin = 'round';
    for (const band of geo.bands) {
      if (!trace(ctx, band)) continue;
      ctx.fillStyle = languageColour(band.language, theme); ctx.fill();
      // black on a dark page needs a light edge to be seen at all
      const night = band.family === 'highland';
      if (!night || theme.name === 'dark') { ctx.strokeStyle = night ? theme.soft : theme.border; ctx.lineWidth = .8; ctx.stroke(); }
    }

    // the selected village's own line of descent: outline the band it belonged to, for as long as it did
    if (village != null) {
      ctx.strokeStyle = theme.ink; ctx.lineWidth = 1.7;
      for (const run of descent(history, village, layout.years)) {
        const band = geo.bands.find(b => b.id === run.lang);
        if (band) for (const edge of [band.y0, band.y1]) {
          ctx.beginPath();
          for (let t = run.from; t <= run.to; t++) ctx.lineTo(geo.xs[t], edge[t]);
          ctx.stroke();
        }
      }
    }

    // names, where a band is thick enough to carry one
    const top = names.getContext('2d');
    top.setTransform(dpr, 0, 0, dpr, 0, 0); top.clearRect(0, 0, w, h);
    top.font = `500 13px ${UI}`; top.textAlign = 'center'; top.textBaseline = 'middle';
    const col = geo.xs.length > 1 ? geo.xs[1] - geo.xs[0] : 1;
    for (const band of geo.bands) {
      const need = Math.ceil((top.measureText(band.name).width + 14) / col);
      const spot = labelSpot(band.size.map(v => v * geo.unit), need, 14);
      if (!spot) continue;
      const mid = spot.at + Math.round(need / 2);
      const x = geo.xs[mid], y = (band.y0[mid] + band.y1[mid]) / 2, wide = top.measureText(band.name).width + 8, tall = Math.min(16, spot.low - 2);
      top.save(); trace(top, band); top.clip(); top.fillStyle = languageColour(band.language, theme); top.fillRect(x - wide / 2, y - tall / 2, wide, tall); top.restore();
      top.fillStyle = band.family === 'highland' ? theme.isolateWord : theme.word;
      top.fillText(band.name, x, y + .5);
    }
    line.style.height = `${h - FOOT + 5}px`;
    move();
  }

  function move() {
    if (!w) return;
    const x = xOf(year);
    line.style.transform = `translateX(${x}px)`;
    const fw = flag.offsetWidth || 50;
    flag.style.transform = `translateX(${clamp(x - fw / 2, 0, w - fw)}px)`;
  }

  function describe() {
    const y = String(Math.round(year));
    if (flag.textContent !== y) flag.textContent = y;
    el.setAttribute('aria-valuenow', y);
    if (!history) return;
    const s = history.strata[Math.min(history.strata.length - 1, Math.floor(year / history.step))];
    const n = Object.values(s.counts).filter(Boolean).length;
    el.setAttribute('aria-valuetext', `Year ${y}, ${n} ${n === 1 ? 'language' : 'languages'} spoken`);
  }

  // Pointer: a mouse grabs at once. A finger must first show that it means sideways (or lift again: a tap),
  // otherwise scrolling the page past the strip would throw the reader to another century.
  let drag = null;
  const pick = e => onChange(yearOf(e.clientX - el.getBoundingClientRect().left));
  el.addEventListener('pointerdown', e => {
    if (e.button) return;
    drag = { id: e.pointerId, x: e.clientX, live: e.pointerType !== 'touch' };
    try { el.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
    if (drag.live) { onDragStart?.(); pick(e); }
  });
  el.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.live && Math.abs(e.clientX - drag.x) > 3) { drag.live = true; onDragStart?.(); }
    if (drag.live) pick(e);
  });
  el.addEventListener('pointerup', e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.live) { onDragStart?.(); pick(e); }
    drag = null;
  });
  el.addEventListener('pointercancel', () => { drag = null; });
  el.addEventListener('keydown', e => {
    const to = { ArrowLeft: year - STEP_KEY, ArrowDown: year - STEP_KEY, ArrowRight: year + STEP_KEY, ArrowUp: year + STEP_KEY,
      PageDown: year - STEP_PAGE, PageUp: year + STEP_PAGE, Home: 0, End: years }[e.key];
    if (to === undefined || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault(); onDragStart?.(); onChange(clamp(Math.round(to), 0, years));
  });

  const ro = new ResizeObserver(() => { const k = `${el.clientWidth}x${el.clientHeight}`; if (k !== painted) { painted = k; paint(); } });
  ro.observe(el);

  return {
    set({ year: y, village: v } = {}) {
      if (y !== undefined && y !== year) { year = y; describe(); move(); }
      if (v !== undefined && v !== village) { village = v; paint(); }
    },
    setHistory(next) { el.classList.remove('empty'); history = next; years = next.years; layout = layoutBands(next); village = null; el.setAttribute('aria-valuemax', years); describe(); paint(); },
    setTheme(t) { theme = t; paint(); },
    repaint: paint,
    get dragging() { return !!drag?.live; },
  };
}

// Which language the selected village (or, before it was founded, the village its people came from) spoke, as runs of steps.
export function descent(history, village, years) {
  const runs = [];
  years.forEach((y, t) => {
    let v = history.villages[village];
    while (v && v.founded > y && v.parent != null) v = history.villages[v.parent];
    const lang = v ? history.langAt(v.id, y) : null;
    const last = runs[runs.length - 1];
    if (last && last.lang === lang) last.to = t; else if (lang != null) runs.push({ lang, from: last ? t - 1 : t, to: t });
  });
  return runs;
}
