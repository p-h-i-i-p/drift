// Drift's voice: a small Klatt-style formant synthesiser. No samples, no speechSynthesis, no libraries.
//
// How a word becomes sound:
//   1. layout()  gives every segment a start and an end (stress, length, final lengthening, geminates).
//   2. score()   turns the segments into smooth control curves ("tracks") and a list of noise bursts.
//   3. render()  runs a glottal pulse train through a cascade of formant resonators that follow the tracks,
//                then adds the noise (hisses, bursts) through its own band-pass filters.
// Everything random (breath, jitter) comes from a generator seeded with the word, so a word always sounds the same.
import { rng, hash, clamp, lerp } from './util.js';

export const SAMPLE_RATE = 22050;
const FS = SAMPLE_RATE;
const STEP = 32;              // samples between control updates (1.45 ms)
const OVER = 4;               // glottal source is made at 4x and filtered down, so pulses do not alias
const NASAL = '\u0303', LONG = 'ː', HIGH = '˥', LOW = '˩';
const db = x => Math.pow(10, x / 20);

// ---------------------------------------------------------------------------------------------------------------
// Sound data (Hz, for an adult male-sized vocal tract)
// ---------------------------------------------------------------------------------------------------------------

// f: first three formants. len: inherent length. g: level correction, so close vowels are not lost next to open ones.
const VOWELS = {
  i: { f: [280, 2280, 3000], len: 0.90, g: 1.12 },
  y: { f: [285, 1850, 2250], len: 0.92, g: 1.12 },
  ɨ: { f: [315, 1620, 2450], len: 0.90, g: 1.10 },
  u: { f: [310, 750, 2300], len: 0.92, g: 1.12 },
  e: { f: [410, 2060, 2650], len: 0.98, g: 1.12 },
  ø: { f: [410, 1480, 2200], len: 0.98, g: 1.12 },
  ə: { f: [500, 1430, 2450], len: 0.82, g: 1.12 },
  o: { f: [440, 830, 2400], len: 1.00, g: 1.00 },
  ɛ: { f: [580, 1840, 2540], len: 1.04, g: 1.00 },
  ɔ: { f: [600, 960, 2450], len: 1.06, g: 0.95 },
  æ: { f: [710, 1650, 2450], len: 1.12, g: 1.00 },
  a: { f: [770, 1270, 2500], len: 1.10, g: 1.00 },
};

// Where the tongue and lips aim for each place of articulation. on(vowel) gives the formants at the edge of the
// consonant: a "locus" pulled part of the way towards the neighbouring vowel. tr: transition time in seconds.
const toward = (locus, share) => v => lerp(locus, v, share);
const PLACES = {
  labial:    { f1: 240, f2: toward(780, 0.66), f3: toward(2150, 0.5), tr: 0.042 },
  labiodent: { f1: 270, f2: toward(950, 0.62), f3: toward(2250, 0.5), tr: 0.045 },
  dental:    { f1: 280, f2: toward(1420, 0.45), f3: toward(2650, 0.35), tr: 0.048 },
  alveolar:  { f1: 250, f2: toward(1800, 0.38), f3: toward(2700, 0.30), tr: 0.056 },
  postalv:   { f1: 260, f2: toward(2000, 0.28), f3: toward(2550, 0.30), tr: 0.060 },
  palatal:   { f1: 260, f2: toward(2300, 0.15), f3: toward(2950, 0.20), tr: 0.068 },
  velar:     { f1: 260, f2: velarF2, f3: velarF3, tr: 0.074 },
  labiovel:  { f1: 290, f2: toward(680, 0.12), f3: toward(2200, 0.30), tr: 0.080 },
  uvular:    { f1: 470, f2: toward(980, 0.40), f3: toward(2550, 0.40), tr: 0.060 },
  open:      { f1: null, f2: v => v, f3: v => v, tr: 0.030 },   // h and the glottal stop borrow the vowel's shape
};
// Velars: F2 and F3 pinch together, and where they meet depends on the vowel ("key" against "coo").
function velarF2(v) {
  const x = [600, 800, 1270, 1850, 2300], y = [760, 960, 1620, 2130, 2380];
  for (let i = 1; i < x.length; i++) if (v <= x[i] || i === x.length - 1) return lerp(y[i - 1], y[i], (v - x[i - 1]) / (x[i] - x[i - 1]));
}
function velarF3(v3, v2) { return Math.max(velarF2(v2) + 380, lerp(2150, v3, 0.3)); }

// Noise colours: bands are [centre, bandwidth, relative level dB, steepness 1|2]. 'F2' centres follow the vowel.
const HISS = {
  s:   [[5600, 1500, 0, 2], [7900, 2600, -2, 2], [4300, 900, -13, 2]],
  ʃ:   [[2750, 620, 0, 2], [3900, 1300, -2, 2], [5900, 2200, -10, 2]],
  f:   [[1300, 1300, -4, 1], [3600, 3000, -4, 1], [7800, 4000, -1, 1]],
  θ:   [[1800, 1000, -14, 1], [5200, 2200, 0, 2], [7600, 3000, -1, 2]],
  ɸ:   [[1050, 1000, 0, 1], [2300, 2200, -8, 1], [6000, 5000, -15, 1]],
  x:   [['F2', 420, 0, 2], [3500, 1100, -14, 2]],
  xʷ:  [[850, 380, 0, 2], [2500, 900, -18, 2]],
  ʁ:   [[1150, 450, 0, 2], [2500, 800, -10, 2]],
  ɬ:   [[1600, 330, -5, 2], [3250, 800, -4, 2], [5000, 1900, 0, 2], [7300, 2600, -4, 2]],
};
// Bursts: the pop when a closure opens.
const POP = {
  labial:   [[650, 900, 0, 1], [1700, 2200, -7, 1]],
  alveolar: [[4000, 1700, 0, 2], [6000, 2800, -3, 1]],
  velar:    [['F2', 520, 0, 2], [4300, 1500, -13, 2]],
  labiovel: [[850, 420, 0, 2], [2700, 1000, -15, 2]],
  uvular:   [[1100, 480, 0, 2], [2700, 900, -12, 2]],
};

