import test from 'node:test';
import assert from 'node:assert/strict';
import { synth, synthPhrase, createSpeaker, timeline, SAMPLE_RATE as FS, _internals } from '../src/voice.js';

const CONS = 'p b t d k g q ʔ kʷ gʷ ɸ β f v θ ð s z ʃ ʒ x ɣ xʷ h ts dz tʃ dʒ m n ɲ ŋ l ʎ ɬ r ʁ w j'.split(' ');
const VOWELS = 'i y ɨ u e ø ə o ɛ ɔ æ a'.split(' ');
const NAS = '\u0303';

// ---------------------------------------------------------------- measuring tools
const cut = (x, a, b) => x.subarray(Math.max(0, Math.round(a * FS)), Math.min(x.length, Math.round(b * FS)));
const seg = (word, i, from = 0, to = 1, o) => { const g = timeline(word, o)[i], d = g.end - g.start; return cut(synth(word, o), g.start + d * from, g.start + d * to); };
const rms = x => { let s = 0; for (const v of x) s += v * v; return Math.sqrt(s / Math.max(1, x.length)); };
function spectrum(x, n = 2048) {                       // power spectrum, Hann windowed, naive but fine for short pieces
  const m = Math.min(n, x.length), out = new Float64Array(n / 2), re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < m; i++) re[i] = x[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (m - 1)));
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
    const a = -2 * Math.PI * k / len, c = Math.cos(a), s = Math.sin(a), p = i + k, q = p + len / 2;
    const tr = re[q] * c - im[q] * s, ti = re[q] * s + im[q] * c; re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
  }
  for (let i = 0; i < n / 2; i++) out[i] = re[i] ** 2 + im[i] ** 2;
  return out;
}
const band = (x, lo, hi) => { const S = spectrum(x), hz = FS / 2048; let s = 0; for (let i = 0; i < S.length; i++) if (i * hz >= lo && i * hz < hi) s += S[i]; return s / x.length; };
const centroid = x => { const S = spectrum(x), hz = FS / 2048; let a = 0, b = 0; S.forEach((p, i) => { a += p * i * hz; b += p; }); return a / b; };
function pitchOf(x, lo = 60, hi = 420) {               // autocorrelation
  let best = 0, at = 0;
  for (let L = Math.floor(FS / hi); L <= FS / lo; L++) { let s = 0, a = 0, b = 0; for (let i = 0; i + L < x.length; i++) { s += x[i] * x[i + L]; a += x[i] ** 2; b += x[i + L] ** 2; } s /= Math.sqrt(a * b) + 1e-12; if (s > best + 0.02) { best = s; at = L; } }
  return FS / at;
}
function formants(x) {                                 // linear prediction at 11025 Hz, resonances from the polynomial's roots
  const fs = FS / 2, n0 = x.length >> 1, y = new Float64Array(n0), P = 12;
  for (let i = 0; i < n0; i++) { let s = 0; for (let k = -12; k <= 12; k++) { const h = k ? Math.sin(Math.PI * k * 0.48) / (Math.PI * k) : 0.48; s += h * (0.5 + 0.5 * Math.cos(Math.PI * k / 13)) * (x[2 * i + k] || 0); } y[i] = s; }
  const z = y.map((v, i) => (v - 0.96 * (y[i - 1] || 0)) * (0.54 - 0.46 * Math.cos(2 * Math.PI * i / (n0 - 1))));
  const R = Array.from({ length: P + 1 }, (_, L) => { let s = 0; for (let i = L; i < n0; i++) s += z[i] * z[i - L]; return s; });
  let a = [1], E = R[0] * 1.000001;
  for (let i = 1; i <= P; i++) { let k = 0; for (let j = 0; j < i; j++) k -= a[j] * R[i - j]; k /= E; const b = a.concat(0); for (let j = 1; j <= i; j++) b[j] = (a[j] ?? 0) + k * a[i - j]; a = b; E *= 1 - k * k; }
  let roots = Array.from({ length: P }, (_, i) => [Math.cos(i * 2.4 + 0.4) * 0.9, Math.sin(i * 2.4 + 0.4) * 0.9]);
  const mul = (p, q) => [p[0] * q[0] - p[1] * q[1], p[0] * q[1] + p[1] * q[0]];
  for (let it = 0; it < 300; it++) roots = roots.map((r, i) => {
    let v = [1, 0]; for (let j = 1; j <= P; j++) { v = mul(v, r); v[0] += a[j]; }
    let d = [1, 0]; roots.forEach((q, j) => { if (j !== i) d = mul(d, [r[0] - q[0], r[1] - q[1]]); });
    const m = d[0] ** 2 + d[1] ** 2; return [r[0] - (v[0] * d[0] + v[1] * d[1]) / m, r[1] - (v[1] * d[0] - v[0] * d[1]) / m];
  });
  return roots.filter(r => r[1] > 0).map(r => ({ f: Math.atan2(r[1], r[0]) * fs / (2 * Math.PI), bw: -Math.log(Math.hypot(...r)) * fs / Math.PI })).filter(r => r.f > 150 && r.bw < 500).sort((p, q) => p.f - q.f).map(r => r.f);
}
function healthy(x, name) {
  assert.ok(x instanceof Float32Array && x.length > 0, name);
  let peak = 0, sum = 0; for (const v of x) { assert.ok(Number.isFinite(v), name + ' finite'); peak = Math.max(peak, Math.abs(v)); sum += v; }
  assert.ok(peak > 0.7 && peak <= 0.85, `${name} peak ${peak}`);
  assert.ok(rms(x) > 0.04, `${name} audible`);
  assert.ok(Math.abs(sum / x.length) < 0.01, `${name} no DC`);
  assert.ok(Math.abs(x[0]) < 0.01 && Math.abs(x[x.length - 1]) < 0.01, `${name} silent ends`);
}

