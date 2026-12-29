// Small deterministic helpers shared by every module.
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const lerp = (a, b, t) => a + (b - a) * t;

export function hash(str) {
  let h = 2166136261;
  for (const ch of String(str)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13;
  return h >>> 0;
}

export function rng(seed) {
  const origin = hash(seed);
  let a = origin;
  const next = () => {            // mulberry32
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const r = {
    next,
    int: n => Math.floor(next() * n),
    range: (lo, hi) => lo + (hi - lo) * next(),
    chance: p => next() < p,
    pick: arr => arr[Math.floor(next() * arr.length)],
    weighted(arr, weight) {
      let total = 0; const ws = arr.map(x => { const w = Math.max(0, weight(x)); total += w; return w; });
      if (!total) return undefined;
      let t = next() * total;
      for (let i = 0; i < arr.length; i++) { t -= ws[i]; if (t < 0) return arr[i]; }
      return arr[arr.length - 1];
    },
    shuffle(arr) {
      const out = arr.slice();
      for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
      return out;
    },
    // Independent stream: does not depend on how much of this one was used.
    fork: label => rng(origin + '/' + label),
  };
  return r;
}