// kind, place, voiced; dur: total seconds; vot: from release to full voicing; noise/level: hiss and its level (dB, against a stressed "a").
const C = {
  p:  { kind: 'stop', place: 'labial', dur: 0.112, vot: 0.022, pop: 'labial', level: -17 },
  b:  { kind: 'stop', place: 'labial', voiced: true, dur: 0.078, vot: 0.006, pop: 'labial', level: -22 },
  t:  { kind: 'stop', place: 'alveolar', dur: 0.112, vot: 0.030, pop: 'alveolar', level: -9 },
  d:  { kind: 'stop', place: 'alveolar', voiced: true, dur: 0.072, vot: 0.009, pop: 'alveolar', level: -17 },
  k:  { kind: 'stop', place: 'velar', dur: 0.114, vot: 0.040, pop: 'velar', level: -9 },
  g:  { kind: 'stop', place: 'velar', voiced: true, dur: 0.074, vot: 0.012, pop: 'velar', level: -16 },
  q:  { kind: 'stop', place: 'uvular', dur: 0.116, vot: 0.034, pop: 'uvular', level: -9 },
  kʷ: { kind: 'stop', place: 'labiovel', dur: 0.122, vot: 0.034, pop: 'labiovel', level: -12, round: 0.045 },
  gʷ: { kind: 'stop', place: 'labiovel', voiced: true, dur: 0.080, vot: 0.010, pop: 'labiovel', level: -16, round: 0.045 },
  ʔ:  { kind: 'glottal', place: 'open', dur: 0.075 },
  ts: { kind: 'affricate', place: 'alveolar', dur: 0.140, hiss: 's', level: -11, open: 0.072 },
  dz: { kind: 'affricate', place: 'alveolar', voiced: true, dur: 0.112, hiss: 's', level: -13, open: 0.058 },
  tʃ: { kind: 'affricate', place: 'postalv', dur: 0.145, hiss: 'ʃ', level: -8, open: 0.078 },
  dʒ: { kind: 'affricate', place: 'postalv', voiced: true, dur: 0.114, hiss: 'ʃ', level: -11, open: 0.058 },
  ɸ:  { kind: 'fricative', place: 'labial', dur: 0.095, hiss: 'ɸ', level: -22 },
  β:  { kind: 'fricative', place: 'labial', voiced: true, dur: 0.062, hiss: 'ɸ', level: -31, av: 0.36 },
  f:  { kind: 'fricative', place: 'labiodent', dur: 0.105, hiss: 'f', level: -20 },
  v:  { kind: 'fricative', place: 'labiodent', voiced: true, dur: 0.068, hiss: 'f', level: -26, av: 0.30 },
  θ:  { kind: 'fricative', place: 'dental', dur: 0.105, hiss: 'θ', level: -21 },
  ð:  { kind: 'fricative', place: 'dental', voiced: true, dur: 0.062, hiss: 'θ', level: -28, av: 0.36 },
  s:  { kind: 'fricative', place: 'alveolar', dur: 0.120, hiss: 's', level: -11 },
  z:  { kind: 'fricative', place: 'alveolar', voiced: true, dur: 0.085, hiss: 's', level: -16, av: 0.20 },
  ʃ:  { kind: 'fricative', place: 'postalv', dur: 0.122, hiss: 'ʃ', level: -8 },
  ʒ:  { kind: 'fricative', place: 'postalv', voiced: true, dur: 0.085, hiss: 'ʃ', level: -14, av: 0.20 },
  x:  { kind: 'fricative', place: 'velar', dur: 0.108, hiss: 'x', level: -14 },
  ɣ:  { kind: 'fricative', place: 'velar', voiced: true, dur: 0.066, hiss: 'x', level: -24, av: 0.36 },
  xʷ: { kind: 'fricative', place: 'labiovel', dur: 0.112, hiss: 'xʷ', level: -14, round: 0.040 },
  ɬ:  { kind: 'fricative', place: 'alveolar', dur: 0.118, hiss: 'ɬ', level: -14, f2: toward(1380, 0.22), lead: 0.020 },   // slips into a plain l just before a vowel
  ʁ:  { kind: 'fricative', place: 'uvular', voiced: true, dur: 0.080, hiss: 'ʁ', level: -20, av: 0.42 },
  h:  { kind: 'aspirate', place: 'open', dur: 0.075 },
  m:  { kind: 'nasal', place: 'labial', dur: 0.075, f: [260, 1000, 2200], zero: [1450, 1220] },
  n:  { kind: 'nasal', place: 'alveolar', dur: 0.070, f: [260, 1450, 2450], zero: [1750, 1330] },
  ɲ:  { kind: 'nasal', place: 'palatal', dur: 0.082, f: [260, 2050, 2700], zero: [2600, 2000] },
  ŋ:  { kind: 'nasal', place: 'velar', dur: 0.078, f: [270, 1150, 2350], zero: [3300, 2500] },
  l:  { kind: 'liquid', place: 'alveolar', dur: 0.068, f: [340, 1300, 2750], share: 0.22, av: 0.50, zero: [2100, 1800], tr: 0.045 },
  ʎ:  { kind: 'liquid', place: 'palatal', dur: 0.082, f: [290, 2050, 2800], share: 0.10, av: 0.45, zero: [2450, 2150], tr: 0.065 },
  r:  { kind: 'rhotic', place: 'alveolar', dur: 0.044, f: [430, 1420, 2100] },
  w:  { kind: 'glide', place: 'labiovel', dur: 0.070, f: [300, 660, 2200], av: 0.55 },
  j:  { kind: 'glide', place: 'palatal', dur: 0.068, f: [265, 2330, 3050], av: 0.60 },
};
const TRILL = 1 / 27;       // seconds per beat of the tongue tip

// ---------------------------------------------------------------------------------------------------------------
// 1. Layout: tokens with times
// ---------------------------------------------------------------------------------------------------------------