// ---------------------------------------------------------------- the sounds
test('every consonant renders cleanly: between vowels, first, last, doubled, in clusters', () => {
  for (const c of CONS) for (const w of [`a.${c}.'a`, `${c}.'i.t.u`, `t.'o.${c}`, `a.${c}.${c}.'e`, `n.'a.s.${c}.a`, `${c}.r.'u.${c}.t`]) healthy(synth(w), w);
});

test('every vowel renders cleanly: plain, long, nasal, toned, in diphthongs', () => {
  for (const v of VOWELS) for (const m of ['', 'ː', NAS, NAS + 'ː˥', '˩']) for (const w of [`t.'${v}${m}`, `'${v}${m}.n.a`, `k.'a.${v}${m}`]) healthy(synth(w), w);
});

test('other voices and speeds stay healthy', () => {
  for (const o of [{ pitch: 85, tract: 0.95 }, { pitch: 210, tract: 1.17 }, { pitch: 300, tract: 1.3 }, { rate: 0.6 }, { rate: 1.8 }]) for (const w of ["tʃ.'e.n.t.o", "m.'iː.r.r.u", "gʷ.'a.ʁ.ĩ".normalize('NFD')]) healthy(synth(w, o), w + JSON.stringify(o));
});

test('vowels have F1 and F2 near their targets', () => {
  for (const v of VOWELS) {
    const w = `h.'${v}ː.h.a`, t = _internals.VOWELS[v].f, o = { pitch: 98 };
    let [f1, f2] = formants(seg(w, 1, 0.3, 0.7, o));
    if (v === 'u') {      // linear prediction misplaces the weak F2 of u: read it off the harmonics of a slow, very low voice
      const S = spectrum(seg(w, 1, 0.25, 0.75, { pitch: 50, rate: 0.4 }), 8192), hz = FS / 8192; let best = 0;
      for (let i = Math.round(550 / hz); i < 1200 / hz; i++) if (S[i] > best) { best = S[i]; f2 = i * hz; }
    }
    assert.ok(Math.abs(f1 - t[0]) < 30 + 0.05 * t[0], `${v} F1 ${f1?.toFixed()} wants ${t[0]}`);
    assert.ok(Math.abs(f2 - t[1]) < 50 + 0.03 * t[1], `${v} F2 ${f2?.toFixed()} wants ${t[1]}`);
  }
});

test('a shorter vocal tract raises the formants', () => {
  const w = "h.'ɛː.h.a", big = formants(seg(w, 1, 0.3, 0.7, { pitch: 98 })), small = formants(seg(w, 1, 0.3, 0.7, { pitch: 98, tract: 1.17 }));
  for (const i of [0, 1]) assert.ok(Math.abs(small[i] / big[i] - 1.17) < 0.08, `F${i + 1} ratio ${small[i] / big[i]}`);
});

