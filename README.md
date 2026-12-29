# Drift

**Drop one invented language on a made-up continent, press play, and watch 3,000 years of sound change split it into a dozen, with every word traceable back to its root.**

<!-- Placeholder: swap docs/demo.gif for your own recording, and check the live link once the site is up. -->
[![Drift playing through 3,000 years](docs/demo.gif)](https://p-h-i-i-p.github.io/drift-/)

**Live demo:** https://p-h-i-i-p.github.io/drift-/

Pick a meaning, drag through time, and tap a village to hear its word and see how it got there. There is also a chronicle of each world and a puzzle about rebuilding lost words. Plain JavaScript modules, no dependencies, no bundler.

## How the simulation works

Nothing on the map is decoration. Each form is an earlier form with real sound laws applied to it, in order. The same seed always gives the same world, so `#world-385` can be shared as a link.

**One ancestral tongue.** In year 0 a single village speaks a generated language with a word for each of 74 meanings. Its people settle the continent village by village, about 60 in all, and each new village inherits its parent's whole vocabulary. An older, unrelated people already lives in the highlands.

**Geography decides who talks to whom.** Neighbouring villages are linked at a cost: from 0.7 along an easy valley to 5 over a mountain range. Changes, loanwords and settlers all travel along these links, so mountains and sea are where languages come apart.

**Sound shifts have no exceptions.** Time moves in steps of 25 years. Now and then a village starts one of 63 sound laws, such as "K softens to CH before I and E". It spreads from neighbour to neighbour, less easily over costly links and between distant dialects. When it reaches a village it applies to every word there at once. Because villages receive different laws in different orders, they drift apart. Once a group of villages sounds different enough, it counts as a new language. By year 3000 there are usually 9 to 14, plus one or two in the highlands.

**Words also get replaced.** Villages borrow from each other, build compounds ("eye-water" for "tear"), shift meanings and coin new words, sometimes because two old ones have come to sound the same.

**Everything keeps its provenance.** Every step records its year, its village, and the law or source behind it. `history.trace(village, meaning, year)` returns the full chain back to the root, across settlements and loans. The tests replay those chains and fail if a single word comes out differently.

It is a simplification: there is no grammar, no writing and no irregular change.

## Run it locally

You need Node 22 or newer. There is nothing to install.

```sh
git clone https://github.com/p-h-i-i-p/drift-.git
cd drift-
npm run dev      # http://localhost:5173
```

| Command | What it does |
| --- | --- |
| `npm test` | Runs all tests |
| `npm run build` | Checks every module and import, then writes the static site to `dist/` |
| `npm run preview` | Builds, then serves `dist/` |

### Where things are

| File | Job |
| --- | --- |
| `src/phon.js` | Sounds, sound laws, word building |
| `src/history.js` | The 3,000 years: settling, spreading, borrowing, splitting |
| `src/world.js` | Coast, mountains, rivers, village sites |
| `src/voice.js` | A small formant synthesiser that speaks any word |
| `src/mapview.js`, `src/histomap.js` | The map and the timeline |
| `src/app.js`, `src/panels.js`, `src/puzzle.js` | The page around them |

### Deploy

- **GitHub Pages:** in the repo settings, set Pages > Source to "GitHub Actions". Every push to `main` is then tested, built and deployed.
- **Vercel:** import the repo. `vercel.json` has the settings.

## Contributing

Better sound laws and better phonetics are the most welcome kind of pull request. You don't need to know the whole codebase.

**Add or fix a sound law.** Laws are entries in the `RAW` list in `src/phon.js`:

```js
{
  id: 'voice-stops', feeds: ['soften-stops'], family: 'lenition', weight: 1,
  name: 'P, T and K turn into B, D and G between vowels',
  plain: 'Caught between two vowels, P, T and K relax into B, D and G.',
  notation: 'p t k kʷ → b d g gʷ / V_V',
  parallel: 'Latin vita, "life", became Spanish vida.',
  run: each(swapIf({ p: 'b', t: 'd', k: 'g', kʷ: 'gʷ' }, between)),
},
```

Words are IPA sounds joined by dots, with `'` before the stressed vowel: `k.'a.n.t.u`. A good law:

- is attested in real languages, with a `parallel` that can be looked up (please link a source in the pull request)
- says in `plain` exactly what the code does, for someone who has never studied linguistics
- comes with before-and-after examples in `CASES` in `test/phon.test.mjs`

Adding a law or changing a `weight` reshuffles every seeded world. That's expected.

**Improve the voice.** Formant targets, timing and noise live in `src/voice.js`. With the dev server running, try a word in the browser console:

```js
const { createSpeaker } = await import('/src/voice.js');
createSpeaker().speak("tʃ.'e.n.t.o", { pitch: 120 });
```

Run `npm test` before opening a pull request. Bug reports are most useful with the world number, year and meaning.

## License

[MIT](LICENSE) © 2026 Filip Gugoski. The typefaces, Gentium Plus and Familjen Grotesk, are loaded from Google Fonts under their own open licences.