function parseWord(word) {
  const out = [];
  for (const raw of String(word ?? '').normalize('NFD').split('.')) {
    const stress = raw.includes("'"), s = raw.replace(/'/g, '');
    const base = [...s][0];
    if (!base) continue;
    if (VOWELS[base] && !C[s]) {
      out.push({ s, v: VOWELS[base], base, stress, nasal: s.includes(NASAL), long: s.includes(LONG), tone: s.includes(HIGH) ? 1 : s.includes(LOW) ? -1 : 0 });
    } else if (C[s]) {
      const last = out[out.length - 1];
      if (last && last.c && last.s === s && last.count < 2) last.count = 2;       // same consonant twice = one long consonant
      else out.push({ s, c: C[s], count: 1 });
    }                                                                              // anything unknown is skipped, never fatal
  }
  return out;
}

function layout(word, { rate = 1, final = true } = {}) {
  const segs = parseWord(word);
  const speed = clamp(+rate || 1, 0.3, 3);
  let t = 0.012;
  const lastV = segs.findLastIndex(x => x.v);
  segs.forEach((g, i) => {
    const prev = segs[i - 1], next = segs[i + 1];
    if (g.v) {
      let d = (g.stress ? 0.132 : 0.088) * g.v.len;
      if (g.long) d *= 1.7;
      if (next && next.v || prev && prev.v) d *= 0.88;              // the two halves of a diphthong share their time
      if (next && next.c && isVoiced(next.c)) d *= 1.08;
      if (i === lastV) d *= (i === segs.length - 1 ? 1.42 : 1.12) * (final ? 1 : 0.85);
      g.dur = d / speed;
    } else {
      const c = g.c;
      let d = c.dur;
      if (c.kind === 'rhotic') {
        // a tap between vowels, a short trill elsewhere, a full trill when doubled
        const between = prev && (prev.v || prev.c.kind !== 'rhotic') && next && next.v;
        g.beats = g.count > 1 ? 3 : between ? 1 : 2;
        d = g.beats === 1 ? c.dur : g.beats * TRILL + 0.012;
        g.dur = d;                                                   // a tongue tip flaps at its own speed
      } else {
        if (g.count > 1) d *= c.kind === 'stop' || c.kind === 'affricate' ? 1.95 : 1.85;
        if ((prev && prev.c) || (next && next.c)) d *= 0.86;         // clusters are squeezed a little
        if (!prev && !isVoiced(c) && (c.kind === 'stop' || c.kind === 'affricate')) d = Math.min(d, 0.02 + (c.vot || c.open));      // a silent closure at the start is only delay
        if (!prev && c.kind === 'glottal') d = 0.02;
        g.dur = d / Math.sqrt(speed) / Math.sqrt(speed > 1 ? speed : 1);
      }
    }
    g.start = t; g.end = t += g.dur;
    // the moment the closure opens
    if (g.c && g.c.vot != null) g.rel = g.end - Math.min(g.c.vot, g.dur * 0.6);
    if (g.c && g.c.open) g.rel = g.end - Math.min(g.c.open * (g.count > 1 ? 1.15 : 1), g.dur * 0.75);
  });
  return { segs, end: t };
}
const isVoiced = c => !!c.voiced || ['nasal', 'liquid', 'rhotic', 'glide'].includes(c.kind);

// Where each segment sits, in seconds. Handy for tests and for lighting up letters as they are spoken.
export function timeline(word, opts = {}) {
  return layout(word, opts).segs.map(g => ({ s: g.s, start: g.start, end: g.end, release: g.rel ?? null }));
}

// ---------------------------------------------------------------------------------------------------------------
// 2. Score: control curves and noise events
// ---------------------------------------------------------------------------------------------------------------

// A curve through points in time order, eased between points, so nothing in the voice ever jumps.
class Track {
  constructor(rest) { this.t = []; this.v = []; this.rest = rest; this.i = 0; }
  add(t, v) {
    const n = this.t.length;
    this.t.push(n && t <= this.t[n - 1] ? this.t[n - 1] + 2e-4 : t); this.v.push(v);
    return this;
  }
  at(t) {                       // must be asked in increasing time order
    const T = this.t, V = this.v, n = T.length;
    if (!n) return this.rest;
    while (this.i < n && T[this.i] <= t) this.i++;
    if (this.i === 0) return V[0];
    if (this.i === n) return V[n - 1];
    const a = T[this.i - 1], x = (t - a) / (T[this.i] - a);
    return V[this.i - 1] + (V[this.i] - V[this.i - 1]) * x * x * (3 - 2 * x);
  }
}

function score(word, opts) {
  const { segs, end } = layout(word, opts);
  const k = {
    f1: new Track(500), f2: new Track(1500), f3: new Track(2500),
    av: new Track(0),            // voice through the mouth
    bar: new Track(0),           // voice heard through closed lips: the murmur inside b d g
    ah: new Track(0),            // breath through the mouth
    nas: new Track(0),           // how open the nose is, 0..1
    np: new Track(1500), nz: new Track(1500),   // pole and zero of the closed-off mouth in m n ɲ ŋ, l ʎ (equal = no effect)
    damp: new Track(1),          // bandwidth multiplier
    rd: new Track(1.1),          // glottal shape: 0.6 pressed .. 2.5 breathy
    st: new Track(0),            // melody in semitones
    creak: new Track(0),
  };
  const noise = [];
  const near = (i, dir) => { for (let j = i + dir; segs[j]; j += dir) if (segs[j].v) return segs[j]; return null; };
  const slow = 1 / Math.sqrt(clamp(+opts.rate || 1, 0.3, 3));
  const anyTone = segs.some(g => g.tone);

  // vowel aims, with unstressed vowels a shade closer to the middle
  for (const g of segs) if (g.v) {
    const m = g.stress || g.long ? 0 : 0.05;
    g.f = [lerp(g.v.f[0], 480, m), lerp(g.v.f[1], 1450, m), lerp(g.v.f[2], 2450, m)];
    if (g.nasal) { g.f = [g.f[0] + (g.f[0] < 350 ? 80 : g.f[0] < 450 ? 85 : 0), g.f[1] * 0.97, g.f[2]]; }
    g.gain = (g.stress ? 1 : 0.72) * g.v.g;
  }
  // formants at the edge of consonant c next to vowel v
  const edge = (c, v) => {
    const f = v ? v.f : [500, 1450, 2450], p = PLACES[c.place];
    if (c.f && c.kind !== 'nasal') { const q = c.share ?? 0.06; return c.f.map((x, i) => lerp(x, f[i], q)); }
    return [p.f1 == null ? f[0] : lerp(p.f1, f[0], 0.12), (c.f2 || p.f2)(f[1]), p.f3(f[2], f[1])];
  };

  segs.forEach((g, i) => {
    const prev = segs[i - 1], next = segs[i + 1], t0 = g.start, t1 = g.end, d = g.dur;
    const setF = (t, f) => { k.f1.add(t, f[0]); k.f2.add(t, f[1]); k.f3.add(t, f[2]); };

    if (g.v) {
      // ---- vowel: glide in from the neighbour, hold, glide out
      const trOf = n => !n ? 0 : n.v ? Math.min(0.055, 0.42 * Math.min(d, n.dur)) : (n.c.tr ?? PLACES[n.c.place].tr) * slow;
      let tin = trOf(prev), tout = trOf(next);
      if (prev && prev.c && prev.c.round) tin += prev.c.round * 0.6;
      // breath after a voiceless stop already covers part of the glide
      const from = prev && prev.rel != null && prev.c.kind === 'stop' ? prev.rel : t0;
      const room = (t1 - from) * 0.84;
      if (tin + tout > room) { const q = room / (tin + tout); tin *= q; tout *= q; }
      const inn = from + tin, out = t1 - tout;
      k.f1.add(prev && prev.v ? inn : from + tin * 0.72, g.f[0]).add(next && next.v ? out : t1 - tout * 0.72, g.f[0]);
      k.f2.add(inn, g.f[1]).add(out, g.f[1]);
      k.f3.add(inn, g.f[2]).add(out, g.f[2]);

      // loudness: quick rise, gentle arch, soft end
      const a = g.gain, sharp = prev && prev.c;
      const rise = !prev ? 0.045 : prev.v ? 0.03 : { stop: 0.014, affricate: 0.02, fricative: 0.022, nasal: 0.014, liquid: 0.018, glide: 0.04, aspirate: 0.035, glottal: 0.006, rhotic: 0.010 }[prev.c.kind];
      if (!prev) k.av.add(t0 - 0.008, 0);
      k.av.add(t0 + Math.min(rise, d * 0.3), a * (sharp || !prev ? 0.92 : 0.95));
      k.av.add(t0 + d * 0.42, a);
      if (!next) {
        k.av.add(t0 + d * 0.68, a * 0.82).add(t1 - 0.004, a * 0.18).add(t1 + 0.04, 0);
        k.ah.add(t0 + d * 0.6, 0).add(t1, 0.035).add(t1 + 0.05, 0);
      } else {
        const fall = next.v ? 0.03 : { stop: 0.012, affricate: 0.012, fricative: 0.022, nasal: 0.012, liquid: 0.018, glide: 0.04, aspirate: 0.03, glottal: 0.014, rhotic: 0.010 }[next.c.kind];
        k.av.add(t1 - Math.min(fall, d * 0.3), a * (next.v ? 0.95 : 0.86));
      }

      // glottis: relaxed at the edges of the word, firmer under stress
      const firm = g.stress ? 0.80 : 1.0;
      k.rd.add(t0 + d * 0.1, !prev ? 1.5 : firm + 0.25).add(t0 + d * 0.4, firm).add(t0 + d * 0.65, next ? firm : 1.05);
      if (!next) k.rd.add(t1, 1.9);

      // nose: fully open for a nasal vowel, leaking a little next to a nasal consonant
      const N = x => x && x.c && x.c.kind === 'nasal';
      const own = g.nasal ? 1 : 0;
      k.nas.add(t0 + Math.min(0.03, d * 0.25), Math.max(own, N(prev) ? 0.45 : 0));
      k.nas.add(t0 + d * 0.5, own);
      k.nas.add(t1 - Math.min(0.008, d * 0.1), Math.max(own, N(next) ? 0.6 : 0));
      k.damp.add(t0 + 0.012, 1).add(t1 - 0.012, 1);
      // the open nose adds a weak extra peak near 1000 Hz with a notch above it (not for a-like vowels, whose own F2 sits there)
      const [np, nz] = !g.nasal || Math.abs(g.f[1] - 1180) < 260 ? [1500, 1500] : g.f[1] > 1400 ? [950, 1230] : [1150, 1480];
      k.np.add(t0 + 0.012, np).add(t1 - 0.012, np);
      k.nz.add(t0 + 0.012, nz).add(t1 - 0.012, nz);

      // melody
      const last = !segs.slice(i + 1).some(x => x.v);
      const drop = opts.final === false ? 0.35 : 1;
      let s0, s1, s2;
      if (g.tone) { const up = g.tone > 0; s0 = up ? 4.4 : -3.8; s1 = up ? 5 : -4.8; s2 = up ? 4.6 : -5.6; if (last && !up) s2 -= 0.6; }
      else if (anyTone) { s0 = g.stress ? 0.8 : 0.2; s1 = g.stress ? 0.8 : 0; s2 = last ? -1.4 * drop : 0; }
      else if (g.stress) { s0 = 1.4; s1 = 3.2; s2 = last ? -3.4 * drop : 0.9; }
      else { const before = segs.slice(i + 1).some(x => x.stress); s0 = before ? 0.2 : -0.6; s1 = before ? 0.4 : -1.0; s2 = last ? -3.8 * drop : s1; }
      const nudge = prev && prev.c && !['nasal', 'liquid', 'glide', 'rhotic'].includes(prev.c.kind) ? (isVoiced(prev.c) ? -0.5 : 0.4) : 0;
      k.st.add(t0 + 0.004, s0 + nudge).add(t0 + d * (g.stress ? 0.42 : 0.35), s1).add(t1 - 0.004, s2);
      return;
    }

    // ---- consonants
    const c = g.c, p = PLACES[c.place];
    const pv = near(i, -1), nv = near(i, 1);
    const e0 = edge(c, pv || nv), e1 = edge(c, nv || pv);
    const loud = Math.max(prev && prev.v ? prev.gain : 0, next && next.v ? next.gain : 0) || 0.8;
    const f2a = p.f2((pv || nv || { f: [0, 1450] }).f[1]), f2b = p.f2((nv || pv || { f: [0, 1450] }).f[1]);
    const bands = (set, from, to) => set.map(([f, bw, lev, n]) => f === 'F2' ? { f: from, to, bw, lev, n } : { f, to: f, bw, lev, n });
    const strong = nv && nv.stress ? 0 : -1.5;                     // consonants before the stressed vowel are crisper
    const smooth = () => { k.nas.add(t0 + 0.01, 0).add(t1 - 0.01, 0); };

    if (c.kind === 'stop' || c.kind === 'affricate') {
      const rel = g.rel, breath = c.vot || 0;
      setF(t0, e0); setF(rel, e1);
      if (c.round) setF(rel + c.round * 0.5, e1);
      if (c.kind === 'affricate') setF(t1, e1);
      k.av.add(t0 + 0.004, 0).add(c.voiced ? (c.kind === 'stop' ? rel + 0.001 : t1 - 0.012) : t1 - 0.002, 0);
      if (c.voiced) {
        k.bar.add(t0 - 0.006, 0).add(t0 + 0.012, prev ? 0.62 : 0.45).add(rel - 0.012, 0.42).add(rel + 0.010, c.kind === 'stop' ? 0 : 0.30);
        if (c.kind === 'affricate') k.bar.add(t1 - 0.01, 0.3).add(t1 + 0.01, 0);
      }
      k.st.add(t0 + 0.01, c.voiced ? -0.8 : 0.2);
      if (c.kind === 'stop') {
        const weak = next && next.c ? -7 : !next ? -4 : 0;
        noise.push({ t0: rel - 0.0008, t1: rel + (c.voiced ? 0.018 : 0.030), pop: c.voiced ? 0.005 : 0.0075, bands: bands(POP[c.pop], f2b * 1.04, f2b * 1.04), level: c.level + weak + strong });
        if (!c.voiced) {
          const puff = next && next.c ? 0.05 : 0.17;
          const tail = next ? t1 + 0.012 : t1 + 0.03;
          k.ah.add(rel - 0.001, 0).add(rel + 0.007, puff).add(Math.max(rel + 0.009, t1 - 0.006), puff * 0.75).add(tail, 0);
          // velars and uvulars keep scraping for a moment after they open
          if (breath > 0.032) noise.push({ t0: rel, t1: t1 + 0.004, att: 0.004, dec: 0.02, bands: bands(POP[c.pop], f2b * 1.04, lerp(f2b, nv ? nv.f[1] : f2b, 0.5)), level: c.level - 9 + weak });
        } else if (!next) {                                       // final b d g: a hint of voice as the mouth opens
          k.av.add(rel + 0.012, 0.16).add(t1 + 0.03, 0);
        }
      } else {
        noise.push({ t0: rel - 0.001, t1: t1 + 0.010, att: 0.004, dec: 0.030, bands: bands(HISS[c.hiss]), level: c.level + strong, buzz: c.voiced ? 0.5 : 0 });
        noise.push({ t0: rel - 0.001, t1: rel + 0.02, pop: 0.005, bands: bands(c.hiss === 's' ? POP.alveolar : HISS['ʃ']), level: c.level + 1 + strong });
      }
      smooth();
    } else if (c.kind === 'glottal') {
      setF(t0, e0); setF(t1, e1);
      if (prev) k.av.add(t0 + 0.006, 0);
      k.av.add(t1 - 0.003, 0);
      if (prev) { k.creak.add(t0 - 0.065, 0).add(t0 - 0.018, 1); k.rd.add(t0, 0.6); }
      k.creak.add(t1 + 0.010, 1).add(t1 + 0.050, 0); k.rd.add(t1, 0.6);
      noise.push({ t0: t1 - 0.002, t1: t1 + 0.012, pop: 0.004, bands: bands([[900, 1200, 0, 1]]), level: -26 });
      smooth();
    } else if (c.kind === 'fricative') {
      setF(t0, e0); setF(t1, e1);
      if (c.round) k.f2.add(t1 + c.round * 0.5, e1[1]);
      const av = c.voiced ? c.av * loud : 0;
      if (prev) k.av.add(t0 + 0.014, av); else k.av.add(t0 - 0.004, 0).add(t0 + 0.03, av);
      if (c.lead && next && isVoiced(next.c || { voiced: true })) k.av.add(t1 - c.lead - 0.012, av).add(t1 - 0.010, 0.30 * loud);
      else k.av.add(t1 - 0.010, av);
      if (!next && c.voiced) k.av.add(t1 + 0.02, 0);
      if (c.voiced) {
        k.bar.add(t0 - 0.01, 0).add(t0 + 0.02, 0.30).add(t1 - 0.02, 0.26).add(t1 + 0.012, 0);
        k.rd.add(t0 + 0.015, 1.6).add(t1 - 0.01, 1.6);
        k.st.add((t0 + t1) / 2, -0.5);
      }
      k.damp.add(t0 + 0.014, c.voiced ? 1.7 : 1.4).add(t1 - 0.012, c.voiced ? 1.7 : 1.4);
      const soft = next ? 0 : -2;
      noise.push({
        t0: t0 - 0.012, t1: t1 + 0.012, att: prev ? 0.030 : 0.045, dec: next ? 0.028 : 0.060,
        bands: bands(HISS[c.hiss], f2a, f2b), level: c.level + strong + soft, buzz: c.voiced ? 0.65 : 0,
      });
      smooth();
    } else if (c.kind === 'aspirate') {
      // h is a whispered copy of the vowel next to it; between vowels the voice never quite stops
      setF(t0, e0); setF(t1, e1);
      const between = prev && prev.v && next && next.v, av = between ? 0.16 * loud : 0;
      if (prev) k.av.add(t0 + 0.012, av);
      k.av.add(t1 - 0.012, av);
      const puff = 0.30 / Math.sqrt((nv || pv || { v: { g: 1 } }).v.g);
      k.ah.add(t0 - 0.014, 0).add(t0 + d * 0.35, puff).add(t1 - d * 0.25, puff * 0.9).add(t1 + 0.03, 0);
      k.damp.add(t0 + 0.012, 1.7).add(t1 - 0.012, 1.7);
      if (between) k.rd.add(t0 + 0.01, 2.2).add(t1, 2.2);
      smooth();
    } else if (c.kind === 'nasal') {
      const hum = 0.50 * loud / Math.max(0.8, 1);
      // the mouth shuts and opens at once, so the formants step quickly at both edges
      setF(t0, [Math.max(e0[0], 300), e0[1], e0[2]]);
      setF(t0 + 0.012, c.f); setF(t1 - 0.010, c.f);
      setF(t1 + 0.001, [Math.max(e1[0], 330), e1[1], e1[2]]);
      if (!prev) k.av.add(t0 - 0.006, 0);
      k.av.add(t0 + (prev ? 0.008 : 0.03), hum).add(t1 - 0.006, hum * (next ? 1 : 0.5));
      if (!next) k.av.add(t1 + 0.03, 0);
      k.nas.add(t0 + 0.004, 0.85).add(t1 - 0.002, 0.85);
      k.np.add(t0 + 0.012, c.zero[1]).add(t1 - 0.010, c.zero[1]);
      k.nz.add(t0 + 0.012, c.zero[0]).add(t1 - 0.010, c.zero[0]);
      k.damp.add(t0 + 0.010, 1.5).add(t1 - 0.008, 1.5);
      k.rd.add((t0 + t1) / 2, 1.3);
    } else if (c.kind === 'liquid' || c.kind === 'glide') {
      const av = c.av * loud, edgeT = c.kind === 'liquid' ? 0.014 : d * 0.35;
      setF(t0 + (c.kind === 'liquid' ? 0.006 : d * 0.40), e0);
      setF(t1 - (c.kind === 'liquid' ? 0.004 : d * 0.40), e1);
      if (!prev) k.av.add(t0 - 0.006, 0);
      k.av.add(t0 + (prev ? edgeT : 0.03), av).add(t1 - edgeT * 0.8, av * (next ? 1 : 0.6));
      if (!next) k.av.add(t1 + 0.04, 0);
      if (c.zero) {
        k.np.add(t0 + 0.012, c.zero[1]).add(t1 - 0.008, c.zero[1]);
        k.nz.add(t0 + 0.012, c.zero[0]).add(t1 - 0.008, c.zero[0]);
      }
      k.damp.add(t0 + d * 0.3, 1.35).add(t1 - d * 0.3, 1.35);
      k.rd.add((t0 + t1) / 2, 1.3);
      smooth();
    } else if (c.kind === 'rhotic') {
      // each beat: the tongue tip touches (short dip, murmur only), then lets a flash of open sound through
      const beat = g.beats === 1 ? d : (d - 0.012) / g.beats;
      setF(t0 + 0.006, e0);
      if (!prev) k.av.add(t0 - 0.02, 0).add(t0 - 0.002, 0.45 * loud);
      for (let b = 0; b < g.beats; b++) {
        const a = t0 + b * beat, open = b < g.beats - 1 || !next || next.c ? 0.60 * loud : 0.7 * loud;
        const shut = a + beat * 0.22, lift = a + beat * (g.beats === 1 ? 0.66 : 0.52);
        k.av.add(shut, 0.07 * loud).add(lift, 0.09 * loud);
        k.bar.add(a, 0).add(shut, 0.26).add(lift, 0.26).add(a + beat * 0.9, 0);
        if (g.beats > 1) k.av.add(a + beat * 0.80, open).add(a + beat * 0.98, open * 0.95);
        k.f1.add(shut, 320).add(lift, 330);
        if (g.beats > 1) k.f1.add(a + beat * 0.85, 460);
        noise.push({ t0: lift - 0.001, t1: lift + 0.012, pop: 0.003, bands: bands([[1800, 1500, 0, 1], [3500, 2000, -4, 1]]), level: -29 });
      }
      k.f2.add(t1 - 0.004, e1[1]); k.f3.add(t1 - 0.004, e1[2]);
      if (!next) k.av.add(t1 + 0.03, 0);
      k.damp.add(t0 + 0.008, 1.3).add(t1 - 0.008, 1.3);
      smooth();
    }
  });
  return { k, noise, segs, end };
}

// ---------------------------------------------------------------------------------------------------------------
// 3. Render
// ---------------------------------------------------------------------------------------------------------------

// Liljencrants-Fant glottal pulse (flow derivative) from the single shape parameter Rd (Fant 1995), one cycle = 0..1.
const lfCache = new Map();
function lfPulse(rd) {
  const key = Math.round(clamp(rd, 0.5, 2.6) * 50);
  let p = lfCache.get(key);
  if (p) return p;
  const Rd = key / 50;
  const Ra = (-1 + 4.8 * Rd) / 100, Rk = (22.4 + 11.8 * Rd) / 100;
  const Rg = Rk / (4 * ((0.11 * Rd) / (0.5 + 1.2 * Rk) - Ra));
  const tp = 1 / (2 * Rg), te = tp * (1 + Rk), tb = 1 - te, w = Math.PI / tp;
  let eps = 1 / Ra;
  for (let i = 0; i < 60; i++) eps = (1 - Math.exp(-eps * tb)) / Ra;
  const tail = Math.exp(-eps * tb);
  const back = -(1 / (eps * Ra)) * ((1 - tail) / eps - tb * tail);
  // growth rate of the open phase, chosen so one whole pulse adds up to zero (no DC)
  const area = al => {
    const s = Math.sin(w * te), co = Math.cos(w * te), E0 = -1 / s;
    return E0 * ((al * s - w * co) + w * Math.exp(-al * te)) / (al * al + w * w) + back;
  };
  let lo = -20, hi = 200;
  const up = area(lo) > 0;
  for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; if ((area(mid) > 0) === up) lo = mid; else hi = mid; }
  const al = (lo + hi) / 2;
  p = { te, tp, w, al, eps, tail, scale: 1 / (eps * Ra), E0: -1 / (Math.exp(al * te) * Math.sin(w * te)) };
  lfCache.set(key, p);
  return p;
}

