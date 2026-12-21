const fs = require('fs');
const assert = require('assert');
const read = (p) => fs.readFileSync(p, 'utf8');
const server = read('server.js');
const app = read('public/app.js');
const reader = read('public/drill-pack.html');
const shop = read('public/shop.html');
for (const needle of [
  "/api/drill-packs/:id", "/api/drill-packs/:id/diagram/:n",
  "/api/drill-packs/:id/check", "/api/drill-packs/:id/reveal",
  "shopOwnedIdsForUser(user.username)", "problem.n !== 1",
  "Buy or claim this drill pack to unlock every problem.",
]) assert(server.includes(needle), 'server missing ' + needle);
assert(!server.includes('solution: problem.solution,\n      answerText'), 'locked payload must not expose solution');
for (const needle of ['drillPlayLabel', "'Play ' + subject", 'AMC10', 'AMC8', 'Try Problem 1 free', '/drill-pack.html?pack=', 'No download', 'Hints + stars + confetti']) {
  assert(app.includes(needle), 'app missing ' + needle);
}
for (const needle of ['dp-map', 'confetti', 'dp-theme', 'stat-combo', 'localStorage', 'katex', 'Show solution', 'Hint', '@media(max-width:640px)', 'prefers-reduced-motion']) {
  assert(reader.includes(needle), 'reader missing ' + needle);
}
assert(shop.includes('Interactive: progress map, hints, stars, combo, confetti, themes.'));
assert(shop.includes('Interactive on site only. No download.'));
for (const bad of ['PDF kept for owners','PDF included','Owners also keep the PDF','PDF: ']) {
  assert(!app.includes(bad), 'app must not offer drill PDF: ' + bad);
  assert(!reader.includes(bad), 'reader must not offer drill PDF: ' + bad);
  assert(!shop.includes(bad), 'shop must not offer drill PDF: ' + bad);
}
const products = JSON.parse(read('data/shop-products.json')).products;
const currentDrills = products.filter((p) => !p.retired && ['drill','free-drill','drill-bundle'].includes(p.category));
assert.equal(currentDrills.filter((p) => p.category === 'drill').length, 8, '8 paid drills');
assert(currentDrills.some((p) => p.id === 'free-challenge-sampler'), 'free sampler present');
for (const p of currentDrills) {
  assert.deepEqual(p.files, [], p.id + ' exposes no PDF file');
  assert(p.description.includes('No download'), p.id + ' copy says no download');
  assert(!p.description.includes('PDF included'), p.id + ' copy has no PDF offer');
}
assert(server.includes('isInteractiveOnlyShopProduct'), 'server interactive-only guard');
assert(server.includes('there is no download'), 'server download block copy');
// Repeated-Check glitch guard: lock while checking and after solved, combo only on first solve.
for (const needle of ['checking=false,solvedCurrent=false', 'if(checking||solvedCurrent)return', "setCheckState('checking')", "setCheckState('solved')", "setCheckState('ready')", 'var firstSolve=!previous.solved;if(firstSolve)combo++', 'no extra combo', 'Solved ✓']) {
  assert(reader.includes(needle), 'reader glitch guard missing ' + needle);
}
assert(!reader.includes('if(d.correct){combo++'), 'combo must not increment on every correct check');
// Aesthetic upgrade guard.
for (const needle of ['dp-orbs', 'dp-coach', 'coach-face', 'primo-speech', 'sound-toggle', 'starBurst', 'dp-star-burst', 'mood-celebrate', 'hot', 'pulse-next']) {
  assert(reader.includes(needle), 'reader aesthetic missing ' + needle);
}
// Quest map: exactly 5 per row aligned at every width.
assert(reader.includes('.dp-map{grid-template-columns:repeat(5,minmax(0,1fr))'), 'quest map 5 per row');
assert(!reader.includes('repeat(3,1fr)'), 'quest map must not drop to 3 per row on phone');
assert(reader.includes('.dp-node:nth-child(even){transform:none}'), 'quest nodes aligned, no offset');
// Bundle buttons name exact subject + level, never numbered.
const success = read('public/shop-success.html');
for (const src of [app, success]) {
  assert(!/Play interactive' \+/.test(src), 'numbered Play interactive label must be gone');
  assert(src.includes("'Play ' + subject"), 'exact subject play label');
}
console.log('test-interactive-drills: all checks passed');