test('hiss colours: s above ʃ above x, and ɬ is neither s nor ʃ', () => {
  const c = s => centroid(seg(`a.${s}.'a`, 1, 0.3, 0.7));
  assert.ok(c('s') > c('ʃ') + 1200, `s ${c('s')} ʃ ${c('ʃ')}`); assert.ok(c('ʃ') > c('x') + 1200, `x ${c('x')}`); assert.ok(c('x') > c('xʷ') + 300);
  const low = s => { const x = seg(`a.${s}.'a`, 1, 0.3, 0.7); return band(x, 1200, 2100) / band(x, 2100, 9000); };
  assert.ok(low('ɬ') > 5 * low('ʃ') && low('ɬ') > 5 * low('s'));
  assert.ok(rms(seg("a.s.'a", 1, 0.3, 0.7)) > 2 * rms(seg("a.f.'a", 1, 0.3, 0.7)), 's louder than f');
});

test('k, tʃ and ʃ differ: silence then pop, silence then hiss, hiss alone', () => {
  const quietPart = c => rms(seg(`a.${c}.'a`, 1, 0.2, 0.4)), end = c => rms(seg(`a.${c}.'a`, 1, 0.75, 0.9));
  assert.ok(quietPart('k') < 0.003 && quietPart('tʃ') < 0.003 && quietPart('ʃ') > 0.05);
  assert.ok(end('tʃ') > 2 * end('k'));
});

test('voiced closures murmur, voiceless closures are silent', () => {
  for (const [vd, vl] of ['bp', 'dt', 'gk']) {
    const at = c => { const w = `a.${c}.'a`, g = timeline(w)[1]; return cut(synth(w), g.start + 0.015, g.release - 0.012); };
    assert.ok(band(at(vd), 60, 400) > 500 * band(at(vl), 60, 400), vd + vl);
    assert.ok(band(at(vd), 60, 400) > 20 * band(at(vd), 800, 8000), vd + ' is only a low murmur');
  }
});

test('length, stress and tone can be heard', () => {
  const len = (w, i) => { const g = timeline(w)[i]; return g.end - g.start; };
  const ratio = len("p.'aː.r.a", 1) / len("p.'a.r.a", 1); assert.ok(ratio > 1.5 && ratio < 1.9);
  assert.ok(len("a.t.t.'a", 1) > 1.6 * len("a.t.'a", 1));
  assert.ok(len("t.'a.t.a.t.i", 1) > 1.3 * len("t.a.t.'a.t.i", 1));
  const f = (w, i) => pitchOf(seg(w, i, 0.3, 0.8));
  assert.ok(f("s.'ẽː˥".normalize('NFD'), 1) > 1.5 * f("s.'ẽː˩".normalize('NFD'), 1));
  assert.ok(f("m.'a˥.n.a˩", 1) > 1.4 * f("m.'a˥.n.a˩", 3));
  assert.ok(f("m.'a.n.a", 1) > 1.1 * f("m.'a.n.a", 3), 'stressed vowel is higher');
  assert.ok(Math.abs(f("m.'a.n.a", 1) - 120 * 2 ** (2.6 / 12)) < 15, 'pitch follows the option');
  for (const w of ["k.'a.n.t.u", "s.'u.l.w.a", "tʃ.'e.n.t.o"]) { const s = synth(w).length / FS; assert.ok(s > 0.45 && s < 0.75, `${w} lasts ${s}`); }
});

test('a doubled r beats at about 27 Hz', () => {
  const w = "a.r.r.'a", g = timeline(w)[1], x = synth(w), env = [];
  for (let t = g.start; t < g.end; t += 0.002) env.push(rms(cut(x, t - 0.005, t + 0.005)));
  let dips = 0; for (let i = 3; i < env.length - 3; i++) if (env[i] <= Math.min(...env.slice(i - 3, i + 4)) && env[i] < 0.1) dips++;
  assert.ok(dips >= 2 && dips <= 5, `${dips} dips`);
});

test('no clicks: in smooth voiced words nothing jumps harder than the voice itself', () => {
  // a click is a burst of energy above 6 kHz, where a voiced word has almost none
  for (const w of ["m.'a.l.i.n.u", "w.'ã.j.o".normalize('NFD'), "l.'a.i.w.u", "ɲ.'u.ʎ.e.ŋ.a", "a.r.'a.r.a", "'i.a.u"]) {
    const x = synth(w); let y1 = 0, y2 = 0, worst = 0, sum = 0; const frames = [];
    for (let i = 2; i < x.length; i++) { const h = x[i] - 2 * x[i - 1] + x[i - 2]; worst = Math.max(worst, Math.abs(x[i] - x[i - 1])); sum += h * h; if (i % 110 === 0) { frames.push(Math.sqrt(sum / 110)); sum = 0; } }
    assert.ok(worst < 0.45, `${w} largest step ${worst}`);
    const sorted = frames.slice().sort((a, b) => a - b), top = sorted[Math.floor(sorted.length * 0.9)];
    assert.ok(sorted[sorted.length - 1] < 3.5 * top, `${w} has a click`);
  }
});