// Low-pass used to come down from 4x to the output rate.
const DECIM = (() => {
  const n = 32, h = new Float64Array(n); let sum = 0;
  for (let i = 0; i < n; i++) {
    const x = i - (n - 1) / 2, fc = 0.42 / OVER;
    const sinc = Math.sin(2 * Math.PI * fc * x) / (Math.PI * x);
    h[i] = sinc * (0.54 - 0.46 * Math.cos(2 * Math.PI * i / (n - 1))); sum += h[i];
  }
  return h.map(x => x / sum);
})();

// Small fast noise source, roughly bell-shaped, unit variance.
function noiseGen(seed) {
  let a = (seed >>> 0) || 1;
  const u = () => { a ^= a << 13; a ^= a >>> 17; a ^= a << 5; return (a >>> 0) / 4294967296; };
  return () => (u() + u() + u() - 1.5) * 2;
}

const REST = [3480, 4350, 5450, 6500, 7550, 8600, 9650];          // F4 and up: fixed, they give the voice its colour
const REST_BW = [170, 230, 320, 420, 520, 650, 800];

function render(word, { pitch = 120, tract = 1, rate = 1, final = true, shift = 0 } = {}) {
  pitch = clamp(+pitch || 120, 50, 500); tract = clamp(+tract || 1, 0.7, 1.6);
  const { k, noise, segs, end } = score(word, { rate, final });
  if (!segs.length) return new Float32Array(Math.round(FS * 0.05));
  const N = Math.ceil((end + 0.07) * FS), out = new Float64Array(N), buzz = new Float32Array(N);
  const r = rng(hash(word) + '/voice'), hiss = noiseGen(hash(word) ^ 0x9e3779b9);

  // Resonator bank, y = A x + B y1 + C y2. Filters 0..2 are F1..F3, then the fixed upper formants.
  // Moving filters slide a little every sample (dA, dB, dC): changing them in steps would crackle.
  const top = REST.map((f, i) => [f * tract, REST_BW[i] * tract]).filter(([f]) => f < FS / 2 - 700);
  const nR = 3 + top.length, nM = 3, T = 1 / FS, tau = 2 * Math.PI * T;
  const A = new Float64Array(nR), B = new Float64Array(nR), D = new Float64Array(nR), y1 = new Float64Array(nR), y2 = new Float64Array(nR);
  const dA = new Float64Array(nM), dB = new Float64Array(nM), dD = new Float64Array(nM);
  const slide = (cur, step, i, goal, jump) => { if (jump) { cur[i] = goal; step[i] = 0; } else step[i] = (goal - cur[i]) / STEP; };
  const tune = (i, f, bw, jump) => {
    const q = Math.exp(-Math.PI * bw * T), c = -q * q, b = 2 * q * Math.cos(tau * f);
    if (i >= nM) { A[i] = 1 - b - c; B[i] = b; D[i] = c; return; }
    slide(A, dA, i, 1 - b - c, jump); slide(B, dB, i, b, jump); slide(D, dD, i, c, jump);
  };
  top.forEach(([f, bw], i) => tune(3 + i, f, bw));
  // Two pole-zero pairs: the nose, and the side branch in nasals and laterals. m = [pole b, pole c, zero b, zero c].
  const pairs = [0, 1].map(() => ({ m: new Float64Array(4), d: new Float64Array(4), x1: 0, x2: 0, y1: 0, y2: 0 }));
  const tunePair = (p, fp, bp, fz, bz, jump) => {
    let q = Math.exp(-Math.PI * bp * T); slide(p.m, p.d, 0, 2 * q * Math.cos(tau * fp), jump); slide(p.m, p.d, 1, -q * q, jump);
    q = Math.exp(-Math.PI * bz * T); slide(p.m, p.d, 2, 2 * q * Math.cos(tau * fz), jump); slide(p.m, p.d, 3, -q * q, jump);
  };
  // the voice bar: only the lowest harmonics get through closed lips
  const barQ = Math.exp(-Math.PI * 170 * T), barC = -barQ * barQ, barB = 2 * barQ * Math.cos(tau * 170), barA = 1 - barB - barC;
  let b1 = 0, b2 = 0;

  // slow natural wobble
  const w1 = r.range(0, 6.28), w2 = r.range(0, 6.28), w3 = r.range(0, 6.28);
  const ring = new Float64Array(64); let head = 0;
  let phase = 1, inc = 0, pulse = lfPulse(1.2), shim = 1, openness = 0, cycle = 0;
  const level = Math.pow(120 / pitch, 0.86);      // more pulses per second carry more energy: keep voices equally loud
  let av = 0, ah = 0, bar = 0, dav = 0, dah = 0, dbar = 0, f0 = pitch, rd = 1.2, creak = 0, hollow = 1, shelf = 0;
  const total = end;

  for (let n = 0; n < N; n++) {
    if (n % STEP === 0) {
      const t = (n + STEP) / FS, first = n === 0;
      const nas = k.nas.at(t), damp = k.damp.at(t);
      const wob = 1 + 0.006 * Math.sin(2 * Math.PI * 3.1 * t + w1), wob2 = 1 + 0.007 * Math.sin(2 * Math.PI * 2.3 * t + w2);
      const f1 = k.f1.at(t) * tract * wob, f2 = k.f2.at(t) * tract * wob2, f3 = k.f3.at(t) * tract;
      const wide = Math.sqrt(tract);
      // a voice cannot put F1 under its own pitch
      tune(0, Math.max(f1, f0 * 1.05), (48 + 0.05 * f1) * damp * wide * (1 + 1.3 * nas), first);
      tune(1, Math.max(f2, f1 + 150), (62 + 0.022 * f2) * damp * wide * (1 + 0.35 * nas), first);
      tune(2, Math.max(f3, f2 + 200), (95 + 0.022 * f3) * damp * wide * (1 + 0.3 * nas), first);
      // open nose: a low hum near 250 Hz and a notch above it that hollows out F1
      const poleN = 260 * tract; const zeroN = lerp(poleN, Math.min(430 * tract, (f1 + poleN) / 2 + 20), nas);
      tunePair(pairs[0], poleN, 130, zeroN, 130, first);
      hollow = Math.pow(zeroN / poleN, 1.3);             // make up most of the level the notch takes away
      const np = k.np.at(t) * tract, nz = k.nz.at(t) * tract; tunePair(pairs[1], np, 180, nz, 180, first);
      const nav = Math.max(0, k.av.at(t)), nah = Math.max(0, k.ah.at(t)), nbar = Math.max(0, k.bar.at(t));
      dav = (nav - av) / STEP; dah = (nah - ah) / STEP; dbar = (nbar - bar) / STEP;
      rd = k.rd.at(t); creak = k.creak.at(t);
      const st = k.st.at(t) + shift - 1.0 * (t / total) - 9 * creak;
      const flutter = 1 + 0.004 * (Math.sin(2 * Math.PI * 5.3 * t + w3) + Math.sin(2 * Math.PI * 7.9 * t + w1));
      f0 = pitch * Math.pow(2, st / 12) * flutter;
    }
    av += dav; ah += dah; bar += dbar;

    // glottal pulses at 4x
    for (let o = 0; o < OVER; o++) {
      phase += inc;
      if (phase >= 1 || inc === 0) {
        phase = inc === 0 ? 0 : phase - 1; cycle++;
        const rough = 0.006 + 0.10 * creak;
        inc = f0 * (1 + rough * (r.next() * 2 - 1)) / (FS * OVER);
        shim = 1 + (0.04 + 0.35 * creak) * (r.next() * 2 - 1);
        pulse = lfPulse(rd);
      }
      let e;
      if (phase < pulse.te) e = pulse.E0 * Math.exp(pulse.al * phase) * Math.sin(pulse.w * phase);
      else e = -pulse.scale * (Math.exp(-pulse.eps * (phase - pulse.te)) - pulse.tail);
      ring[head] = e * shim; head = (head + 1) & 63;
    }
    let g = 0;
    for (let i = 0; i < DECIM.length; i++) g += DECIM[i] * ring[(head - 1 - i) & 63];
    // how open the glottis is: breath and buzz-hiss come in puffs, once per pulse
    const op = phase < pulse.te ? Math.sin(Math.PI * phase / pulse.te) : 0;
    openness += (op - openness) * 0.2;
    buzz[n] = openness;

    // breath rides on the voice, most of it while the glottis is open
    const voiced = Math.min(1, av * 3);
    const breathy = ah + av * (0.013 + 0.024 * Math.max(0, rd - 1));
    shelf += (g - shelf) * SHELF;
    let x = av * (g + BRIGHT * (g - shelf)) * GAIN_V * level * hollow + breathy * hiss() * (1 - voiced * 0.65 * (1 - openness)) * GAIN_H;

    for (const p of pairs) {
      const m = p.m, d = p.d; m[0] += d[0]; m[1] += d[1]; m[2] += d[2]; m[3] += d[3];
      const y = (1 - m[0] - m[1]) / (1 - m[2] - m[3]) * (x - m[2] * p.x1 - m[3] * p.x2) + m[0] * p.y1 + m[1] * p.y2;
      p.x2 = p.x1; p.x1 = x; p.y2 = p.y1; p.y1 = y; x = y;
    }
    for (let i = 0; i < nM; i++) { A[i] += dA[i]; B[i] += dB[i]; D[i] += dD[i]; }
    for (let i = 0; i < nR; i++) { const y = A[i] * x + B[i] * y1[i] + D[i] * y2[i]; y2[i] = y1[i]; y1[i] = y; x = y; }
    const low = barA * g + barB * b1 + barC * b2; b2 = b1; b1 = low;
    out[n] = x + bar * low * GAIN_B * level;
  }

  noise.forEach((e, i) => addNoise(out, buzz, e, noiseGen(hash(word + '#' + i)), tract));
  return out;
}

