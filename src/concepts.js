// The meanings every language in Drift has a word for.
// stability: how rarely the word is replaced (1 = almost never). borrow: how readily it is taken from neighbours.
// compounds / shifts: how a replacement word can be built. `note` is a real parallel shown to the viewer.
const c = (id, gloss, group, stability, borrow, compounds = [], shifts = []) => ({ id, gloss, group, stability, borrow, compounds, shifts });
const cp = (a, b, literal, note) => ({ parts: [a, b], literal, note });
const sh = (from, note) => ({ from, note });

export const GROUPS = ['Sky and land', 'People', 'Body', 'Living things', 'Home and food', 'Doing', 'Qualities', 'Counting'];

export const CONCEPTS = [
  c('water', 'water', GROUPS[0], .9, .05),
  c('fire', 'fire', GROUPS[0], .75, .08, [cp('red', 'child', 'red child')]),
  c('sun', 'sun', GROUPS[0], .7, .05, [cp('day', 'eye', 'day-eye', 'Malay matahari, "sun", is literally "eye of the day".')]),
  c('moon', 'moon', GROUPS[0], .65, .05, [cp('night', 'sun', 'night-sun', 'Ojibwe calls the moon dibiki-giizis, "night sun".')]),
  c('star', 'star', GROUPS[0], .8, .05, [cp('night', 'eye', 'night-eye')]),
  c('sky', 'sky', GROUPS[0], .5, .15, [], [sh('cloud', 'English sky comes from Old Norse ský, "cloud".')]),
  c('cloud', 'cloud', GROUPS[0], .45, .1, [cp('sky', 'milk', 'sky-milk')], [sh('stone', 'English cloud comes from Old English clūd, "mass of rock".')]),
  c('rain', 'rain', GROUPS[0], .6, .05, [cp('sky', 'water', 'sky-water')]),
  c('snow', 'snow', GROUPS[0], .7, .05, [cp('white', 'rain', 'white rain')]),
  c('sea', 'sea', GROUPS[0], .5, .2, [cp('big', 'water', 'big water')]),
  c('river', 'river', GROUPS[0], .45, .25, [cp('long', 'water', 'long water')], [sh('water')]),
  c('stone', 'stone', GROUPS[0], .75, .05, [cp('mountain', 'bone', 'mountain-bone')]),
  c('mountain', 'mountain', GROUPS[0], .45, .3, [cp('big', 'stone', 'big stone')]),
  c('earth', 'earth', GROUPS[0], .65, .08),
  c('island', 'island', GROUPS[0], .4, .25, [cp('water', 'earth', 'water-land', 'English island comes from Old English īegland. Its first part goes back to a very old word for water.')]),
  c('night', 'night', GROUPS[0], .85, .03),
  c('day', 'day', GROUPS[0], .75, .05, [], [sh('sun')]),
  c('year', 'year', GROUPS[0], .6, .08, [], [sh('snow', 'Old English speakers counted a person\u2019s age in winters.')]),

  c('people', 'people', GROUPS[1], .75, .1),
  c('woman', 'woman', GROUPS[1], .65, .05),
  c('man', 'man', GROUPS[1], .65, .05),
  c('mother', 'mother', GROUPS[1], .85, .03),
  c('child', 'child', GROUPS[1], .45, .08, [cp('small', 'man', 'small man')]),
  c('king', 'king', GROUPS[1], .3, .85, [cp('big', 'man', 'big man', 'Sumerian lugal, "king", is literally "big man".')], [sh('head', 'English chief comes, through French, from Latin caput, "head".')]),
  c('name', 'name', GROUPS[1], .9, .03),

  c('head', 'head', GROUPS[2], .5, .08, [], [sh('pot', 'French tête, "head", comes from Latin testa, "pot".')]),
  c('eye', 'eye', GROUPS[2], .9, .02),
  c('ear', 'ear', GROUPS[2], .85, .02),
  c('mouth', 'mouth', GROUPS[2], .6, .05),
  c('tongue', 'tongue', GROUPS[2], .9, .02),
  c('tooth', 'tooth', GROUPS[2], .85, .02, [cp('mouth', 'bone', 'mouth-bone')]),
  c('hand', 'hand', GROUPS[2], .8, .03),
  c('foot', 'foot', GROUPS[2], .75, .03),
  c('bone', 'bone', GROUPS[2], .75, .04),
  c('blood', 'blood', GROUPS[2], .7, .04, [cp('red', 'water', 'red water')]),
  c('heart', 'heart', GROUPS[2], .85, .02),
  c('tear', 'tear', GROUPS[2], .5, .02, [cp('eye', 'water', 'eye-water', 'Korean nunmul, "tear", is literally "eye-water".')]),

  c('dog', 'dog', GROUPS[3], .65, .06),
  c('wolf', 'wolf', GROUPS[3], .35, .08, [cp('earth', 'child', 'child of the land', 'Irish calls the wolf mac tíre, "son of the land". Dangerous animals often lose their true name.'), cp('tree', 'dog', 'tree-dog')]),
  c('bear', 'bear', GROUPS[3], .3, .08, [cp('honey', 'eat', 'honey-eater', 'Russian medved, "bear", began as "honey-eater". Hunters probably avoided saying its real name.')]),
  c('horse', 'horse', GROUPS[3], .45, .6, [cp('big', 'dog', 'big dog', 'Cree calls the horse mistatim, "big dog".')]),
  c('bird', 'bird', GROUPS[3], .6, .05),
  c('fish', 'fish', GROUPS[3], .8, .04),
  c('snake', 'snake', GROUPS[3], .45, .05, [cp('long', 'earth', 'long one of the earth')], [sh('earth', 'Russian zmeya, "snake", grew from the same old root as zemlya, "earth".')]),
  c('bee', 'bee', GROUPS[3], .6, .05, [cp('honey', 'bird', 'honey-bird')]),
  c('tree', 'tree', GROUPS[3], .65, .06),
  c('egg', 'egg', GROUPS[3], .65, .05, [cp('bird', 'stone', 'bird-stone')]),

  c('house', 'house', GROUPS[4], .55, .2),
  c('road', 'road', GROUPS[4], .35, .7, [cp('foot', 'earth', 'foot-ground')], [sh('foot')]),
  c('pot', 'pot', GROUPS[4], .35, .5, [cp('fire', 'hand', 'fire-hand')]),
  c('salt', 'salt', GROUPS[4], .6, .5, [cp('sea', 'stone', 'sea-stone')]),
  c('bread', 'bread', GROUPS[4], .35, .6, [cp('fire', 'earth', 'fire-earth')]),
  c('milk', 'milk', GROUPS[4], .65, .1, [cp('white', 'water', 'white water')]),
  c('honey', 'honey', GROUPS[4], .75, .1, [cp('bee', 'water', 'bee-water')]),
  c('iron', 'iron', GROUPS[4], .3, .9, [cp('sky', 'stone', 'sky-stone', 'The ancient Egyptians came to call iron bia en pet, "metal of the sky". Their earliest known iron came from meteorites.')]),

  c('eat', 'eat', GROUPS[5], .75, .02),
  c('drink', 'drink', GROUPS[5], .75, .02, [], [sh('water')]),
  c('sleep', 'sleep', GROUPS[5], .7, .02),
  c('die', 'die', GROUPS[5], .75, .02, [], [sh('sleep', 'English cemetery goes back to a Greek word for "sleeping place".'), sh('go', 'English does the same with "pass away".')]),
  c('go', 'go', GROUPS[5], .55, .02),
  c('sing', 'sing', GROUPS[5], .5, .1, [cp('mouth', 'bird', 'mouth-bird')]),

  c('big', 'big', GROUPS[6], .45, .1),
  c('small', 'small', GROUPS[6], .4, .08, [], [sh('child')]),
  c('long', 'long', GROUPS[6], .7, .04),
  c('new', 'new', GROUPS[6], .85, .03),
  c('red', 'red', GROUPS[6], .65, .06, [], [sh('blood', 'Hungarian vörös, "red", comes from its word for blood.')]),
  c('white', 'white', GROUPS[6], .55, .08, [], [sh('milk'), sh('snow')]),
  c('black', 'black', GROUPS[6], .55, .08, [], [sh('night')]),
  c('cold', 'cold', GROUPS[6], .55, .05, [], [sh('snow')]),

  c('one', 'one', GROUPS[7], .9, .01),
  c('two', 'two', GROUPS[7], .95, .01),
  c('three', 'three', GROUPS[7], .95, .01),
  c('four', 'four', GROUPS[7], .9, .01),
  c('five', 'five', GROUPS[7], .9, .01, [], [sh('hand', 'In Hawaiian and many of its relatives, lima means both "five" and "hand".')]),
];
export const CONCEPT = Object.fromEntries(CONCEPTS.map(x => [x.id, x]));