test('same word, same sound; different words, different sounds', () => {
  assert.deepEqual(synth("k.'a.n.t.u"), synth("k.'a.n.t.u"));
  assert.notDeepEqual(synth("k.'a.n.t.u").slice(0, 4000), synth("g.'a.n.t.u").slice(0, 4000));
});

test('odd input never throws', () => {
  for (const w of ['', 's', "'a", 'zz.??', null, undefined, "k.t.p", "a.a.'a"]) for (const v of synth(w)) assert.ok(Number.isFinite(v));
  for (const o of [null, {}, { pitch: NaN, tract: 0, rate: 0 }]) healthy(synth("t.'a", o), 'opts');
  assert.deepEqual(synthPhrase([]).marks, []);
});

test('synthPhrase joins words and marks where each starts', () => {
  const { samples, marks } = synthPhrase(["k.'a.n.t.u", "tʃ.'a.n.t.u", "ʃ.'ã".normalize('NFD')]);
  assert.equal(marks.length, 3); assert.equal(marks[0], 0); healthy(samples, 'phrase');
  for (const m of marks.slice(1)) { assert.ok(rms(cut(samples, m - 0.1, m - 0.02)) < 0.01, 'pause before a word'); assert.ok(rms(cut(samples, m, m + 0.3)) > 0.03); }
});

// ---------------------------------------------------------------- the speaker
function fakeAudio(running = true) {
  const began = performance.now(), log = { started: 0, stopped: 0, contexts: 0 }, param = () => ({ value: 1, setValueAtTime() {}, linearRampToValueAtTime() {} });
  class Ctx {
    constructor() { log.contexts++; this.state = 'suspended'; this.sampleRate = 48000; this.destination = {}; }
    get currentTime() { return running ? (performance.now() - began) / 1000 : 0; }
    resume() { if (running) this.state = 'running'; return running ? Promise.resolve() : Promise.reject(new Error('blocked')); }
    createBuffer(ch, n) { const d = Array.from({ length: ch }, () => new Float32Array(n)); return { getChannelData: i => d[i] }; }
    createBufferSource() { return { connect() {}, start() { log.started++; }, stop() { log.stopped++; } }; }
    createGain() { return { gain: param(), connect() {} }; }
    createConvolver() { return { connect() {} }; }
  }
  return { Ctx, log };
}
const withAudio = async (Ctx, fn) => { const old = globalThis.AudioContext; globalThis.AudioContext = Ctx; try { await fn(); } finally { globalThis.AudioContext = old; } };

test('speaker without audio: silent, timed, resolves', async () => {
  const s = createSpeaker(), seen = []; assert.equal(s.supported, false);
  const t = performance.now(); assert.equal(await s.speak(["t.'a", "k.'u"], { rate: 2, onWord: i => seen.push(i) }), true);
  assert.deepEqual(seen, [0, 1]); assert.ok(performance.now() - t > 200);
  assert.equal(await s.speak([]), true); s.stop();
});

test('speaker with audio: plays, marks words, a new word cuts off the old one', async () => {
  const { Ctx, log } = fakeAudio();
  await withAudio(Ctx, async () => {
    const s = createSpeaker(), seen = []; assert.equal(s.supported, true); assert.equal(log.contexts, 0, 'lazy');
    const first = s.speak("k.'a.n.t.u", { onWord() { throw new Error('caller bug'); } }), second = s.speak(["t.'a", "p.'i"], { rate: 2, onWord: i => seen.push(i) });
    assert.equal(await first, false); assert.equal(await second, true); assert.deepEqual(seen, [0, 1]); assert.equal(log.contexts, 1); assert.equal(log.started, 2);
    const third = s.speak("m.'a.m.a"); s.stop(); assert.equal(await third, false);
  });
});

test('speaker with blocked or broken audio still resolves', async () => {
  await withAudio(fakeAudio(false).Ctx, async () => assert.equal(await createSpeaker().speak("t.'a", { rate: 2 }), true));
  await withAudio(class { constructor() { throw new Error('no device'); } }, async () => { const s = createSpeaker(); assert.equal(await s.speak("t.'a", { rate: 2 }), true); assert.equal(s.supported, false); });
});