// One hiss or pop: white noise through band-pass filters, scaled to an exact level, shaped by an envelope.
function addNoise(out, buzz, e, gen, tract) {
  const a = Math.max(0, Math.round(e.t0 * FS)), b = Math.min(out.length, Math.round(e.t1 * FS)), n = b - a;
  if (n < 8) return;
  const warm = 200, mix = new Float64Array(n), size = Math.pow(tract, 0.55);      // hiss depends on the small front cavity: scales less
  const src = new Float64Array(n + warm); for (let i = 0; i < src.length; i++) src[i] = gen();
  for (const band of e.bands) {
    const st = new Float64Array(8), g = db(band.lev), move = band.to !== band.f;
    let c0 = 0, a1 = 0, a2 = 0, a0 = 1, sum = 0;
    const tmp = new Float64Array(n);
    for (let i = 0; i < src.length; i++) {
      if (i === 0 || (move && i % STEP === 0)) {
        const f = Math.min(lerp(band.f, band.to, clamp((i - warm) / n, 0, 1)) * size, 9800), w = 2 * Math.PI * f / FS;
        const al = Math.sin(w) * Math.min(band.bw, f * 1.4) / (2 * f);
        a0 = 1 + al; c0 = al / a0; a1 = -2 * Math.cos(w) / a0; a2 = (1 - al) / a0;
      }
      let x = src[i];
      for (let s = 0; s < band.n; s++) {
        const o = s * 4, y = c0 * (x - st[o + 1]) - a1 * st[o + 2] - a2 * st[o + 3];
        st[o + 1] = st[o]; st[o] = x; st[o + 3] = st[o + 2]; st[o + 2] = y; x = y;
      }
      if (i >= warm) { tmp[i - warm] = x; sum += x * x; }
    }
    const k = g / Math.sqrt(sum / n + 1e-12);
    for (let i = 0; i < n; i++) mix[i] += tmp[i] * k;
  }
  let sum = 0; for (let i = 0; i < n; i++) sum += mix[i] * mix[i];
  const k = db(e.level) / Math.sqrt(sum / n + 1e-12);
  const ease = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
  for (let i = 0; i < n; i++) {
    const t = i / FS, left = (n - i) / FS;
    let env;
    if (e.pop) env = ease(t / 0.0012) * Math.exp(-t / e.pop) * ease(left / 0.004);
    else env = ease(t / e.att) * ease(left / e.dec);
    if (e.buzz) env *= 1 - e.buzz + e.buzz * 1.5 * buzz[a + i];
    out[a + i] += mix[i] * k * env;
  }
}

