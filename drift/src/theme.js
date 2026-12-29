// Colours for the map and the page. Tints follow the logic of a geological survey map.
export const THEMES = {
  light: {
    name: 'light',
    sea: '#14616f', seaShallow: ['#1a6c7b', '#227a89', '#2f8a98'], seaInk: '#bfe3e6',
    land: '#e6eadf', landInk: '#122322', coast: '#0c2b31', river: '#14616f',
    relief: 'rgba(12,35,38,.34)', reliefLight: 'rgba(255,255,255,.45)', wood: 'rgba(12,35,38,.20)',
    border: 'rgba(12,35,38,.75)', dialect: 'rgba(12,35,38,.30)',
    borderNight: 'rgba(226,240,237,.92)', dialectNight: 'rgba(226,240,237,.42)', riverNight: '#5fb4c0',       // on black or dark land
    word: '#0d1f20', wordHalo: 'rgba(255,255,255,.0)', dot: '#0d1f20',
    isolate: '#1b2426', isolateWord: '#ffffff',
    fault: '#e0202b',
    page: '#ffffff', ink: '#102022', soft: '#4c5f61', line: '#c9d3d2', field: '#eef2ef',
  },
  dark: {
    name: 'dark',
    sea: '#0a2c35', seaShallow: ['#0d333d', '#113c47', '#174854'], seaInk: '#7fb0b8',
    land: '#2a3635', landInk: '#dfe9e6', coast: '#04161b', river: '#0a2c35',
    relief: 'rgba(3,18,20,.42)', reliefLight: 'rgba(255,255,255,.12)', wood: 'rgba(3,18,20,.26)',
    border: 'rgba(3,18,20,.85)', dialect: 'rgba(3,18,20,.42)',
    borderNight: 'rgba(214,232,228,.85)', dialectNight: 'rgba(214,232,228,.38)', riverNight: '#4f9aa6',
    word: '#07191a', wordHalo: 'rgba(255,255,255,.0)', dot: '#07191a',
    isolate: '#0d1416', isolateWord: '#f2f7f5',
    fault: '#ff4a4f',
    page: '#101a1c', ink: '#e8efed', soft: '#a3b5b4', line: '#2d3c3e', field: '#1a2729',
  },
};

// A ramp in tree order: neighbours on the ramp are close relatives.
const RAMP = {
  light: ['#ffe25a', '#ffc46b', '#ffa27f', '#f79bbb', '#d3a5e6', '#a3b4f2', '#82cdee', '#7fdcc6', '#a4dc7f', '#d9e562'],
  dark:  ['#d9bd45', '#d99f50', '#d47f63', '#c97795', '#a883bd', '#8291c9', '#62a5c4', '#5fb09e', '#83b165', '#b0bb4c'],
};
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
export function ramp(t, theme) {
  const stops = RAMP[theme.name]; const x = Math.max(0, Math.min(.9999, t)) * (stops.length - 1);
  const i = Math.floor(x), f = x - i, a = hex(stops[i]), b = hex(stops[i + 1]);
  return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(',')})`;
}
export function languageColour(language, theme) {
  if (!language) return theme.land;
  if (language.family === 'highland') return theme.isolate;
  return ramp(language.order, theme);
}
// Colour by word origin: `rank` is the index of this root among the roots now in use for the concept (0 = most widespread).
const ORIGIN = { light: ['#ffe25a', '#82cdee', '#f79bbb', '#a4dc7f', '#d3a5e6', '#ffa27f', '#7fdcc6', '#a3b4f2'],
                 dark:  ['#d9bd45', '#62a5c4', '#c97795', '#83b165', '#a883bd', '#d47f63', '#5fb09e', '#8291c9'] };
export const originColour = (rank, theme) => ORIGIN[theme.name][rank % 8];