// Calibrated so that a steady stressed "a" comes out with RMS 1, breath of 1 likewise.
// Voice brightness: lift the glottal source above about 2 kHz, where a pure model pulse is duller than a real voice.
const SHELF = 1 - Math.exp(-2 * Math.PI * 1800 / FS), BRIGHT = 2.6;
const GAIN_V = 0.95, GAIN_H = 0.35, GAIN_B = 1.1;

// Tame peaks, remove DC and rumble, set the level, soften both ends.
function finish(x) {
  const N = x.length, out = new Float32Array(N), q = Math.exp(-2 * Math.PI * 45 / FS), drive = 1.1;
  const top = () => { let p = 0; for (let i = 0; i < N; i++) p = Math.max(p, Math.abs(x[i])); return p; };
  const before = top();
  if (!(before > 1e-9)) return out;                                // also catches NaN: silence rather than noise
  let hp = 0, px = 0;
  for (let i = 0; i < N; i++) {
    const y = Math.tanh(x[i] / before * drive);                    // gentle limiter: quiet parts gain a little
    hp = q * (hp + y - px); px = y; x[i] = hp;
  }
  const k = 0.8 / top(), inn = Math.round(0.004 * FS), off = Math.round(0.014 * FS);
  for (let i = 0; i < N; i++) out[i] = x[i] * k * Math.min(1, i / inn, (N - 1 - i) / off);
  return out;
}

// One word. opts: pitch in Hz, tract (1 man-sized, 1.17 woman-sized, 1.3 child-sized), rate (2 = twice as fast).
export function synth(word, opts) {
  return finish(render(word, opts || {}));
}

// Several words with short pauses. marks[i] = second at which word i starts.
export function synthPhrase(words, opts) {
  const list = [].concat(words ?? []), o = opts || {}, speed = clamp(+o.rate || 1, 0.3, 3), marks = [], parts = [];
  let at = 0;
  list.forEach((w, i) => {
    const last = i === list.length - 1;
    // words before the last one stay up in the air a little, and the whole phrase drifts down
    const x = finish(render(w, { ...o, final: last, shift: list.length > 1 ? -1.6 * i / (list.length - 1) + 0.6 : 0 }));
    marks.push(at / FS); parts.push([at, x]);
    at += x.length + (last ? 0 : Math.round(0.13 * FS / speed));
  });
  const samples = new Float32Array(at);
  for (const [from, x] of parts) samples.set(x, from);
  return { samples, marks };
}

// ---------------------------------------------------------------------------------------------------------------
// 4. Playing it in a browser
// ---------------------------------------------------------------------------------------------------------------

const AudioCtx = () => globalThis.AudioContext || globalThis.webkitAudioContext;
const quiet = fn => { try { return fn(); } catch { return undefined; } };

// speak() must be called from a tap or click (browsers only allow sound then). It never throws and its promise always
// resolves: true if the words played to the end, false if they were cut short. Without audio it keeps silent time,
// so anything drawn along with the words still advances.
export function createSpeaker() {
  let ctx = null, room = null, broken = false, current = null;
  // The very first word is slow to make while the browser is still compiling this file: practise once, unheard.
  if (AudioCtx()) setTimeout(() => (globalThis.requestIdleCallback || (f => f()))(() => quiet(() => synth("t.'a.s.a"))), 900);

  function audio() {
    const Ctx = AudioCtx();
    if (!Ctx || broken) return null;
    if (ctx && ctx.state === 'closed') ctx = room = null;
    if (!ctx) {
      ctx = quiet(() => new Ctx({ latencyHint: 'interactive' })) || quiet(() => new Ctx()) || null;
      if (!ctx) { broken = true; return null; }
      room = quiet(() => buildRoom(ctx)) || null;
      // iPhones may refuse sound on 'pointerup' yet allow it on the 'touchend' that follows: wake it then.
      const wake = () => { if (ctx && ctx.state === 'suspended') quiet(() => { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); }); };
      for (const type of ['touchend', 'click', 'keydown']) globalThis.addEventListener?.(type, wake, true);
    }
    if (ctx.state !== 'running') quiet(() => { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); });
    return ctx;
  }

  function speak(wordOrWords, opts) {
    const o = opts || {}, words = [].concat(wordOrWords ?? []).filter(w => typeof w === 'string' && w);
    stop();
    if (!words.length) return Promise.resolve(true);
    // make (and wake) the audio first, while the browser still sees this as the tap
    const ac = audio();
    const phrase = quiet(() => words.length === 1 ? { samples: synth(words[0], o), marks: [0] } : synthPhrase(words, o));
    if (!phrase) return Promise.resolve(false);
    const { samples, marks } = phrase, length = samples.length / FS;

    return new Promise(resolve => {
      const run = { node: null, gain: null, timer: 0, done: false };
      const wall = () => (globalThis.performance ? performance.now() : Date.now()) / 1000;
      let next = 0, t0 = 0, sounding = false;
      if (ac) quiet(() => {
        const node = ac.createBufferSource(), gain = ac.createGain();
        node.buffer = toBuffer(ac, samples);
        node.connect(gain); gain.connect(room || ac.destination);
        t0 = ac.currentTime + 0.012;
        node.start(t0);
        run.node = node; run.gain = gain; sounding = true;
      });
      // Follow the audio clock. If it stands still for half a second (sound blocked, phone call), carry on in silence.
      let pos = 0, clock = -1, seen = wall();
      const now = () => {
        const w = wall();
        if (sounding) {
          const c = ac.currentTime;
          if (c !== clock) { clock = c; seen = w; return pos = c - t0 - Math.min(0.25, ac.outputLatency || ac.baseLatency || 0); }
          if (w - seen < 0.5) return pos;
          sounding = false; quiet(() => run.node.stop());
        }
        return Math.max(0, pos) + w - seen;
      };
      run.finish = whole => {
        if (run.done) return;
        run.done = true; clearInterval(run.timer);
        if (current === run) current = null;
        resolve(whole);
      };
      const tick = () => {
        if (run.done) return;
        const t = now();
        while (!run.done && next < marks.length && t >= marks[next]) { const i = next++; if (typeof o.onWord === 'function') quiet(() => o.onWord(i)); }
        if (t >= length) run.finish(true);
      };
      run.timer = setInterval(tick, 16);
      current = run;
      tick();
    });
  }

  function stop() {
    const run = current;
    if (!run) return;
    current = null;
    if (run.node) quiet(() => {                                    // a tiny fade, so cutting off never clicks
      const t = ctx.currentTime, g = run.gain.gain;
      g.setValueAtTime(1, t); g.linearRampToValueAtTime(0, t + 0.02);
      run.node.stop(t + 0.03);
    });
    run.finish(false);
  }

  return { speak, stop, get supported() { return !!AudioCtx() && !broken; } };
}

// Some older browsers refuse 22050 Hz buffers: then stretch the samples to the device's own rate.
function toBuffer(ac, samples) {
  try {
    const b = ac.createBuffer(1, samples.length, FS); b.getChannelData(0).set(samples); return b;
  } catch {
    const ratio = FS / ac.sampleRate, n = Math.max(1, Math.floor(samples.length / ratio)), b = ac.createBuffer(1, n, ac.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) { const x = i * ratio, j = Math.floor(x), p = samples[j] || 0; d[i] = p + ((samples[j + 1] || 0) - p) * (x - j); }
    return b;
  }
}

// A trace of a small room: a few early echoes and a short soft tail, well under the voice.
function buildRoom(ac) {
  const input = ac.createGain(), wet = ac.createGain(), conv = ac.createConvolver();
  const sr = ac.sampleRate, n = Math.round(0.22 * sr), ir = ac.createBuffer(2, n, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch), gen = noiseGen(977 + ch * 31); let low = 0;
    for (let i = 0; i < n; i++) { low += (gen() - low) * 0.35; const t = i / sr; d[i] = t < 0.008 ? 0 : low * Math.exp(-t / 0.045) * Math.min(1, (n - i) / (0.02 * sr)); }
  }
  conv.buffer = ir;                                                // the browser evens out its loudness
  wet.gain.value = 0.10;
  input.connect(ac.destination); input.connect(conv); conv.connect(wet); wet.connect(ac.destination);
  return input;
}

export const _internals = { render, score, layout, VOWELS, C };       // for tests and tuning only
